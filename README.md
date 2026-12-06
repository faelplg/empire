# Empire

Local read-only dashboard for the lab.fael.tech roadmap and project health.
Phase 1 provides the snapshot, projections and overview model through a loopback
HTTP API. It uses the Mac's existing gh authentication.

## Run

Install dependencies with `bun install --frozen-lockfile`, then run
`bun run src/server.ts`. The server listens at http://127.0.0.1:3000.
GET `/api/snapshot` reads the snapshot, `/api/projections` returns the overview,
`/api/refresh` rereads GitHub, and `/health` checks process health.

## Focused polling

Clients send `?focused=1` while focused and visible, polling every 60 seconds.
The server rereads at most once per 60 seconds for that hint and has no timer.
Stop polling on blur or when hidden; manual `/api/refresh` always rereads.

## Test

Run `bun run check` for offline fixture tests and TypeScript checking.
The tests include a local loopback HTTP listener and do not contact GitHub.

Live read-only smoke: `bun run scripts/live-smoke.ts` prints HTTP status, elapsed seconds and the waiting-on-Rafael summary, then stops the server.
