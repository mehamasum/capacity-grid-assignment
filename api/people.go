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
func (s *server) handleUpdatePerson(w http.ResponseWriter, r *http.Request) {
	id, err := parsePersonID(r.PathValue("id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxUpdateBodyBytes)
	weeklyHours, err := parseUpdatePersonBody(r.Body)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	person, err := updatePersonWeeklyHours(r.Context(), s.db, id, weeklyHours)
	if errors.Is(err, errPersonNotFound) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "person not found"})
		return
	}
	if err != nil {
		log.Printf("update person %d: %v", id, err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to update person"})
		return
	}

	writeJSON(w, http.StatusOK, person)
}

func parsePersonID(raw string) (int, error) {
	id, err := strconv.Atoi(raw)
	if err != nil || id <= 0 {
		return 0, errors.New("person id must be a positive integer")
	}
	return id, nil
}

func parseUpdatePersonBody(body io.Reader) (float64, error) {
	var req updatePersonRequest
	dec := json.NewDecoder(body)
	dec.DisallowUnknownFields()

	if err := dec.Decode(&req); err != nil {
		return 0, errors.New("request body must be valid JSON with weeklyHours")
	}

	var extra any
	if err := dec.Decode(&extra); !errors.Is(err, io.EOF) {
		return 0, errors.New("request body must contain a single JSON object")
	}

	if req.WeeklyHours == nil {
		return 0, errors.New("weeklyHours is required")
	}

	hours := *req.WeeklyHours
	if math.IsNaN(hours) || math.IsInf(hours, 0) || hours < 0 || hours > maxWeeklyHours {
		return 0, fmt.Errorf("weeklyHours must be between 0 and %.0f", maxWeeklyHours)
	}

	return hours, nil
}

func updatePersonWeeklyHours(ctx context.Context, db rowQuerier, id int, weeklyHours float64) (PersonResponse, error) {
	var person PersonResponse
	err := db.QueryRow(ctx, updatePersonWeeklyHoursQuery, weeklyHours, id).
		Scan(&person.ID, &person.Name, &person.WeeklyHours)
	if errors.Is(err, pgx.ErrNoRows) {
		return PersonResponse{}, errPersonNotFound
	}
	if err != nil {
		return PersonResponse{}, fmt.Errorf("update person weekly_hours: %w", err)
	}

	return person, nil
}
