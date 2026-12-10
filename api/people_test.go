package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestParsePersonID(t *testing.T) {
	if personID, err := parsePersonID("42"); err != nil || personID != 42 {
		t.Fatalf("parsePersonID(\"42\") = (%d, %v), want (42, nil)", personID, err)
	}

	for _, rawID := range []string{"", "0", "-1", "abc", "1.5", "2147483648", "9999999999"} {
		if _, err := parsePersonID(rawID); err == nil {
			t.Fatalf("parsePersonID(%q) expected error, got nil", rawID)
		}
	}
}

func TestParseUpdatePersonBody(t *testing.T) {
	validCases := []struct {
		name string
		body string
		want float64
	}{
		{name: "zero capacity", body: `{"weeklyHours": 0}`, want: 0},
		{name: "fractional capacity", body: `{"weeklyHours": 37.5}`, want: 37.5},
		{name: "max capacity", body: `{"weeklyHours": 168}`, want: 168},
	}

	for _, testCase := range validCases {
		t.Run(testCase.name, func(t *testing.T) {
			gotInput, err := parseUpdatePersonBody(strings.NewReader(testCase.body))
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if gotInput.weeklyHours != testCase.want {
				t.Fatalf("got %v, want %v", gotInput.weeklyHours, testCase.want)
			}
		})
	}

	invalidCases := []struct {
		name string
		body string
	}{
		{name: "empty body", body: ``},
		{name: "missing field", body: `{}`},
		{name: "null field", body: `{"weeklyHours": null}`},
		{name: "negative hours", body: `{"weeklyHours": -1}`},
		{name: "above 168 hours", body: `{"weeklyHours": 169}`},
		{name: "wrong type", body: `{"weeklyHours": "40"}`},
		{name: "unknown field", body: `{"weekly_hours": 40}`},
		{name: "trailing json", body: `{"weeklyHours": 40}{}`},
	}

	for _, testCase := range invalidCases {
		t.Run(testCase.name, func(t *testing.T) {
			if _, err := parseUpdatePersonBody(strings.NewReader(testCase.body)); err == nil {
				t.Fatalf("expected error for %s, got nil", testCase.name)
			}
		})
	}
}

func TestHandleUpdatePerson_BadRequests(t *testing.T) {
	srv := &server{}
	mux := http.NewServeMux()
	mux.HandleFunc("PATCH /api/people/{id}", srv.handleUpdatePerson)

	testCases := []struct {
		name string
		path string
		body string
	}{
		{name: "non-numeric id", path: "/api/people/abc", body: `{"weeklyHours": 40}`},
		{name: "zero id", path: "/api/people/0", body: `{"weeklyHours": 40}`},
		{name: "missing weeklyHours", path: "/api/people/1", body: `{}`},
		{name: "negative weeklyHours", path: "/api/people/1", body: `{"weeklyHours": -5}`},
	}

	for _, testCase := range testCases {
		t.Run(testCase.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPatch, testCase.path, strings.NewReader(testCase.body))
			recorder := httptest.NewRecorder()
			mux.ServeHTTP(recorder, request)

			if recorder.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400", recorder.Code)
			}
			var errorBody map[string]string
			if err := json.Unmarshal(recorder.Body.Bytes(), &errorBody); err != nil {
				t.Fatalf("invalid json: %v", err)
			}
			if errorBody["error"] == "" {
				t.Fatalf("expected non-empty error message")
			}
		})
	}
}

func TestUpdatePersonWeeklyHours_Integration(t *testing.T) {
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		t.Skip("DATABASE_URL not set; skipping Postgres integration test")
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer pool.Close()

	t.Run("updates person and reflects in capacity query", func(t *testing.T) {
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatalf("begin tx: %v", err)
		}
		defer tx.Rollback(ctx)

		var personID int
		if err := tx.QueryRow(ctx, `INSERT INTO people (name, weekly_hours) VALUES ('Patch Test Person', 40) RETURNING id`).Scan(&personID); err != nil {
			t.Fatalf("insert person: %v", err)
		}

		updated, err := updatePersonWeeklyHours(ctx, tx, personID, 24.5, nil)
		if err != nil {
			t.Fatalf("updatePersonWeeklyHours: %v", err)
		}
		if updated.ID != personID || updated.Name != "Patch Test Person" || updated.WeeklyHours != 24.5 {
			t.Fatalf("updated = %+v", updated)
		}

		staleExpected := 40.0
		if _, err := updatePersonWeeklyHours(ctx, tx, personID, 16, &staleExpected); !errors.Is(err, errCapacityConflict) {
			t.Fatalf("stale expected err = %v, want errCapacityConflict", err)
		}

		currentExpected := 24.5
		decimalUpdated, err := updatePersonWeeklyHours(ctx, tx, personID, 37.3, &currentExpected)
		if err != nil {
			t.Fatalf("update to 37.3 with matching expectedWeeklyHours: %v", err)
		}
		decimalExpected := 37.3
		zeroed, err := updatePersonWeeklyHours(ctx, tx, personID, 0, &decimalExpected)
		if err != nil {
			t.Fatalf("update to zero from 37.3: %v", err)
		}
		if decimalUpdated.WeeklyHours != 37.3 || zeroed.WeeklyHours != 0 {
			t.Fatalf("decimal/zero = (%v, %v), want (37.3, 0)", decimalUpdated.WeeklyHours, zeroed.WeeklyHours)
		}

		start, end, _ := parseCapacityRange("2025-12-29", "2026-01-04")
		capacityResp, err := fetchCapacity(ctx, tx, start, end)
		if err != nil {
			t.Fatalf("fetchCapacity: %v", err)
		}
		var matchedPerson *PersonCapacity
		for idx := range capacityResp.People {
			if capacityResp.People[idx].ID == personID {
				matchedPerson = &capacityResp.People[idx]
				break
			}
		}
		if matchedPerson == nil || matchedPerson.WeeklyHours != 0 {
			t.Fatalf("capacity row after update = %+v, want weeklyHours=0", matchedPerson)
		}
	})

	t.Run("missing person returns errPersonNotFound", func(t *testing.T) {
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatalf("begin tx: %v", err)
		}
		defer tx.Rollback(ctx)

		_, err = updatePersonWeeklyHours(ctx, tx, 99999999, 40, nil)
		if !errors.Is(err, errPersonNotFound) {
			t.Fatalf("err = %v, want errPersonNotFound", err)
		}

		expected := 40.0
		_, err = updatePersonWeeklyHours(ctx, tx, 99999999, 32, &expected)
		if !errors.Is(err, errPersonNotFound) {
			t.Fatalf("missing with expected err = %v, want errPersonNotFound", err)
		}
	})
}
