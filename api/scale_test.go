package main

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func TestFetchCapacity_Scale(t *testing.T) {
	pool := openTestPool(t)
	ctx := context.Background()

	t.Run("seeded 500 people across 104 weeks (2 years)", func(t *testing.T) {
		startWeek, endWeek, err := parseCapacityRange("2025-06-02", "2027-05-24")
		if err != nil {
			t.Fatalf("parse range: %v", err)
		}

		queryStart := time.Now()
		response, err := fetchCapacity(ctx, pool, startWeek, endWeek)
		queryElapsed := time.Since(queryStart)
		if err != nil {
			t.Fatalf("fetchCapacity: %v", err)
		}

		if len(response.Weeks) != 104 {
			t.Fatalf("len(Weeks) = %d, want 104", len(response.Weeks))
		}
		if len(response.People) != 500 {
			t.Fatalf("len(People) = %d, want 500", len(response.People))
		}

		payload, err := json.Marshal(response)
		if err != nil {
			t.Fatalf("marshal json: %v", err)
		}

		t.Logf(
			"500 people x 104 weeks: query+build=%s, json=%d bytes",
			queryElapsed,
			len(payload),
		)
		if queryElapsed > 2*time.Second {
			t.Fatalf("500 x 104 query took %s, expected <= 2s", queryElapsed)
		}
	})

	t.Run("synthetic 3000 people and 176k+ assignments across 12 and 104 weeks", func(t *testing.T) {
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatalf("begin tx: %v", err)
		}
		defer tx.Rollback(ctx)

		seedSyntheticScaleData(ctx, t, tx, 2500, 50000)

		cases := []struct {
			name      string
			from      string
			to        string
			wantWeeks int
			maxTime   time.Duration
		}{
			{
				name:      "3000 people x 12 weeks",
				from:      "2025-12-29",
				to:        "2026-03-22",
				wantWeeks: 12,
				maxTime:   2 * time.Second,
			},
			{
				name:      "3000 people x 104 weeks",
				from:      "2025-06-02",
				to:        "2027-05-24",
				wantWeeks: 104,
				maxTime:   3 * time.Second,
			},
		}

		for _, testCase := range cases {
			t.Run(testCase.name, func(t *testing.T) {
				startWeek, endWeek, err := parseCapacityRange(testCase.from, testCase.to)
				if err != nil {
					t.Fatalf("parse range: %v", err)
				}

				queryStart := time.Now()
				response, err := fetchCapacity(ctx, tx, startWeek, endWeek)
				queryElapsed := time.Since(queryStart)
				if err != nil {
					t.Fatalf("fetchCapacity: %v", err)
				}

				if len(response.Weeks) != testCase.wantWeeks {
					t.Fatalf("len(Weeks) = %d, want %d", len(response.Weeks), testCase.wantWeeks)
				}
				if len(response.People) != 3000 {
					t.Fatalf("len(People) = %d, want 3000", len(response.People))
				}

				payload, err := json.Marshal(response)
				if err != nil {
					t.Fatalf("marshal json: %v", err)
				}

				t.Logf(
					"%s: query+build=%s, json=%d bytes",
					testCase.name,
					queryElapsed,
					len(payload),
				)
				if queryElapsed > testCase.maxTime {
					t.Fatalf("%s took %s, expected <= %s", testCase.name, queryElapsed, testCase.maxTime)
				}
			})
		}
	})
}

func seedSyntheticScaleData(
	ctx context.Context,
	t *testing.T,
	tx pgx.Tx,
	extraPeople int,
	extraAssignments int,
) {
	t.Helper()

	if _, err := tx.Exec(ctx, `
		INSERT INTO people (name, weekly_hours)
		SELECT
			'Scale Person ' || gs,
			(ARRAY[20, 24, 32, 40])[1 + (gs % 4)]
		FROM generate_series(1, $1) AS gs
	`, extraPeople); err != nil {
		t.Fatalf("insert synthetic people: %v", err)
	}

	if _, err := tx.Exec(ctx, `
		WITH added_people AS (
			SELECT id, row_number() OVER (ORDER BY id) AS rn
			FROM people
			ORDER BY id DESC
			LIMIT $1
		),
		first_project AS (
			SELECT id FROM projects ORDER BY id LIMIT 1
		)
		INSERT INTO assignments (person_id, project_id, start_date, end_date, hours_per_day)
		SELECT
			ap.id,
			fp.id,
			DATE '2025-06-02' + ((gs % 700) || ' days')::interval,
			DATE '2025-06-02' + (((gs % 700) + 4) || ' days')::interval,
			(ARRAY[2, 4, 6, 8])[1 + (gs % 4)]
		FROM generate_series(1, $2) AS gs
		JOIN added_people ap ON ap.rn = 1 + (gs % $1)
		CROSS JOIN first_project fp
	`, extraPeople, extraAssignments); err != nil {
		t.Fatalf("insert synthetic assignments: %v", err)
	}
}

func BenchmarkFetchCapacity_104Weeks(b *testing.B) {
	pool := openTestPool(b)
	ctx := context.Background()

	startWeek, endWeek, err := parseCapacityRange("2025-06-02", "2027-05-24")
	if err != nil {
		b.Fatalf("parse range: %v", err)
	}

	b.ResetTimer()
	for b.Loop() {
		if _, err := fetchCapacity(ctx, pool, startWeek, endWeek); err != nil {
			b.Fatalf("fetchCapacity: %v", err)
		}
	}
}
