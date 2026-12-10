package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	// maxCapacityWeeks caps a single query at roughly two years of weekly columns.
	maxCapacityWeeks = 105
	maxPageLimit     = 500
	daysPerWeek      = 7
	sundayDayOffset  = 6
)

const listPeopleQuery = `
SELECT id, name, weekly_hours::double precision
FROM people
ORDER BY id
`

// weeklyAllocationsQuery sums allocated hours per person per ISO week (Monday-Sunday),
// counting only overlapping weekdays (week_start through week_start + 4, Mon-Fri).
// Both a.start_date <= a.end_date and GREATEST(0, ...) prevent inverted rows from subtracting hours.
const weeklyAllocationsQuery = `
WITH weeks AS (
  SELECT gs::date AS week_start
  FROM generate_series($1::date, $2::date, interval '7 days') AS gs
)
SELECT
  a.person_id,
  w.week_start,
  ROUND(
    SUM(
      a.hours_per_day *
      GREATEST(0, LEAST(a.end_date, (w.week_start + 4)) - GREATEST(a.start_date, w.week_start) + 1)
    ),
    4
  )::double precision AS allocated_hours
FROM weeks w
JOIN assignments a
  ON a.start_date <= (w.week_start + 4)
 AND a.end_date >= w.week_start
 AND a.start_date <= a.end_date
WHERE a.start_date <= ($2::date + 4)
  AND a.end_date >= $1::date
GROUP BY a.person_id, w.week_start
`

type dbQuerier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

// CapacityResponse is the JSON payload returned by GET /api/capacity.
type CapacityResponse struct {
	From                string           `json:"from"`
	To                  string           `json:"to"`
	TotalPeople         int              `json:"totalPeople"`
	FilteredPeople      int              `json:"filteredPeople"`
	OverAllocatedPeople int              `json:"overAllocatedPeople"`
	Weeks               []WeekSummary    `json:"weeks"`
	People              []PersonCapacity `json:"people"`
}

// WeekSummary describes a single Monday-Sunday column in the capacity grid.
type WeekSummary struct {
	Start string `json:"start"`
	End   string `json:"end"`
}

// PersonCapacity holds a person's weekly capacity and weekly allocated hours,
// indexed identically to CapacityResponse.Weeks.
type PersonCapacity struct {
	ID             int       `json:"id"`
	Name           string    `json:"name"`
	WeeklyHours    float64   `json:"weeklyHours"`
	AllocatedHours []float64 `json:"allocatedHours"`
}

type capacityFilter struct {
	searchQuery       string
	overAllocatedOnly bool
	limit             int
	offset            int
}

type personRow struct {
	id          int
	name        string
	weeklyHours float64
}

type allocationRow struct {
	personID       int
	weekStart      time.Time
	allocatedHours float64
}

// handleCapacity serves GET /api/capacity?from=YYYY-MM-DD&to=YYYY-MM-DD.
// Optional query params: q, overAllocatedOnly, limit, offset.
func (s *server) handleCapacity(writer http.ResponseWriter, request *http.Request) {
	query := request.URL.Query()
	startWeek, endWeek, err := parseCapacityRange(query.Get("from"), query.Get("to"))
	if err != nil {
		writeLocalizedError(writer, request, http.StatusBadRequest, err)
		return
	}

	filter, err := parseCapacityFilter(query)
	if err != nil {
		writeLocalizedError(writer, request, http.StatusBadRequest, err)
		return
	}

	capacity, err := fetchCapacity(request.Context(), s.db, startWeek, endWeek)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return
		}
		log.Printf("fetch capacity: %v", err)
		writeLocalizedKeyError(writer, request, http.StatusInternalServerError, msgCapacityLoadFailed)
		return
	}

	writer.Header().Set("Content-Language", resolveLocale(request.Header.Get("Accept-Language")))
	writeJSON(writer, http.StatusOK, applyCapacityFilter(capacity, filter))
}

func parseCapacityFilter(query url.Values) (capacityFilter, error) {
	var filter capacityFilter
	filter.searchQuery = strings.TrimSpace(query.Get("q"))

	if rawOver := query.Get("overAllocatedOnly"); rawOver != "" {
		parsedOver, err := strconv.ParseBool(rawOver)
		if err != nil {
			return capacityFilter{}, newLocalizedError(msgInvalidOverOnly)
		}
		filter.overAllocatedOnly = parsedOver
	}

	if rawLimit := query.Get("limit"); rawLimit != "" {
		parsedLimit, err := strconv.Atoi(rawLimit)
		if err != nil || parsedLimit <= 0 || parsedLimit > maxPageLimit {
			return capacityFilter{}, newLocalizedError(msgInvalidLimit, maxPageLimit)
		}
		filter.limit = parsedLimit
	}

	if rawOffset := query.Get("offset"); rawOffset != "" {
		parsedOffset, err := strconv.Atoi(rawOffset)
		if err != nil || parsedOffset < 0 {
			return capacityFilter{}, newLocalizedError(msgInvalidOffset)
		}
		filter.offset = parsedOffset
	}

	return filter, nil
}

func applyCapacityFilter(capacity CapacityResponse, filter capacityFilter) CapacityResponse {
	normalizedQuery := strings.ToLower(filter.searchQuery)
	matchedPeople := make([]PersonCapacity, 0, len(capacity.People))

	for _, person := range capacity.People {
		if normalizedQuery != "" && !strings.Contains(strings.ToLower(person.Name), normalizedQuery) {
			continue
		}
		if filter.overAllocatedOnly && !isPersonOverAllocated(person) {
			continue
		}
		matchedPeople = append(matchedPeople, person)
	}

	capacity.FilteredPeople = len(matchedPeople)
	capacity.People = paginatePeople(matchedPeople, filter.offset, filter.limit)
	return capacity
}

func paginatePeople(people []PersonCapacity, offset, limit int) []PersonCapacity {
	if offset >= len(people) {
		return []PersonCapacity{}
	}
	if limit <= 0 {
		return people[offset:]
	}
	end := min(offset+limit, len(people))
	return people[offset:end]
}

func isPersonOverAllocated(person PersonCapacity) bool {
	for _, allocated := range person.AllocatedHours {
		if allocated > person.WeeklyHours {
			return true
		}
	}
	return false
}

// parseCapacityRange validates from/to query dates and snaps them to the
// Monday-start dates of the first and last weeks covering [from, to].
func parseCapacityRange(fromRaw, toRaw string) (time.Time, time.Time, error) {
	if fromRaw == "" || toRaw == "" {
		return time.Time{}, time.Time{}, newLocalizedError(msgMissingDates)
	}

	fromDate, err := parseISODate("from", fromRaw)
	if err != nil {
		return time.Time{}, time.Time{}, err
	}

	toDate, err := parseISODate("to", toRaw)
	if err != nil {
		return time.Time{}, time.Time{}, err
	}

	if fromDate.After(toDate) {
		return time.Time{}, time.Time{}, newLocalizedError(msgFromAfterTo)
	}

	startWeek := mondayOfWeek(fromDate)
	endWeek := mondayOfWeek(toDate)

	if weekSpanCount(startWeek, endWeek) > maxCapacityWeeks {
		return time.Time{}, time.Time{}, newLocalizedError(msgRangeExceedsMaxWeeks, maxCapacityWeeks)
	}

	return startWeek, endWeek, nil
}

func parseISODate(fieldName, raw string) (time.Time, error) {
	parsed, err := time.Parse(time.DateOnly, raw)
	if err != nil {
		return time.Time{}, newLocalizedError(msgInvalidDate, fieldName)
	}
	return parsed, nil
}

func mondayOfWeek(date time.Time) time.Time {
	utcDate := time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, time.UTC)
	// Map Go's Sunday=0..Saturday=6 into Monday=0..Sunday=6.
	offsetFromMonday := (int(utcDate.Weekday()) + sundayDayOffset) % daysPerWeek
	return utcDate.AddDate(0, 0, -offsetFromMonday)
}

func weekSpanCount(startWeek, endWeek time.Time) int {
	return int(endWeek.Sub(startWeek)/(daysPerWeek*24*time.Hour)) + 1
}

func fetchCapacity(ctx context.Context, db dbQuerier, startWeek, endWeek time.Time) (CapacityResponse, error) {
	people, err := queryPeople(ctx, db)
	if err != nil {
		return CapacityResponse{}, err
	}

	allocations, err := queryWeeklyAllocations(ctx, db, startWeek, endWeek)
	if err != nil {
		return CapacityResponse{}, err
	}

	return buildCapacityResponse(startWeek, endWeek, people, allocations), nil
}

func queryPeople(ctx context.Context, db dbQuerier) ([]personRow, error) {
	rows, err := db.Query(ctx, listPeopleQuery)
	if err != nil {
		return nil, fmt.Errorf("query people: %w", err)
	}
	defer rows.Close()

	people := make([]personRow, 0, 512)
	for rows.Next() {
		var person personRow
		if err := rows.Scan(&person.id, &person.name, &person.weeklyHours); err != nil {
			return nil, fmt.Errorf("scan person: %w", err)
		}
		people = append(people, person)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate people: %w", err)
	}

	return people, nil
}

func queryWeeklyAllocations(ctx context.Context, db dbQuerier, startWeek, endWeek time.Time) ([]allocationRow, error) {
	// Pass YYYY-MM-DD strings so Postgres date casts never depend on session TimeZone.
	rows, err := db.Query(
		ctx,
		weeklyAllocationsQuery,
		startWeek.Format(time.DateOnly),
		endWeek.Format(time.DateOnly),
	)
	if err != nil {
		return nil, fmt.Errorf("query weekly allocations: %w", err)
	}
	defer rows.Close()

	allocations := make([]allocationRow, 0, 512)
	for rows.Next() {
		var allocation allocationRow
		if err := rows.Scan(&allocation.personID, &allocation.weekStart, &allocation.allocatedHours); err != nil {
			return nil, fmt.Errorf("scan weekly allocation: %w", err)
		}
		allocations = append(allocations, allocation)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate weekly allocations: %w", err)
	}

	return allocations, nil
}

func buildCapacityResponse(
	startWeek time.Time,
	endWeek time.Time,
	people []personRow,
	allocations []allocationRow,
) CapacityResponse {
	weekCount := weekSpanCount(startWeek, endWeek)
	if weekCount <= 0 {
		return CapacityResponse{
			Weeks:  []WeekSummary{},
			People: []PersonCapacity{},
		}
	}

	weeks, weekIndexByStart := buildWeekSummaries(startWeek, weekCount)
	personRows, personIndexByID := buildPersonCapacities(people, weekCount)
	assignWeeklyAllocations(personRows, personIndexByID, weekIndexByStart, allocations)

	overAllocatedCount := 0
	for _, person := range personRows {
		if isPersonOverAllocated(person) {
			overAllocatedCount++
		}
	}

	return CapacityResponse{
		From:                weeks[0].Start,
		To:                  weeks[len(weeks)-1].End,
		TotalPeople:         len(personRows),
		FilteredPeople:      len(personRows),
		OverAllocatedPeople: overAllocatedCount,
		Weeks:               weeks,
		People:              personRows,
	}
}

func buildWeekSummaries(startWeek time.Time, weekCount int) ([]WeekSummary, map[string]int) {
	weeks := make([]WeekSummary, weekCount)
	weekIndexByStart := make(map[string]int, weekCount)

	for weekOffset := range weekCount {
		weekStart := startWeek.AddDate(0, 0, weekOffset*daysPerWeek)
		weekEnd := weekStart.AddDate(0, 0, sundayDayOffset)
		startDateKey := weekStart.Format(time.DateOnly)

		weeks[weekOffset] = WeekSummary{
			Start: startDateKey,
			End:   weekEnd.Format(time.DateOnly),
		}
		weekIndexByStart[startDateKey] = weekOffset
	}

	return weeks, weekIndexByStart
}

func buildPersonCapacities(people []personRow, weekCount int) ([]PersonCapacity, map[int]int) {
	personRows := make([]PersonCapacity, len(people))
	personIndexByID := make(map[int]int, len(people))

	for personOffset, person := range people {
		personRows[personOffset] = PersonCapacity{
			ID:             person.id,
			Name:           person.name,
			WeeklyHours:    person.weeklyHours,
			AllocatedHours: make([]float64, weekCount),
		}
		personIndexByID[person.id] = personOffset
	}

	return personRows, personIndexByID
}

func assignWeeklyAllocations(
	personRows []PersonCapacity,
	personIndexByID map[int]int,
	weekIndexByStart map[string]int,
	allocations []allocationRow,
) {
	for _, allocation := range allocations {
		personPos, hasPerson := personIndexByID[allocation.personID]
		if !hasPerson {
			continue
		}

		weekStartKey := allocation.weekStart.UTC().Format(time.DateOnly)
		weekPos, hasWeek := weekIndexByStart[weekStartKey]
		if !hasWeek {
			continue
		}

		personRows[personPos].AllocatedHours[weekPos] = allocation.allocatedHours
	}
}
