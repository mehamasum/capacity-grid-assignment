package main

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func openTestPool(tb testing.TB) *pgxpool.Pool {
	tb.Helper()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		tb.Skip("DATABASE_URL not set; skipping Postgres integration test")
	}

	pool, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		tb.Fatalf("connect: %v", err)
	}
	tb.Cleanup(pool.Close)
	return pool
}

func TestRoutes_HTTPIntegration(t *testing.T) {
	pool := openTestPool(t)
	handler := (&server{db: pool}).routes()

	t.Run("GET /api/health returns seeded people count", func(t *testing.T) {
		request := httptest.NewRequest(http.MethodGet, "/api/health", nil)
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)

		if recorder.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", recorder.Code)
		}
		var body struct {
			OK     bool `json:"ok"`
			People int  `json:"people"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode health json: %v", err)
		}
		if !body.OK || body.People != 500 {
			t.Fatalf("health = %+v, want ok=true people=500", body)
		}
	})

	t.Run("PATCH /api/people/{id} returns 404 for unknown person", func(t *testing.T) {
		request := httptest.NewRequest(
			http.MethodPatch,
			"/api/people/99999999",
			strings.NewReader(`{"weeklyHours": 32}`),
		)
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)

		if recorder.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want 404", recorder.Code)
		}
		var errorBody map[string]string
		if err := json.Unmarshal(recorder.Body.Bytes(), &errorBody); err != nil {
			t.Fatalf("decode error json: %v", err)
		}
		if errorBody["error"] != "person not found" {
			t.Fatalf("error = %q, want %q", errorBody["error"], "person not found")
		}
	})

	t.Run("PATCH /api/people/{id} persists and reflects in GET /api/capacity", func(t *testing.T) {
		ctx := context.Background()
		var personID int
		if err := pool.QueryRow(
			ctx,
			`INSERT INTO people (name, weekly_hours) VALUES ('HTTP Integration Person', 40) RETURNING id`,
		).Scan(&personID); err != nil {
			t.Fatalf("insert test person: %v", err)
		}
		t.Cleanup(func() {
			_, _ = pool.Exec(ctx, `DELETE FROM people WHERE id = $1`, personID)
		})

		patchReq := httptest.NewRequest(
			http.MethodPatch,
			fmt.Sprintf("/api/people/%d", personID),
			strings.NewReader(`{"weeklyHours": 25.5}`),
		)
		patchRec := httptest.NewRecorder()
		handler.ServeHTTP(patchRec, patchReq)

		if patchRec.Code != http.StatusOK {
			t.Fatalf("PATCH status = %d, want 200 (body: %s)", patchRec.Code, patchRec.Body.String())
		}
		var updated PersonResponse
		if err := json.Unmarshal(patchRec.Body.Bytes(), &updated); err != nil {
			t.Fatalf("decode PATCH response: %v", err)
		}
		if updated.ID != personID || updated.WeeklyHours != 25.5 {
			t.Fatalf("updated = %+v, want id=%d weeklyHours=25.5", updated, personID)
		}

		capReq := httptest.NewRequest(http.MethodGet, "/api/capacity?from=2025-12-29&to=2026-01-16", nil)
		capRec := httptest.NewRecorder()
		handler.ServeHTTP(capRec, capReq)

		if capRec.Code != http.StatusOK {
			t.Fatalf("GET /api/capacity status = %d, want 200", capRec.Code)
		}
		if gotType := capRec.Header().Get("Content-Type"); !strings.HasPrefix(gotType, "application/json") {
			t.Fatalf("Content-Type = %q, want application/json", gotType)
		}

		var capacity CapacityResponse
		if err := json.Unmarshal(capRec.Body.Bytes(), &capacity); err != nil {
			t.Fatalf("decode capacity json: %v", err)
		}
		if len(capacity.Weeks) != 3 {
			t.Fatalf("len(Weeks) = %d, want 3", len(capacity.Weeks))
		}

		var found *PersonCapacity
		for idx := range capacity.People {
			if capacity.People[idx].ID == personID {
				found = &capacity.People[idx]
				break
			}
		}
		if found == nil {
			t.Fatalf("temporary person %d missing from GET /api/capacity", personID)
		}
		if found.WeeklyHours != 25.5 {
			t.Fatalf("found.WeeklyHours = %v, want 25.5", found.WeeklyHours)
		}
		if len(found.AllocatedHours) != 3 || found.AllocatedHours[0] != 0 || found.AllocatedHours[1] != 0 || found.AllocatedHours[2] != 0 {
			t.Fatalf("found.AllocatedHours = %+v, want [0 0 0]", found.AllocatedHours)
		}

		conflictReq := httptest.NewRequest(
			http.MethodPatch,
			fmt.Sprintf("/api/people/%d", personID),
			strings.NewReader(`{"weeklyHours": 32, "expectedWeeklyHours": 40}`),
		)
		conflictRec := httptest.NewRecorder()
		handler.ServeHTTP(conflictRec, conflictReq)
		if conflictRec.Code != http.StatusConflict {
			t.Fatalf("stale PATCH status = %d, want 409", conflictRec.Code)
		}
	})

	t.Run("GET /api/capacity supports gzip, server pagination, and overAllocatedOnly", func(t *testing.T) {
		request := httptest.NewRequest(
			http.MethodGet,
			"/api/capacity?from=2025-12-29&to=2026-01-16&overAllocatedOnly=true&limit=10&offset=0",
			nil,
		)
		request.Header.Set("Accept-Encoding", "gzip")
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)

		result := recorder.Result()
		defer result.Body.Close()

		if result.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want 200", result.StatusCode)
		}
		if result.Header.Get("Content-Encoding") != "gzip" {
			t.Fatalf("Content-Encoding = %q, want gzip", result.Header.Get("Content-Encoding"))
		}

		gzReader, err := gzip.NewReader(result.Body)
		if err != nil {
			t.Fatalf("gzip reader: %v", err)
		}
		defer gzReader.Close()

		var capacity CapacityResponse
		if err := json.NewDecoder(gzReader).Decode(&capacity); err != nil {
			t.Fatalf("decode gzipped capacity: %v", err)
		}
		if capacity.TotalPeople < 500 || capacity.FilteredPeople != capacity.OverAllocatedPeople {
			t.Fatalf("unexpected counts = (%d, %d, %d)", capacity.TotalPeople, capacity.FilteredPeople, capacity.OverAllocatedPeople)
		}
		if len(capacity.People) != 10 {
			t.Fatalf("len(People) = %d, want 10", len(capacity.People))
		}
		for _, person := range capacity.People {
			if !isPersonOverAllocated(person) {
				t.Fatalf("person %d (%s) returned by overAllocatedOnly=true is not over-allocated: %+v", person.ID, person.Name, person)
			}
		}
	})
}
