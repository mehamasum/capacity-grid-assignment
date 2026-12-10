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

const updatePersonIfExpectedQuery = `
UPDATE people
SET weekly_hours = $1
WHERE id = $2 AND weekly_hours::double precision = $3
RETURNING id, name, weekly_hours::double precision
`

const personExistsQuery = `SELECT EXISTS(SELECT 1 FROM people WHERE id = $1)`

var (
	errPersonNotFound  = errors.New("person not found")
	errCapacityConflict = errors.New("weekly hours were updated by another session; refresh and try again")
)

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
	WeeklyHours         *float64 `json:"weeklyHours"`
	ExpectedWeeklyHours *float64 `json:"expectedWeeklyHours"`
}

type updatePersonInput struct {
	weeklyHours         float64
	expectedWeeklyHours *float64
}

// handleUpdatePerson serves PATCH /api/people/{id}.
// It validates and updates a person's weekly_hours capacity and returns the
// updated person record. If expectedWeeklyHours is supplied and does not match
// the current stored value, it returns 409 Conflict.
func (s *server) handleUpdatePerson(writer http.ResponseWriter, request *http.Request) {
	personID, err := parsePersonID(request.PathValue("id"))
	if err != nil {
		writeError(writer, http.StatusBadRequest, err.Error())
		return
	}

	request.Body = http.MaxBytesReader(writer, request.Body, maxUpdateBodyBytes)
	input, err := parseUpdatePersonBody(request.Body)
	if err != nil {
		writeError(writer, http.StatusBadRequest, err.Error())
		return
	}

	person, err := updatePersonWeeklyHours(request.Context(), s.db, personID, input.weeklyHours, input.expectedWeeklyHours)
	if errors.Is(err, errPersonNotFound) {
		writeError(writer, http.StatusNotFound, "person not found")
		return
	}
	if errors.Is(err, errCapacityConflict) {
		writeError(writer, http.StatusConflict, err.Error())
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

func parseUpdatePersonBody(body io.Reader) (updatePersonInput, error) {
	var payload updatePersonRequest
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()

	if err := decoder.Decode(&payload); err != nil {
		return updatePersonInput{}, errors.New("request body must be valid JSON with weeklyHours")
	}

	var trailingToken any
	if err := decoder.Decode(&trailingToken); !errors.Is(err, io.EOF) {
		return updatePersonInput{}, errors.New("request body must contain a single JSON object")
	}

	if payload.WeeklyHours == nil {
		return updatePersonInput{}, errors.New("weeklyHours is required")
	}

	if err := validateWeeklyHours("weeklyHours", *payload.WeeklyHours); err != nil {
		return updatePersonInput{}, err
	}

	if payload.ExpectedWeeklyHours != nil {
		if err := validateWeeklyHours("expectedWeeklyHours", *payload.ExpectedWeeklyHours); err != nil {
			return updatePersonInput{}, err
		}
	}

	return updatePersonInput{
		weeklyHours:         *payload.WeeklyHours,
		expectedWeeklyHours: payload.ExpectedWeeklyHours,
	}, nil
}

func validateWeeklyHours(fieldName string, hours float64) error {
	if math.IsNaN(hours) || math.IsInf(hours, 0) || hours < 0 || hours > maxWeeklyHours {
		return fmt.Errorf("%s must be between 0 and %.0f", fieldName, maxWeeklyHours)
	}
	return nil
}

func updatePersonWeeklyHours(
	ctx context.Context,
	db rowQuerier,
	personID int,
	weeklyHours float64,
	expectedWeeklyHours *float64,
) (PersonResponse, error) {
	var person PersonResponse
	var err error

	if expectedWeeklyHours != nil {
		err = db.QueryRow(ctx, updatePersonIfExpectedQuery, weeklyHours, personID, *expectedWeeklyHours).
			Scan(&person.ID, &person.Name, &person.WeeklyHours)
	} else {
		err = db.QueryRow(ctx, updatePersonWeeklyHoursQuery, weeklyHours, personID).
			Scan(&person.ID, &person.Name, &person.WeeklyHours)
	}

	if errors.Is(err, pgx.ErrNoRows) {
		if expectedWeeklyHours != nil {
			var exists bool
			if existsErr := db.QueryRow(ctx, personExistsQuery, personID).Scan(&exists); existsErr != nil {
				return PersonResponse{}, fmt.Errorf("check person exists: %w", existsErr)
			}
			if exists {
				return PersonResponse{}, errCapacityConflict
			}
		}
		return PersonResponse{}, errPersonNotFound
	}
	if err != nil {
		return PersonResponse{}, fmt.Errorf("update person weekly_hours: %w", err)
	}

	return person, nil
}
