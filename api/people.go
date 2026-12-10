package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
)

const (
	maxWeeklyHours     = 168.0
	maxUpdateBodyBytes = 64 << 10
)

const updatePersonWeeklyHoursQuery = `
UPDATE people
SET weekly_hours = $1
WHERE id = $2
RETURNING id, name, weekly_hours::double precision
`

var errPersonNotFound = errors.New("person not found")

type rowQuerier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// PersonResponse is the JSON payload returned by PATCH /api/people/{id}.
type PersonResponse struct {
	ID          int     `json:"id"`
	Name        string  `json:"name"`
	WeeklyHours float64 `json:"weeklyHours"`
}

type updatePersonRequest struct {
	WeeklyHours *float64 `json:"weeklyHours"`
}

// handleUpdatePerson serves PATCH /api/people/{id}.
// It validates and updates a person's weekly_hours capacity and returns the
// updated person record so callers can keep grid state consistent.
func (s *server) handleUpdatePerson(writer http.ResponseWriter, request *http.Request) {
	personID, err := parsePersonID(request.PathValue("id"))
	if err != nil {
		writeError(writer, http.StatusBadRequest, err.Error())
		return
	}

	request.Body = http.MaxBytesReader(writer, request.Body, maxUpdateBodyBytes)
	weeklyHours, err := parseUpdatePersonBody(request.Body)
	if err != nil {
		writeError(writer, http.StatusBadRequest, err.Error())
		return
	}

	person, err := updatePersonWeeklyHours(request.Context(), s.db, personID, weeklyHours)
	if errors.Is(err, errPersonNotFound) {
		writeError(writer, http.StatusNotFound, "person not found")
		return
	}
	if err != nil {
		log.Printf("update person %d: %v", personID, err)
		writeError(writer, http.StatusInternalServerError, "failed to update person")
		return
	}

	writeJSON(writer, http.StatusOK, person)
}

func parsePersonID(rawID string) (int, error) {
	// people.id is Postgres serial (signed 32-bit int), so reject > int32 max as 400.
	personID, err := strconv.ParseInt(rawID, 10, 32)
	if err != nil || personID <= 0 {
		return 0, errors.New("person id must be a positive integer")
	}
	return int(personID), nil
}

func parseUpdatePersonBody(body io.Reader) (float64, error) {
	var payload updatePersonRequest
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()

	if err := decoder.Decode(&payload); err != nil {
		return 0, errors.New("request body must be valid JSON with weeklyHours")
	}

	var trailingToken any
	if err := decoder.Decode(&trailingToken); !errors.Is(err, io.EOF) {
		return 0, errors.New("request body must contain a single JSON object")
	}

	if payload.WeeklyHours == nil {
		return 0, errors.New("weeklyHours is required")
	}

	hours := *payload.WeeklyHours
	if math.IsNaN(hours) || math.IsInf(hours, 0) || hours < 0 || hours > maxWeeklyHours {
		return 0, fmt.Errorf("weeklyHours must be between 0 and %.0f", maxWeeklyHours)
	}

	return hours, nil
}

func updatePersonWeeklyHours(
	ctx context.Context,
	db rowQuerier,
	personID int,
	weeklyHours float64,
) (PersonResponse, error) {
	var person PersonResponse
	err := db.QueryRow(ctx, updatePersonWeeklyHoursQuery, weeklyHours, personID).
		Scan(&person.ID, &person.Name, &person.WeeklyHours)
	if errors.Is(err, pgx.ErrNoRows) {
		return PersonResponse{}, errPersonNotFound
	}
	if err != nil {
		return PersonResponse{}, fmt.Errorf("update person weekly_hours: %w", err)
	}

	return person, nil
}
