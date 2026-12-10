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
	if id, err := parsePersonID("42"); err != nil || id != 42 {
		t.Fatalf("parsePersonID(\"42\") = (%d, %v), want (42, nil)", id, err)
	}

	for _, raw := range []string{"", "0", "-1", "abc", "1.5"} {
		if _, err := parsePersonID(raw); err == nil {
			t.Fatalf("parsePersonID(%q) expected error, got nil", raw)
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

	for _, tc := range validCases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := parseUpdatePersonBody(strings.NewReader(tc.body))
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got != tc.want {
				t.Fatalf("got %v, want %v", got, tc.want)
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

	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := parseUpdatePersonBody(strings.NewReader(tc.body)); err == nil {
				t.Fatalf("expected error for %s, got nil", tc.name)
			}
		})
	}
}

func TestHandleUpdatePerson_BadRequests(t *testing.T) {
	s := &server{}
	mux := http.NewServeMux()
	mux.HandleFunc("PATCH /api/people/{id}", s.handleUpdatePerson)

	cases := []struct {
		name string
		path string
		body string
	}{
		{name: "non-numeric id", path: "/api/people/abc", body: `{"weeklyHours": 40}`},
		{name: "zero id", path: "/api/people/0", body: `{"weeklyHours": 40}`},
		{name: "missing weeklyHours", path: "/api/people/1", body: `{}`},
		{name: "negative weeklyHours", path: "/api/people/1", body: `{"weeklyHours": -5}`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPatch, tc.path, strings.NewReader(tc.body))
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)

			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400", rec.Code)
			}
			var resp map[string]string
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("invalid json: %v", err)
			}
			if resp["error"] == "" {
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

		updated, err := updatePersonWeeklyHours(ctx, tx, personID, 24.5)
		if err != nil {
			t.Fatalf("updatePersonWeeklyHours: %v", err)
		}
		if updated.ID != personID || updated.Name != "Patch Test Person" || updated.WeeklyHours != 24.5 {
			t.Fatalf("updated = %+v", updated)
		}

		zeroed, err := updatePersonWeeklyHours(ctx, tx, personID, 0)
		if err != nil {
			t.Fatalf("update to zero: %v", err)
		}
		if zeroed.WeeklyHours != 0 {
			t.Fatalf("zeroed.WeeklyHours = %v, want 0", zeroed.WeeklyHours)
		}

		start, end, _ := parseCapacityRange("2025-12-29", "2026-01-04")
		capResp, err := fetchCapacity(ctx, tx, start, end)
		if err != nil {
			t.Fatalf("fetchCapacity: %v", err)
		}
		var found *PersonCapacity
		for i := range capResp.People {
			if capResp.People[i].ID == personID {
				found = &capResp.People[i]
				break
			}
		}
		if found == nil || found.WeeklyHours != 0 {
			t.Fatalf("capacity row after update = %+v, want weeklyHours=0", found)
		}
	})

	t.Run("missing person returns errPersonNotFound", func(t *testing.T) {
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatalf("begin tx: %v", err)
		}
		defer tx.Rollback(ctx)

		_, err = updatePersonWeeklyHours(ctx, tx, 99999999, 40)
		if !errors.Is(err, errPersonNotFound) {
			t.Fatalf("err = %v, want errPersonNotFound", err)
		}
	})
}
