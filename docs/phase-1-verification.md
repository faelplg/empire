# Phase 1 verification

Scope: issue #2, U1-U5 and the overview data model. No UI, GitHub writes, push,
PR, or changes under `.github`. Both supplied proposals were copied verbatim
and verified with `cmp` before the first commit and at final inspection.

## Required guard mutations

Each temporary edit neutralized one guard. Each listed test returned exit 1.
Each source file was restored byte-identically with `git checkout -- <path>`.

| Guard | Temporary change | Failing behavior test |
| --- | --- | --- |
| GraphQL mutation refusal | Disable mutation-token check | refuses mutation before invoking runner |
| Loopback refusal | Disable hostname allowlist | loopback address validator rejects wildcard and LAN hosts |
| HTTP write refusal | Disable method allowlist | every write method returns 405 without reading data |
| Repository default branch | Replace selected branch with main | uses master default branch, paginates PRs and threads, isolates Actions failure |
| Cap count | Count drafts against the cap | cap below, equal, above and drafts listed separately; oldest excludes drafts |
| Complete snapshot | Return input before validation | rejects incomplete snapshot and nested records |

The hostname mutation used only the pure validator test, so it never opened a
non-loopback listener. Other mutation tests used only injected fixture readers.

## Decisions

- A complete snapshot requires every property, including explicitly nullable
  fields. Empty successful collections are valid. Failed Project or PR reads
  fail refresh; a failed CI read becomes `unavailable` per repository.
- Date-based risk means overdue or due within seven days. Items are grouped by
  repository and milestone, with the earliest Target or dueOn displayed.
  Project-level risk remains labelled as project-level evidence.
- Empty Status is Later only for open content. Draft notes and redacted Project
  content have no repository and are omitted from repository-backed views.
- Oldest waiting PR excludes drafts, following the same exported cap policy.
- Focus polling is a client hint and a 60-second cache threshold, with no server
  background timer. Explicit refresh always rereads and concurrent reads coalesce.
- The projection endpoint returns the overview model, including all projections.
  Missing Demerzel data requires no placeholder or collector. Health currently
  contains CI only; unavailable data carries `source not confirmed`.
- Proposal text is preserved verbatim as requested, including original language
  and punctuation. Authored application text and documentation are English;
  source Status names and recorded source text retain GitHub values.

## Execution notes

Git worktree metadata required sandbox escalation to commit and restore the
owned source paths. The main checkout's working files were not changed. The
sandbox also blocked the real loopback HTTP test; it passed with local listening
permitted. Dependency downloads used a cache inside this worktree. Tests do not
call GitHub; live source smoke reads were separate from the tests.

## Final results

- Required done-check: exit 0. All three required test files exist; `bun test`
  reports 26 passed, 0 failed, 219 assertions across 6 test files; typecheck passes.
- `bun install --frozen-lockfile && bun run check`: exit 0. Bun 1.4.5 reports
  no dependency changes. `BUN_INSTALL_CACHE_DIR` points inside node_modules so
  the install does not use the global cache. CI's Bun 1.4.2 was not run locally.
- Live Project smoke: 116 repository-backed items, 10 derived repositories,
  4 Project status updates. Production readers also recorded a complete live
  snapshot: 6 sampled board items (one per Status), 1 open PR, 10 CI records,
  4 updates. Tests read that file offline. Failure and boundary fixtures remain
  deliberately illustrative and are documented separately from the live record.
- All six required guard mutations caused their targeted test to exit 1;
  every temporary source edit was restored before the final commands.
- `git diff --check` and both proposal `cmp` checks pass. No diff under `.github`.
- No blocked implementation work. UI U6 and independent critique U8 remain
  outside this phase. No push, PR or remote management action was performed.

## File inventory

- Tooling: package.json, bun.lock, tsconfig.json, .gitignore.
- U1: src/snapshot.ts, docs/snapshot-schema.md, fixtures/snapshot.json,
  fixtures/recorded-snapshot.json, test/snapshot.test.ts.
- U2: src/github/client.ts, src/github/project-reader.ts, fixtures/project.json,
  test/project-reader.test.ts.
- U3: src/github/pr-reader.ts, fixtures/pr-reader.json, test/pr-reader.test.ts.
- U4: src/projections.ts, fixtures/projections.json, test/projections.test.ts.
- U5 and overview: src/server.ts, src/overview.ts, docs/local-server.md,
  test/server.test.ts, test/overview.test.ts.
- Proposals and evidence: docs/architecture-proposal.md,
  docs/proposal-empire-ux.md, docs/phase-1-verification.md.
