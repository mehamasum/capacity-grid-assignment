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
	errPersonNotFound   = newLocalizedError(msgPersonNotFound)
	errCapacityConflict = newLocalizedError(msgCapacityConflict)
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
		writeLocalizedError(writer, request, http.StatusBadRequest, err)
		return
	}

	request.Body = http.MaxBytesReader(writer, request.Body, maxUpdateBodyBytes)
	input, err := parseUpdatePersonBody(request.Body)
	if err != nil {
		writeLocalizedError(writer, request, http.StatusBadRequest, err)
		return
	}

	person, err := updatePersonWeeklyHours(request.Context(), s.db, personID, input.weeklyHours, input.expectedWeeklyHours)
	if errors.Is(err, errPersonNotFound) {
		writeLocalizedKeyError(writer, request, http.StatusNotFound, msgPersonNotFound)
		return
	}
	if errors.Is(err, errCapacityConflict) {
		writeLocalizedKeyError(writer, request, http.StatusConflict, msgCapacityConflict)
		return
	}
	if err != nil {
		log.Printf("update person %d: %v", personID, err)
		writeLocalizedKeyError(writer, request, http.StatusInternalServerError, msgPersonUpdateFailed)
		return
	}

	writer.Header().Set("Content-Language", resolveLocale(request.Header.Get("Accept-Language")))
	writeJSON(writer, http.StatusOK, person)
}

func parsePersonID(rawID string) (int, error) {
	// people.id is Postgres serial (signed 32-bit int), so reject > int32 max as 400.
	personID, err := strconv.ParseInt(rawID, 10, 32)
	if err != nil || personID <= 0 {
		return 0, newLocalizedError(msgInvalidPersonID)
	}
	return int(personID), nil
}

func parseUpdatePersonBody(body io.Reader) (updatePersonInput, error) {
	var payload updatePersonRequest
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()

	if err := decoder.Decode(&payload); err != nil {
		return updatePersonInput{}, newLocalizedError(msgInvalidJSONBody)
	}

	var trailingToken any
	if err := decoder.Decode(&trailingToken); !errors.Is(err, io.EOF) {
		return updatePersonInput{}, newLocalizedError(msgMultipleJSONObjects)
	}

	if payload.WeeklyHours == nil {
		return updatePersonInput{}, newLocalizedError(msgWeeklyHoursRequired)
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
		return newLocalizedError(msgHoursOutOfRange, fieldName, maxWeeklyHours)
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
