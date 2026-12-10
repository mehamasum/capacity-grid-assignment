# Decisions

Yours to write, not your AI's. Short is good — bullets are fine, and half a page is
plenty. We read this first.

## What did the spec not tell you?

There are things this brief doesn't specify. Which ones did you hit, what did you decide,
and why?

- **Weekends and partial weeks:** Assignments store daily spans while capacity is weekly. I aligned weeks to Monday–Sunday, counted weekdays only (Mon–Fri), and snapped mid-week start/end dates out to full weeks instead of pro-rating capacity. Counting weekends turned a normal 8h/day week into 56h instead of 40h.
- **Exact vs. over capacity:** Someone booked at 100% (`40h` out of `40h`) is treated as fine; only strictly exceeding capacity (`allocated > capacity`) highlights as over-allocated.
- **Handling larger rosters:** To keep filtering and paging fast without sending thousands of rows on every keystroke, search, over-allocated filtering, and paging run on the server, responses are gzipped, and ranges cap at 2 years (105 weeks).
- **After editing weekly hours:** Saving updates that person's row immediately from the server response without reloading the whole table. Failed saves keep the old hours intact with an inline error, and stale concurrent edits can be flagged (`409`) so you don't silently overwrite someone else's change.

## What did you notice that looked wrong?

Anything in the output that didn't match what you expected. Whether you fixed it or left
it, we want to know you saw it.

- **Split booking rows in the seed data:** Many bookings appear as 15 nearly identical rows for the same person, project, and dates. Summing them adds up to realistic 4–8h/day totals, so the API sums matching rows instead of deduplicating them.
- **Zero capacity with active bookings:** Eli Nakamura has `0h` weekly capacity yet has `20h` booked in early January. I still flag it as over-allocated and show `0h cap` instead of dividing by zero (`NaN%` or `Infinity%`).
- **Database gaps left as-is:** Because the schema is fixed, all 500 people appear (no team/manager grouping), public holidays like Jan 1 still count as workdays, and changing weekly hours applies to past weeks too (no effective-date history). I also guarded the query so reversed start/end dates can never subtract hours.

## What did the AI get wrong that you caught?

One concrete example. Every real session has one.

- **Dropped gzip headers on live responses:** The gzip middleware set `Content-Encoding: gzip` *after* sending the HTTP status code. Go ignores headers added after the status is written, so real HTTP clients got raw compressed bytes with no header telling them to decompress. Unit tests initially hid the bug because Go's test recorder still reports late headers until you inspect the finalized response.
- **Slow initial SQL and an edit race condition:** Its first query joined every person to every week before filtering (scanning all 126k rows on each load), and slow background fetches could overwrite a newly saved edit until we added sequence tracking.

## What would you do differently with a week?

- Push paging and filtering all the way into SQL (or maintain weekly summary totals) so rosters of 5,000+ people skip unrequested rows, and add virtual scrolling on the frontend.
- Add dated capacity history (so edits don't rewrite past weeks), per-person holidays/PTO, team filters, and an audit log.
- Generate shared Go/TypeScript types from an OpenAPI schema and run automated browser end-to-end tests against Docker Compose.
