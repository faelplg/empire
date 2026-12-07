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

The page answers two questions, "What needs you now?" and "Is anything broken?",
and links everything else to the board (issue #10 "Scope v0.1"; `docs/redesign/proposal.md`
is the original proposal, kept for history: v0.1 ships on the current surface with a
5/3/1-column grid and no example modules, and the identity work is issue #12).
Times are Brasilia time and dates are human dates ("due Dec 11").

- Header: the Empire wordmark, the last successful read, Refresh and Open board,
  after a skip link.
- Answer strip: each question answered by a sentence, a status and one supporting
  line, linking to the module that answers it.
- Module grid: five columns from 1240 px, three from 640 px, one below. Modules
  are ordered by status (Needs you, Blocked, At risk, No data, Ok), ties in the
  order below. Every module follows the contract in `src/modules.ts`: a title,
  exactly one status (glyph and word), a headline, at most 3 items worst first
  (each a link and one meta line), exactly one open-in-source link with the full
  count when items were cut, and the read time. A failed read is No data and the
  headline says so, never a stale number.
  - Waiting on Rafael: "N of 3 PRs", drafts included, oldest first. When any
    repository's PRs could not be read it shows "PR read failed" and no count.
  - Demerzel status: tasks that need attention (see below).
  - Delivery risk: milestones due within 7 days or overdue, and the project's
    AT_RISK or OFF_TRACK update as one line.
  - Stuck work: open items in the current wave (Próximo, Em andamento, Em review)
    whose Status has not changed for 7 days or more, by the Status field's own
    `updatedAt`. Items with no Status change time, Backlog, empty Status and
    closed items never count. Days waiting are in text. No holder is shown: the
    board has no confirmed field for one.
  - CI health: problem repositories first; all green collapses to "All N passing".
- Footer: everything else lives on the board, with a link to it.
- Refresh: the Refresh link opens `/?refresh=1`, which rereads GitHub.

The status chip, module card and answer strip are temporary in Empire and move to
the design system in v0.2 (`docs/adr/0001-temporary-overview-components.md`).

## Demerzel status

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
read, so Refresh rereads it too. The module's headline is "N of M tasks need
attention" or "All M tasks ok" when every project was read, "Status read partly
failed" when some were not (still Needs you if a task that was read needs
attention), and "Status read failed" when none were. Its items are the tasks
that need attention by Demerzel's attention rule, each with its harness state in
Demerzel's words, then the projects that could not be read and why. Closed tasks
are only counted. The card is omitted when there is no Demerzel registry.

Empire never runs any other Demerzel command, never dispatches, opens a pane or
talks to herdr, and the module has no controls; its only link opens the Demerzel
repository on GitHub until the Demerzel cockpit exists. When the command is
missing or refused, it times out, or its output is too large or cannot be read,
the module says so in text and the rest of the overview loads as usual.

Status colors reuse the temporary delivery-state values in `src/ui/tokens.css`
until the Longward tool-variant tokens land (issue #12).

## Freshness

Freshness is on demand: use Refresh (`/?refresh=1`) or GET `/api/refresh`
to reread GitHub. Other reads use the shared snapshot cache. There is no
client polling or background refresh timer.

## Test

Run `bun run check` for offline fixture tests and TypeScript checking.
The tests include a local loopback HTTP listener and do not contact GitHub.

The tests also hold the UI contracts: WCAG contrast of every status color
computed from `src/ui/tokens.css` (`test/contrast.test.ts`), unique status words
and glyphs under grey, protanopia and deuteranopia simulation
(`test/glyphs.test.ts`), the static CSS rules for targets, focus, motion,
the module grid and fluid layout (`test/css.test.ts`), and the module contract,
answer strip, priority order and cuts on fixtures, a stress case and failed reads
(`test/modules.test.ts`).
`test/demerzel-panel.test.ts` covers the Demerzel module with fixtures in
`fixtures/demerzel-*.json` and throwaway scripts, never a live Demerzel or herdr:
the fixture read, every absence path, and that Empire only ever runs the status read.

## Audits

These need Google Chrome (set `CHROME_BIN` to use another binary) and are not
part of `bun run check`.

- `bun run audit:dom` starts the server with the recorded snapshot, sample data
  and a stress case (6 milestones, 10 repos, 9 stuck items, 3 PRs) and audits a
  real headless browser: at 1280 by 800 both answers and every module status and
  headline in the first viewport, `scrollHeight` at most 1600 px, DOM order =
  visual order = priority, both answers above the grid at 375 px, the grid's
  column count, no horizontal scroll or overlap from 1440 down to 320 px, 24 by
  24 px targets, keyboard order, the skip link and focus rings, and no animation.
- `bun run scripts/screenshots.ts <outDir>` writes live prints (reads GitHub
  through gh) and sample-data prints, including grayscale, protanopia and
  deuteranopia versions.

Live read-only smoke: `bun run scripts/live-smoke.ts` prints HTTP status, elapsed seconds and the waiting-on-Rafael summary, then stops the server.
