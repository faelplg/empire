# Local data server

Run `bun src/server.ts` on the Mac with existing gh authentication. The default
address is http://127.0.0.1:3000. Only 127.0.0.1, ::1 and localhost are accepted
by `startServer`. The app never reads or stores authentication credentials.

GET and HEAD routes:

- `/health`: process health, without calling GitHub.
- `/api/snapshot`: last complete normalized snapshot, lazily read on first request.
- `/api/projections`: overview model including risk, wave, queue, stale and CI health.
- `/api/refresh`: reread sources and replace only the in-memory snapshot.

All other HTTP methods return 405. Read failures return 502 with a generic error;
no partial snapshot replaces the cache. Simultaneous reads share one refresh.
CI failure affects only that repository. Project or PR failure fails the refresh.

The later UI should request `/api/projections?focused=1` on focus and every
60 seconds while `document.hasFocus()` is true and `document.hidden` is false.
Stop its interval on blur or visibility change. The hint authorizes a refresh
only after 60 seconds since the previous successful refresh. Requests without
the hint use the cache. The server has no background timer. A manual refresh
always rereads, including while unfocused. This is a cooperative client hint,
not a browser focus detector on the server.

All display timestamps use `formatReadAt` and America/Sao_Paulo. Raw snapshot
dates retain source values. Each record retains its GitHub URL; the overview
includes its Project source and CI run sources. CI without a readable run has
`sourceNote: "source not confirmed"`. No Demerzel collector or block is added.

Risk groups open items by repository and milestone, or by item when only Target
exists. Target and dueOn become date risks when overdue or due within seven days.
The earliest date is displayed. The latest Project update adds a clearly labelled
project-level reason for AT_RISK or OFF_TRACK. It is not a milestone assessment.
Without an update the status remains null and date risks say `no status update read`.
Draft PRs are listed but excluded from the cap and oldest waiting PR. Change
`DRAFTS_COUNT_TOWARD_CAP` in one place to change that product rule.
