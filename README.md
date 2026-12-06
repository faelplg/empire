# Empire

Local read-only dashboard for the lab.fael.tech roadmap and project health.
It serves an overview page and a loopback HTTP API built from one snapshot.
It uses the Mac's existing gh authentication.

## Run

Install dependencies with `bun install --frozen-lockfile`, then run
`bun run src/server.ts`. The server listens at http://127.0.0.1:3000.
Open http://127.0.0.1:3000/ for the overview.
GET `/api/snapshot` reads the snapshot, `/api/projections` returns the overview,
`/api/refresh` rereads GitHub, and `/health` checks process health.

## Overview page

GET `/` renders the overview as server-side HTML with no client JavaScript, and
GET `/assets/empire.css` serves its stylesheet. Both are read-only; other
methods return 405. `/` shares the snapshot cache with the API. When a read
fails it shows an error page with status 502 and a Retry link, never partial data.

The page shows, in order: the Waiting-on-Rafael band ("Waiting on Rafael: N of 3
PRs" with the oldest waiting PR), milestones at risk, the Now / Next / Later
columns and the Health panel. Times are Brasilia time.

- Filters: the Repository and Frente selects submit a GET form, so the filter
  lives in the query string, for example `/?repository=faelplg/radiant&frente=fael.tech`.
  Filters apply to the Now / Next / Later rows only, never to the band.
- Refresh: the Refresh link opens `/?refresh=1`, which rereads GitHub.

Delivery-state colors are temporary values in `src/ui/tokens.css` until the
fael.tech delivery-state tokens land on design-systems main (AC10, faelplg/design-systems#103).

## Focused polling

Clients send `?focused=1` while focused and visible, polling every 60 seconds.
The server rereads at most once per 60 seconds for that hint and has no timer.
Stop polling on blur or when hidden; manual `/api/refresh` always rereads.

## Test

Run `bun run check` for offline fixture tests and TypeScript checking.
The tests include a local loopback HTTP listener and do not contact GitHub.

The tests also hold the UI contracts: WCAG contrast of every state color
computed from `src/ui/tokens.css` (`test/contrast.test.ts`), unique state words
and glyphs under grey, protanopia and deuteranopia simulation
(`test/glyphs.test.ts`), and the static CSS rules for targets, focus, motion
and fluid layout (`test/css.test.ts`).

## Audits

These need Google Chrome (set `CHROME_BIN` to use another binary) and are not
part of `bun run check`.

- `bun run audit:dom` starts the server with fixture data and audits a real
  headless browser: the band at 1440 by 900, no horizontal scroll or overlap at
  1440, 1280, 640 (1280 at 200% zoom) and 375 px, 24 by 24 px targets, keyboard
  order and focus rings, no animation, and the time until the band is visible.
- `bun run scripts/screenshots.ts <outDir>` writes live prints (reads GitHub
  through gh) and sample-data prints, including grayscale, protanopia and
  deuteranopia versions.

Live read-only smoke: `bun run scripts/live-smoke.ts` prints HTTP status, elapsed seconds and the waiting-on-Rafael summary, then stops the server.
