package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

const maxCapacityWeeks = 105

const listPeopleQuery = `
SELECT id, name, weekly_hours::double precision
FROM people
ORDER BY id
`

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
      (LEAST(a.end_date, (w.week_start + 4)) - GREATEST(a.start_date, w.week_start) + 1)
    ),
    4
  )::double precision AS allocated_hours
FROM weeks w
JOIN assignments a
  ON a.start_date <= (w.week_start + 4)
 AND a.end_date >= w.week_start
WHERE a.start_date <= ($2::date + 4)
  AND a.end_date >= $1::date
GROUP BY a.person_id, w.week_start
`

type dbQuerier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

type CapacityResponse struct {
	From   string           `json:"from"`
	To     string           `json:"to"`
	Weeks  []WeekSummary    `json:"weeks"`
	People []PersonCapacity `json:"people"`
}

type WeekSummary struct {
	Start string `json:"start"`
	End   string `json:"end"`
}

type PersonCapacity struct {
	ID          int              `json:"id"`
	Name        string           `json:"name"`
	WeeklyHours float64          `json:"weeklyHours"`
	Weeks       []WeekAllocation `json:"weeks"`
}

type WeekAllocation struct {
	AllocatedHours float64 `json:"allocatedHours"`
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
// It returns weekly allocated hours and weekly capacity for every person across
// the Monday-Sunday weeks overlapping the requested date range.
func (s *server) handleCapacity(w http.ResponseWriter, r *http.Request) {
	startWeek, endWeek, err := parseCapacityRange(
		r.URL.Query().Get("from"),
		r.URL.Query().Get("to"),
	)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	resp, err := fetchCapacity(r.Context(), s.db, startWeek, endWeek)
	if err != nil {
		log.Printf("fetch capacity: %v", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load capacity"})
		return
	}

	writeJSON(w, http.StatusOK, resp)
}

func parseCapacityRange(fromRaw, toRaw string) (time.Time, time.Time, error) {
	if fromRaw == "" || toRaw == "" {
		return time.Time{}, time.Time{}, errors.New("from and to query parameters are required (YYYY-MM-DD)")
	}

	fromDate, err := time.Parse(time.DateOnly, fromRaw)
	if err != nil {
		return time.Time{}, time.Time{}, errors.New("from must be a valid YYYY-MM-DD date")
	}

	toDate, err := time.Parse(time.DateOnly, toRaw)
	if err != nil {
		return time.Time{}, time.Time{}, errors.New("to must be a valid YYYY-MM-DD date")
	}

	if fromDate.After(toDate) {
		return time.Time{}, time.Time{}, errors.New("from must not be after to")
	}

	startWeek := mondayOfWeek(fromDate)
	endWeek := mondayOfWeek(toDate)

	weekCount := int(endWeek.Sub(startWeek)/(7*24*time.Hour)) + 1
	if weekCount > maxCapacityWeeks {
		return time.Time{}, time.Time{}, fmt.Errorf("date range exceeds maximum of %d weeks", maxCapacityWeeks)
	}

	return startWeek, endWeek, nil
}

func mondayOfWeek(d time.Time) time.Time {
	d = time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, time.UTC)
	offset := (int(d.Weekday()) + 6) % 7
	return d.AddDate(0, 0, -offset)
}

func fetchCapacity(ctx context.Context, db dbQuerier, startWeek, endWeek time.Time) (CapacityResponse, error) {
	people, err := queryPeople(ctx, db)
	if err != nil {
		return CapacityResponse{}, err
	}

	allocs, err := queryWeeklyAllocations(ctx, db, startWeek, endWeek)
	if err != nil {
		return CapacityResponse{}, err
	}

	return buildCapacityResponse(startWeek, endWeek, people, allocs), nil
}

func queryPeople(ctx context.Context, db dbQuerier) ([]personRow, error) {
	rows, err := db.Query(ctx, listPeopleQuery)
	if err != nil {
		return nil, fmt.Errorf("query people: %w", err)
	}
	defer rows.Close()

	var people []personRow
	for rows.Next() {
		var p personRow
		if err := rows.Scan(&p.id, &p.name, &p.weeklyHours); err != nil {
			return nil, fmt.Errorf("scan person: %w", err)
		}
		people = append(people, p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate people: %w", err)
	}

	return people, nil
}

func queryWeeklyAllocations(ctx context.Context, db dbQuerier, startWeek, endWeek time.Time) ([]allocationRow, error) {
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

	var allocs []allocationRow
	for rows.Next() {
		var a allocationRow
		if err := rows.Scan(&a.personID, &a.weekStart, &a.allocatedHours); err != nil {
			return nil, fmt.Errorf("scan weekly allocation: %w", err)
		}
		allocs = append(allocs, a)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate weekly allocations: %w", err)
	}

	return allocs, nil
}

func buildCapacityResponse(startWeek, endWeek time.Time, people []personRow, allocs []allocationRow) CapacityResponse {
	weekCount := int(endWeek.Sub(startWeek)/(7*24*time.Hour)) + 1
	weeks := make([]WeekSummary, weekCount)
	weekIndex := make(map[string]int, weekCount)

	for i := 0; i < weekCount; i++ {
		ws := startWeek.AddDate(0, 0, i*7)
		we := ws.AddDate(0, 0, 6)
		key := ws.Format(time.DateOnly)
		weeks[i] = WeekSummary{
			Start: key,
			End:   we.Format(time.DateOnly),
		}
		weekIndex[key] = i
	}

	personRows := make([]PersonCapacity, len(people))
	personIndex := make(map[int]int, len(people))
	for i, p := range people {
		personRows[i] = PersonCapacity{
			ID:          p.id,
			Name:        p.name,
			WeeklyHours: p.weeklyHours,
			Weeks:       make([]WeekAllocation, weekCount),
		}
		personIndex[p.id] = i
	}

	for _, a := range allocs {
		pi, ok := personIndex[a.personID]
		if !ok {
			continue
		}
		wi, ok := weekIndex[a.weekStart.UTC().Format(time.DateOnly)]
		if !ok {
			continue
		}
		personRows[pi].Weeks[wi].AllocatedHours = a.allocatedHours
	}

	return CapacityResponse{
		From:   weeks[0].Start,
		To:     weeks[len(weeks)-1].End,
		Weeks:  weeks,
		People: personRows,
	}
}
