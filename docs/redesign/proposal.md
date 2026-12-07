# Empire redesign: proposal (Cdo, 2026-12-07)

> **Note:** this is the original proposal, kept for history. It describes a superseded mockup (dark answer strip, paper sections, 4/2 columns, example modules). v0.1 ships per issue #10 "Scope v0.1": everything on the current surface with the current tokens, a 5/3/1-column module grid at 1240/640 px, five live modules and no example modules. The Longward identity work (tokens, fonts, state colors, design-system components) is issue #12.

Status: proposal and disposable mockup only. No repo touched, no issue, no PR. Evidence labels: **measured** = a script ran today; **inferred** = reasoned; **guess** = judgement.
Trigger: Rafael, 2026-12-07: "muito poluído", most of it is more comfortable on the board, Empire must grow with other monitoring/observability/management modules, visual identity is very bad, apply the Longward design system.
My own miss: I approved PR #8 on accessibility and never asked whether the page served the job.

## 1. Job of the page, and the success criterion (written before the mockup)

**Job:** answer two questions in one glance, "what needs Rafael now?" and "is anything broken?"; everything else is a link to the source (the GitHub board) and not a copy of it. (hypothesis, to confirm with Rafael)

**Success criterion (fixed before building):**
1. At 1280×800 the first viewport shows both answers as words (not just numbers), plus every live module's status and headline, with no scroll.
2. Page height at 1280 ≤ 2 viewports (1600 px) with fixture data, **and** with a stress case shaped like the real board (6 milestones, 10 repos, 9 stuck items). Height must be bounded by the module cap, not by the amount of data.
3. Each module shows at most 3 items and exactly one "open in source" link.
4. No state is carried by color alone; lean review (`review-page.mjs`) passes contrast, focus, target size, no horizontal scroll at 375 and 1280.

## 2. Content audit of the current page

Current page (real data, 1280): **10 276 px tall** (measured from `overview-1280.png`); the fixture sample is 1 335 px, so fixtures hide the problem.

| Section / element | Verdict | Reason |
|---|---|---|
| "Project status: At risk" band | **Move into module** "Delivery risk" (one line in the module sub) | Same signal as milestones at risk; two bands for one risk is redundancy (Nielsen 8, minimalist design). Rafael's 06/12 decision, one strip, is kept as one status line. |
| "Waiting on Rafael: 1 of 3 PRs" band | **Move into module** "Waiting on Rafael", and the top answer | This is the page's main job (Nielsen 1, visibility of system status). Keep "N of 3", oldest item, threads, checks. |
| Page title "Empire overview" + board link + read time + Refresh | **Keep, shrunk into the header** | Read time stays (system status); Refresh and "Open board" become header actions. |
| Milestones at risk: 6 cards, each repeating Target and dueOn, long issue lists | **Cut to one module**; list of milestones capped at 3, each with one date; the rest is "Open all N milestones" | Same date printed twice per card (Nielsen 8); issue lists per milestone are what the board's milestone view does better. |
| "Target … due within 7 days" and raw "dueOn 2026-12-11T00:00:00Z" strings | **Cut** (one human date, "due Dec 11") | Raw ISO strings are not human language (Nielsen 2, match with the real world). |
| Issue link clouds inside cards (aikm#54 aikm#53 …) | **Cut** (link to the board) | Board does it better: filtering, grouping, assignees. |
| Current wave filters (repository, frente, apply button) | **Cut** | Board does filtering better; a form on a glance page adds controls without a decision (Nielsen 7 flexibility is served by the board). |
| Now / Next / Later columns with all issue rows | **Cut** (footer link "Now / Next / Later" to the board). Only the exception survives: "Stuck work" module (no status change 7+ days) | The long lists are why the page is 10k px. Delivery state per issue is the board's job. |
| Per-row "read at 11:10" repeated on every row | **Cut**; one "read HH:MM" per module | Repetition (Nielsen 8). Honesty about freshness is kept at module level. |
| Health panel: CI per repo (10 rows) | **Move into module** "CI health": headline + the first 3 problem repos; all-green collapses to "All N passing" | Show the exception, link the rest. Red/unreadable repos sort first. |
| Health: "Bots: Bot routines [source not confirmed]" | **Cut from live page; keep as an example module** "Bot routines" in empty state | A permanent "not confirmed" row is noise; as a planned module it explains what will come. |
| Health: state legend (7 states) | **Cut**; the module status chip is icon + word, self-explaining; legend moves to the DS docs | Recognition rather than recall (Nielsen 6) is already met by the word beside the glyph. |
| Neutral dashed queue marker (Next, Backlog, No status) | **Cut with the columns**; the dashed ring is reused for "No data" | One fewer concept. |

## 3. Module contract

A module is the unit that makes Empire expandable. A new monitor is one data object plus one render of this shape; the page owns grid, order and tone.

| Field | Rule |
|---|---|
| `title` | 1 to 3 words, a noun ("CI health"). |
| `status` | Exactly one of: `attention` (needs you, ◆), `blocked` (something is stopped or broken, ■), `risk` (at risk, ▲), `nodata` (source unreadable, dashed ○), `ok` (✓). Always glyph + word; color is reinforcement. Module status = the worst of its items. |
| `headline` | One number or one sentence a person can read in 2 s ("1 of 3 PRs", "2 items stuck", "All 10 passing"). |
| `items` | **At most 3**, worst first. Each is a link + one line of meta. Zero items is allowed. |
| `open` | Exactly one "open in source" link, labelled with the count when items were cut ("Open all 9 on the board"). A new module without a source URL is not accepted: it would be a dead end. |
| `read` | Time of last successful read. If the read failed: status `nodata` and the headline says so; never show a stale number as current. |

Priority order (page rule, not per module): `attention` > `blocked` > `risk` > `nodata` > `ok`, ties by registration order. Reason: the only thing Rafael can act on directly goes first; *guess*: I would rank "needs you" above "blocked" even though blocked is more severe, because the page's job is what needs him.

Collapsed vocabulary: the 7 delivery states stay on the board. The page uses 5 module statuses; the held light "waiting on you" ≈ `attention`, "stuck" ≈ `blocked`, so the avatar grammar and this vocabulary line up when the held light is built.

**How current pieces become modules (live in the mockup, fixture data):**
| Module | Source | Status in fixtures | Headline |
|---|---|---|---|
| Waiting on Rafael | open non-draft PRs | attention | "1 of 3 PRs" |
| Stuck work | board items with no status change 7+ days (`staleItems`) | blocked | "2 items stuck" |
| Delivery risk | project AT_RISK update + milestones due within 7 days | risk | "1 milestone due by Dec 11" |
| CI health | default-branch CI per repo | nodata (empire unreadable) | "1 of 2 repos readable" |

**Two future modules (examples only, labelled "Example · not built" in the mockup, empty state):**
- **AI spend** (source: quota-pill): would show weekly quota used and whether it lasts until reset.
- **Bot routines** (source not confirmed today): would show routines that failed or went silent.

## 4. Layout

- Header (72 px): mark + "Empire", read time, Refresh, "Open board".
- **Answer strip** (dark): the two questions as small labels, the answers as Petrona 44 px sentences with status chip and one supporting line. Each answer links to its module.
- **Module grid** (paper section): 4 columns at ≥1100, 2 columns 640 to 1099, 1 column below. Cards are open Swiss-poster blocks: 3 px ink rule, title + status chip, headline, ≤3 items, open link. DOM order = visual order = tab order = priority.
- **Examples** (dark): dashed cards, labelled as examples, below the fold on purpose. Then a one-line "Everything else lives on the board" link row.
- 375: everything stacks in the same order; the answer strip comes first, so the two answers are visible in the first screen.
- Theme: dark with paper sections, no toggle (Longward direction decided today).

## 5. Longward DS: what the mockup applies and fixes

Uses `longward.css` unchanged, plus `empire.css` with the measured fixes from `/workspace/longward-ds-review/review.md`: ember `#a82d1c` for kickers on paper (5.49:1), ink focus ring on paper (13.92:1), dark control borders at alpha .40 (3.24:1), fonts vendored as Latin woff2 subsets (no Google CDN). New and Empire-specific: 5 module state colors per surface (all text in ink or paper, only glyphs are colored: paper set teal `#17585a`, ember `#a82d1c`, amber-brown `#7a4a00`, crimson `#7d0f22`), module blocks, answer strip. The Longward wordmark is replaced by "EMPIRE" next to the shared ring mark.

## 6. Measured results (mockup, fixture data)

- Page height at 1280: **1 380 px** (1.73 viewports of 800) vs 10 276 px today (real data) and 1 335 px for today's fixture sample. Stress case (6 milestones, 10 repos, 9 stuck, 3 PRs): **1 497 px**.
- First 800 px at 1280: both answers, all four module headers, headlines, items and open links (live modules end at y=759). In the stress case the module cards end at y=876: open links of the tallest cards fall just below the fold, answers and statuses stay in view.
- Lean review (`review-page.mjs`, `--cvd`): text contrast PASS (74 nodes at 1280), control contrast PASS, focus PASS (19 tab stops, ring ≥3:1), target size PASS, no horizontal scroll PASS; **SEO/OG FAIL, not applicable** (local tool, `noindex`). One first-run FAIL fixed: the skip link focus ring was 1.13:1 on the dark page, now gold.
- Not verified: real data (only fixtures), screen-reader pass, actual brand fit judged by Rafael.

## 7. Decisions for Rafael

1. **Longward DS as-is, or a Longward-derived "tool" variant?** Longward is a product brand (marketing, editorial). Recommendation: **a tool variant sharing the foundations** (tokens, fonts, mark, paper/dark, focus rules) but with its own wordmark, state colors and module components, versioned in the DS as `longward` → `empire` theme. Reason: Empire will get Waiting/Stuck/CI semantics Longward does not need, and the day Longward goes public the tool should not drag its brand along.
2. **Job statement** ("what needs me now, is anything broken"): confirm or correct.
3. **Priority order**: "needs you" above "blocked". Recommendation: yes.
4. **Stuck threshold** 7 days: keep or change.
5. **Board deep links**: each "open in source" should land on a board view (saved filter per module). The mockup uses repo-level GitHub URLs as stand-ins; the real views do not exist yet (needs the Prod/board owner).
