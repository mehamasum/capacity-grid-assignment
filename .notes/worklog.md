# Worklog

Running notes on how this got built — decisions, assumptions, dead ends, and anything
left unfinished. Append as you go; a line or two per entry is right.

---

- **Week & weekday model (`GET /api/capacity`)**: Aligned `from`/`to` to Monday–Sunday ISO weeks and counted overlapping Mon–Fri weekdays (`week_start`..`week_start + 4`), excluding Sat/Sun. In `db/seed.sql`, assignments spanning Mon–Sun (e.g., Ana Ferreira at 8h/day total) sum to 40h on a 5-day week rather than 56h.
- **Query design**: Separated `people` lookup from the date-windowed weekly `assignments` aggregation instead of `people CROSS JOIN weeks LEFT JOIN assignments`. `EXPLAIN ANALYZE` showed the `CROSS JOIN` scanned all 126k assignments (`~279ms`), whereas pre-filtering `assignments` by `[startWeek, endWeek + 4]` uses `assignments_start_date_end_date_idx` and omits zero-hour rows from the DB result.
- **Scale & limits**: Capped range at 105 weeks (~2 years) and returned all 500 people ordered by `id`. Server-side pagination/search (`limit`/`offset`/`q`) for rosters of several thousand people is deferred.
- **Compact cell array & SQL safety guard (`GET /api/capacity`)**: Replaced `weeks: [{ allocatedHours }]` with a flat `allocatedHours: number[]` aligned to `weeks` to cut payload overhead ~5–7x at multi-thousand-person scale, and added `a.start_date <= a.end_date` + `GREATEST(0, ...)` in SQL so inverted rows can never subtract hours.
- **`PATCH /api/people/{id}` (`api/people.go`)**: Validated `weeklyHours` via `*float64` (so `0` is accepted while omitted/{} or `null` is rejected), enforced `[0, 168]` bounds and `DisallowUnknownFields`, and returned `{ id, name, weeklyHours }` from `UPDATE ... RETURNING` (`404` on `pgx.ErrNoRows`).
- **Clean-code refactor (`api/`)**: Replaced terse loop/index names (`i`, `p`, `a`, `ws`, `we`, `pi`, `wi`, `tc`) with descriptive identifiers, extracted `writeError`, `parseISODate`, `buildWeekSummaries`, `buildPersonCapacities`, and `assignWeeklyAllocations`, and switched loops to Go 1.22+ `range <int>`.
- **Frontend (`web/`, `@mui/material`)**: Built `CapacityGrid` + `PersonRow` using MUI `Table` (`stickyHeader`, sticky person column), pure-UTC week navigation (`Prev`/`Next week` + `From`/`To` date inputs), `AbortController` to ignore stale range fetches, name search + `Over-allocated only` filter + pagination (25/50/100 rows), and inline `weeklyHours` editing.
- **Post-edit state consistency**: On `PATCH /api/people/{id}` success, local row state is patched from the server's returned `PersonResponse` (recalculating over-allocation immediately across all visible weeks without refetching 500+ rows). On `PATCH` failure, committed hours stay untouched and an inline alert stays visible for retry or cancel.
- **Backend HTTP+DB integration tests (`api/integration_test.go`)**: Extracted `server.routes()` in `api/main.go` and added full `ServeMux`-to-Postgres integration tests covering `/api/health`, `PATCH /api/people/{id}` `404` and persistence into `GET /api/capacity`, plus range-spanning multi-project sums and idle people in `api/capacity_test.go`.
