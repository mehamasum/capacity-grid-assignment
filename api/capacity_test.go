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
	testCases := []struct {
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

	for _, testCase := range testCases {
		t.Run(testCase.name, func(t *testing.T) {
			start, end, err := parseCapacityRange(testCase.from, testCase.to)
			if testCase.wantErr {
				if err == nil {
					t.Fatalf("expected error, got nil")
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if gotStart := start.Format(time.DateOnly); gotStart != testCase.wantStart {
				t.Fatalf("start = %s, want %s", gotStart, testCase.wantStart)
			}
			if gotEnd := end.Format(time.DateOnly); gotEnd != testCase.wantEnd {
				t.Fatalf("end = %s, want %s", gotEnd, testCase.wantEnd)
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
	allocations := []allocationRow{
		{personID: 1, weekStart: time.Date(2025, 12, 29, 0, 0, 0, 0, time.UTC), allocatedHours: 40},
		{personID: 5, weekStart: time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC), allocatedHours: 20},
	}

	response := buildCapacityResponse(start, end, people, allocations)
	if response.From != "2025-12-29" || response.To != "2026-01-18" {
		t.Fatalf("range = %s..%s, want 2025-12-29..2026-01-18", response.From, response.To)
	}
	if len(response.Weeks) != 3 {
		t.Fatalf("len(Weeks) = %d, want 3", len(response.Weeks))
	}
	if response.Weeks[1].Start != "2026-01-05" || response.Weeks[1].End != "2026-01-11" {
		t.Fatalf("week 1 = %+v", response.Weeks[1])
	}
	if len(response.People) != 2 {
		t.Fatalf("len(People) = %d, want 2", len(response.People))
	}
	if response.People[0].AllocatedHours[0] != 40 || response.People[0].AllocatedHours[1] != 0 {
		t.Fatalf("Ana allocations = %+v", response.People[0].AllocatedHours)
	}
	if response.People[1].WeeklyHours != 0 || response.People[1].AllocatedHours[1] != 20 {
		t.Fatalf("Eli = %+v", response.People[1])
	}

	emptyResponse := buildCapacityResponse(start, end, nil, nil)
	if emptyResponse.People == nil || len(emptyResponse.People) != 0 {
		t.Fatalf("expected non-nil empty slice for People, got %#v", emptyResponse.People)
	}
}

func TestApplyCapacityFilter(t *testing.T) {
	base := CapacityResponse{
		From:                "2025-12-29",
		To:                  "2026-01-18",
		TotalPeople:         3,
		FilteredPeople:      3,
		OverAllocatedPeople: 2,
		Weeks:               []WeekSummary{{Start: "2025-12-29", End: "2026-01-04"}},
		People: []PersonCapacity{
			{ID: 1, Name: "Ana Ferreira", WeeklyHours: 40, AllocatedHours: []float64{40}},
			{ID: 4, Name: "Dee Okafor", WeeklyHours: 40, AllocatedHours: []float64{45}},
			{ID: 5, Name: "Eli Nakamura", WeeklyHours: 0, AllocatedHours: []float64{20}},
		},
	}

	filtered := applyCapacityFilter(base, capacityFilter{overAllocatedOnly: true, limit: 1, offset: 1})
	if filtered.TotalPeople != 3 || filtered.FilteredPeople != 2 || filtered.OverAllocatedPeople != 2 {
		t.Fatalf("counts = (%d, %d, %d), want (3, 2, 2)", filtered.TotalPeople, filtered.FilteredPeople, filtered.OverAllocatedPeople)
	}
	if len(filtered.People) != 1 || filtered.People[0].Name != "Eli Nakamura" {
		t.Fatalf("page people = %+v, want [Eli Nakamura]", filtered.People)
	}

	searched := applyCapacityFilter(base, capacityFilter{searchQuery: "dee"})
	if searched.FilteredPeople != 1 || searched.People[0].ID != 4 {
		t.Fatalf("searched = %+v, want Dee Okafor", searched)
	}
}

func TestHandleCapacity_BadRequests(t *testing.T) {
	srv := &server{}

	invalidURLs := []string{
		"/api/capacity",
		"/api/capacity?from=2026-01-05",
		"/api/capacity?from=bad&to=2026-01-05",
		"/api/capacity?from=2026-01-12&to=2026-01-05",
		"/api/capacity?from=2025-12-29&to=2026-01-16&limit=0",
		"/api/capacity?from=2025-12-29&to=2026-01-16&offset=-1",
		"/api/capacity?from=2025-12-29&to=2026-01-16&overAllocatedOnly=maybe",
	}

	for _, requestURL := range invalidURLs {
		request := httptest.NewRequest(http.MethodGet, requestURL, nil)
		recorder := httptest.NewRecorder()
		srv.handleCapacity(recorder, request)

		if recorder.Code != http.StatusBadRequest {
			t.Fatalf("%s: status = %d, want 400", requestURL, recorder.Code)
		}
		var errorBody map[string]string
		if err := json.Unmarshal(recorder.Body.Bytes(), &errorBody); err != nil {
			t.Fatalf("%s: invalid json: %v", requestURL, err)
		}
		if errorBody["error"] == "" {
			t.Fatalf("%s: expected non-empty error field", requestURL)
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

		response, err := fetchCapacity(ctx, pool, start, end)
		if err != nil {
			t.Fatalf("fetchCapacity: %v", err)
		}
		if len(response.People) != 500 {
			t.Fatalf("len(People) = %d, want 500", len(response.People))
		}
		if len(response.Weeks) != 3 {
			t.Fatalf("len(Weeks) = %d, want 3", len(response.Weeks))
		}

		peopleByID := make(map[int]PersonCapacity, len(response.People))
		for _, person := range response.People {
			peopleByID[person.ID] = person
		}

		ana := peopleByID[1]
		if ana.AllocatedHours[0] != 40 || ana.AllocatedHours[1] != 0 || ana.AllocatedHours[2] != 30 {
			t.Fatalf("Ana allocations = %+v, want [40 0 30]", ana.AllocatedHours)
		}

		dee := peopleByID[4]
		if dee.AllocatedHours[1] != 45 {
			t.Fatalf("Dee week 2 = %v, want 45 (over-allocated)", dee.AllocatedHours[1])
		}

		eli := peopleByID[5]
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
		response, err := fetchCapacity(ctx, tx, start, end)
		if err != nil {
			t.Fatalf("fetchCapacity: %v", err)
		}

		var matchedPerson *PersonCapacity
		for idx := range response.People {
			if response.People[idx].ID == personID {
				matchedPerson = &response.People[idx]
				break
			}
		}
		if matchedPerson == nil {
			t.Fatalf("inserted test worker not returned")
		}
		if matchedPerson.AllocatedHours[0] != 4 || matchedPerson.AllocatedHours[1] != 4 {
			t.Fatalf("got allocations = %+v, want [4 4]", matchedPerson.AllocatedHours)
		}
	})

	t.Run("range-spanning multi-project sum and unallocated person", func(t *testing.T) {
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatalf("begin tx: %v", err)
		}
		defer tx.Rollback(ctx)

		var busyPersonID int
		if err := tx.QueryRow(ctx, `INSERT INTO people (name, weekly_hours) VALUES ('Busy Worker', 40) RETURNING id`).Scan(&busyPersonID); err != nil {
			t.Fatalf("insert busy person: %v", err)
		}
		var idlePersonID int
		if err := tx.QueryRow(ctx, `INSERT INTO people (name, weekly_hours) VALUES ('Idle Worker', 32) RETURNING id`).Scan(&idlePersonID); err != nil {
			t.Fatalf("insert idle person: %v", err)
		}
		var projectAID, projectBID int
		if err := tx.QueryRow(ctx, `INSERT INTO projects (name) VALUES ('Project A') RETURNING id`).Scan(&projectAID); err != nil {
			t.Fatalf("insert project A: %v", err)
		}
		if err := tx.QueryRow(ctx, `INSERT INTO projects (name) VALUES ('Project B') RETURNING id`).Scan(&projectBID); err != nil {
			t.Fatalf("insert project B: %v", err)
		}

		// Project A spans before and after the queried window (Dec 22 - Jan 23 at 2.5h/day = 12.5h/week).
		// Project B adds Mon-Wed of week 2 (Jan 5 - Jan 7 at 3.5h/day = 10.5h).
		if _, err := tx.Exec(ctx, `
			INSERT INTO assignments (person_id, project_id, start_date, end_date, hours_per_day)
			VALUES ($1, $2, '2025-12-22', '2026-01-23', 2.5),
			       ($1, $3, '2026-01-05', '2026-01-07', 3.5)
		`, busyPersonID, projectAID, projectBID); err != nil {
			t.Fatalf("insert assignments: %v", err)
		}

		start, end, _ := parseCapacityRange("2025-12-29", "2026-01-11")
		response, err := fetchCapacity(ctx, tx, start, end)
		if err != nil {
			t.Fatalf("fetchCapacity: %v", err)
		}

		peopleByID := make(map[int]PersonCapacity, len(response.People))
		for _, person := range response.People {
			peopleByID[person.ID] = person
		}

		busy := peopleByID[busyPersonID]
		if busy.AllocatedHours[0] != 12.5 || busy.AllocatedHours[1] != 23 {
			t.Fatalf("busy allocations = %+v, want [12.5 23]", busy.AllocatedHours)
		}

		idle := peopleByID[idlePersonID]
		if idle.AllocatedHours[0] != 0 || idle.AllocatedHours[1] != 0 {
			t.Fatalf("idle allocations = %+v, want [0 0]", idle.AllocatedHours)
		}
	})
}
