package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestParseCapacityRange(t *testing.T) {
	cases := []struct {
		name      string
		from      string
		to        string
		wantStart string
		wantEnd   string
		wantErr   bool
	}{
		{
			name:      "aligned weeks",
			from:      "2025-12-29",
			to:        "2026-01-16",
			wantStart: "2025-12-29",
			wantEnd:   "2026-01-12",
		},
		{
			name:      "mid-week and sunday snapping",
			from:      "2026-01-04",
			to:        "2026-01-07",
			wantStart: "2025-12-29",
			wantEnd:   "2026-01-05",
		},
		{
			name:      "single day range",
			from:      "2026-01-08",
			to:        "2026-01-08",
			wantStart: "2026-01-05",
			wantEnd:   "2026-01-05",
		},
		{
			name:    "missing params",
			from:    "",
			to:      "2026-01-16",
			wantErr: true,
		},
		{
			name:    "invalid date format",
			from:    "12/29/2025",
			to:      "2026-01-16",
			wantErr: true,
		},
		{
			name:    "from after to",
			from:    "2026-01-19",
			to:      "2026-01-12",
			wantErr: true,
		},
		{
			name:    "exceeds max weeks",
			from:    "2024-01-01",
			to:      "2026-02-01",
			wantErr: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			start, end, err := parseCapacityRange(tc.from, tc.to)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got nil")
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got := start.Format(time.DateOnly); got != tc.wantStart {
				t.Fatalf("start = %s, want %s", got, tc.wantStart)
			}
			if got := end.Format(time.DateOnly); got != tc.wantEnd {
				t.Fatalf("end = %s, want %s", got, tc.wantEnd)
			}
		})
	}
}

func TestBuildCapacityResponse(t *testing.T) {
	start := time.Date(2025, 12, 29, 0, 0, 0, 0, time.UTC)
	end := time.Date(2026, 1, 12, 0, 0, 0, 0, time.UTC)

	people := []personRow{
		{id: 1, name: "Ana", weeklyHours: 40},
		{id: 5, name: "Eli", weeklyHours: 0},
	}
	allocs := []allocationRow{
		{personID: 1, weekStart: time.Date(2025, 12, 29, 0, 0, 0, 0, time.UTC), allocatedHours: 40},
		{personID: 5, weekStart: time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC), allocatedHours: 20},
	}

	resp := buildCapacityResponse(start, end, people, allocs)
	if resp.From != "2025-12-29" || resp.To != "2026-01-18" {
		t.Fatalf("range = %s..%s, want 2025-12-29..2026-01-18", resp.From, resp.To)
	}
	if len(resp.Weeks) != 3 {
		t.Fatalf("len(Weeks) = %d, want 3", len(resp.Weeks))
	}
	if resp.Weeks[1].Start != "2026-01-05" || resp.Weeks[1].End != "2026-01-11" {
		t.Fatalf("week 1 = %+v", resp.Weeks[1])
	}
	if len(resp.People) != 2 {
		t.Fatalf("len(People) = %d, want 2", len(resp.People))
	}
	if resp.People[0].AllocatedHours[0] != 40 || resp.People[0].AllocatedHours[1] != 0 {
		t.Fatalf("Ana allocations = %+v", resp.People[0].AllocatedHours)
	}
	if resp.People[1].WeeklyHours != 0 || resp.People[1].AllocatedHours[1] != 20 {
		t.Fatalf("Eli = %+v", resp.People[1])
	}

	empty := buildCapacityResponse(start, end, nil, nil)
	if empty.People == nil || len(empty.People) != 0 {
		t.Fatalf("expected non-nil empty slice for People, got %#v", empty.People)
	}
}

func TestHandleCapacity_BadRequests(t *testing.T) {
	s := &server{}

	urls := []string{
		"/api/capacity",
		"/api/capacity?from=2026-01-05",
		"/api/capacity?from=bad&to=2026-01-05",
		"/api/capacity?from=2026-01-12&to=2026-01-05",
	}

	for _, u := range urls {
		req := httptest.NewRequest(http.MethodGet, u, nil)
		rec := httptest.NewRecorder()
		s.handleCapacity(rec, req)

		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%s: status = %d, want 400", u, rec.Code)
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("%s: invalid json: %v", u, err)
		}
		if body["error"] == "" {
			t.Fatalf("%s: expected non-empty error field", u)
		}
	}
}

func TestFetchCapacity_Integration(t *testing.T) {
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

	t.Run("seeded range spot check", func(t *testing.T) {
		start, end, err := parseCapacityRange("2025-12-29", "2026-01-16")
		if err != nil {
			t.Fatalf("parse range: %v", err)
		}

		resp, err := fetchCapacity(ctx, pool, start, end)
		if err != nil {
			t.Fatalf("fetchCapacity: %v", err)
		}
		if len(resp.People) != 500 {
			t.Fatalf("len(People) = %d, want 500", len(resp.People))
		}
		if len(resp.Weeks) != 3 {
			t.Fatalf("len(Weeks) = %d, want 3", len(resp.Weeks))
		}

		byID := make(map[int]PersonCapacity, len(resp.People))
		for _, p := range resp.People {
			byID[p.ID] = p
		}

		ana := byID[1]
		if ana.AllocatedHours[0] != 40 || ana.AllocatedHours[1] != 0 || ana.AllocatedHours[2] != 30 {
			t.Fatalf("Ana allocations = %+v, want [40 0 30]", ana.AllocatedHours)
		}

		dee := byID[4]
		if dee.AllocatedHours[1] != 45 {
			t.Fatalf("Dee week 2 = %v, want 45 (over-allocated)", dee.AllocatedHours[1])
		}

		eli := byID[5]
		if eli.WeeklyHours != 0 || eli.AllocatedHours[1] != 20 {
			t.Fatalf("Eli = %+v, want weeklyHours=0 and week 2=20", eli)
		}
	})

	t.Run("cross-week split and weekend exclusion", func(t *testing.T) {
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatalf("begin tx: %v", err)
		}
		defer tx.Rollback(ctx)

		var personID int
		if err := tx.QueryRow(ctx, `INSERT INTO people (name, weekly_hours) VALUES ('Test Worker', 32) RETURNING id`).Scan(&personID); err != nil {
			t.Fatalf("insert person: %v", err)
		}
		var projectID int
		if err := tx.QueryRow(ctx, `INSERT INTO projects (name) VALUES ('Test Project') RETURNING id`).Scan(&projectID); err != nil {
			t.Fatalf("insert project: %v", err)
		}

		// Fri 2026-01-09 through Mon 2026-01-12 at 4h/day: 1 weekday in week 1, 1 weekday in week 2 (Sat/Sun excluded).
		// Also insert a weekend-only row and an inverted-date row (start > end) to verify neither corrupts totals.
		if _, err := tx.Exec(ctx, `
			INSERT INTO assignments (person_id, project_id, start_date, end_date, hours_per_day)
			VALUES ($1, $2, '2026-01-09', '2026-01-12', 4),
			       ($1, $2, '2026-01-10', '2026-01-11', 8),
			       ($1, $2, '2026-01-09', '2026-01-05', 8)
		`, personID, projectID); err != nil {
			t.Fatalf("insert assignments: %v", err)
		}

		start, end, _ := parseCapacityRange("2026-01-05", "2026-01-16")
		resp, err := fetchCapacity(ctx, tx, start, end)
		if err != nil {
			t.Fatalf("fetchCapacity: %v", err)
		}

		var got *PersonCapacity
		for i := range resp.People {
			if resp.People[i].ID == personID {
				got = &resp.People[i]
				break
			}
		}
		if got == nil {
			t.Fatalf("inserted test worker not returned")
		}
		if got.AllocatedHours[0] != 4 || got.AllocatedHours[1] != 4 {
			t.Fatalf("got allocations = %+v, want [4 4]", got.AllocatedHours)
		}
	})
}
