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
fails it shows an error page with status 502 and a Retry link, never partial data,
and drops the cached snapshot, so the next request reads GitHub again.

The page shows, in order: the Waiting-on-Rafael band ("Waiting on Rafael: N of 3
PRs" with the oldest waiting PR), milestones at risk, Stuck work, the Now / Next /
Later columns and the Health panel. Times are Brasilia time.

- Stuck work: open items in the current wave (Próximo, Em andamento, Em review)
  whose Status has not changed for 7 days or more, by the Status field's own
  `updatedAt`. Items with no Status change time, Backlog, empty Status and
  closed items never count. The module shows a status (glyph and word), a
  headline ("N items stuck" or "Nothing stuck"), at most 3 items oldest first
  with days waiting in text, one link to the board (with the full count when
  items were cut) and the read time. It shows no holder: the board has no
  confirmed field for one. When the read fails, the error page shows the module
  as No data, with no number. The same 7-day rule marks rows Stuck in the Now /
  Next / Later columns.

- Filters: the Repository and Frente selects submit a GET form, so the filter
  lives in the query string, for example `/?repository=faelplg/radiant&frente=fael.tech`.
  Filters apply to the Now / Next / Later rows only, never to the band.
- Refresh: the Refresh link opens `/?refresh=1`, which rereads GitHub.

## Health panel and Demerzel

The Health panel shows CI on each default branch, the Demerzel tasks, and the
bot routines. Data without a verified source, such as the bot routines or a CI
read that failed, carries the text badge "source not confirmed".

Demerzel tasks are read only. For each board repository whose checkout is at
`~/workspaces/github/<owner>/<name>` (set `EMPIRE_CHECKOUTS_ROOT` to change the
root), main checkout or linked worktree, and has a Demerzel registry
(`$XDG_STATE_HOME/demerzel`, else `~/.local/state/demerzel`, keyed by the main
checkout the way Demerzel keys it), Empire runs
`demerzel status --all --json` in that checkout (set `EMPIRE_DEMERZEL_BIN` to
use another binary). At most four commands run at once. Each command has a
3 second timeout and Empire reads at most 1 MB of its output; a command past
either limit is killed with its process group. The page waits at most 4 seconds
for the whole Demerzel read: the read has a 3.5 second budget of its own, and
if it is still running then, Empire aborts it, which stops its commands, and
waits the last 0.5 seconds for that cleanup. No new Demerzel read starts while
an earlier one is still running. This runs with each snapshot
read, so Refresh rereads it too. The panel lists the open tasks, those needing
attention first, each with its harness state as a word and a glyph (Working,
Blocked, Idle, Unknown, Lost, Launching, Interrupted, Launch failed) and
"needs attention" in text when Demerzel's attention rule applies. Closed tasks
are only counted.

Empire never runs any other Demerzel command, never dispatches, opens a pane or
talks to herdr, and the block has no controls. When there is no registry, the
command is missing or refused, it times out, its output is too large or cannot be read, the
block says so in text and the rest of the overview loads as usual.

Delivery-state colors are temporary values in `src/ui/tokens.css` until the
fael.tech delivery-state tokens land on design-systems main (AC10, faelplg/design-systems#103).

## Freshness

Freshness is on demand: use Refresh (`/?refresh=1`) or GET `/api/refresh`
to reread GitHub. Other reads use the shared snapshot cache. There is no
client polling or background refresh timer.

## Test

Run `bun run check` for offline fixture tests and TypeScript checking.
The tests include a local loopback HTTP listener and do not contact GitHub.

The tests also hold the UI contracts: WCAG contrast of every state color
computed from `src/ui/tokens.css` (`test/contrast.test.ts`), unique state words
and glyphs under grey, protanopia and deuteranopia simulation
(`test/glyphs.test.ts`), and the static CSS rules for targets, focus, motion
and fluid layout (`test/css.test.ts`).
`test/demerzel-panel.test.ts` covers the Demerzel panel with fixtures in
`fixtures/demerzel-*.json` and throwaway scripts, never a live Demerzel or herdr:
the fixture read, every absence path, and that Empire only ever runs the status read.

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
