# Snapshot schema

`parseSnapshot(unknown)` validates every required property, including nested records.
A missing property is an error. Explicit null means the source has no value.
Empty collections are valid successful reads. A failed Project or PR read fails the
refresh; it never becomes an empty successful snapshot. CI failure is per repository.

- `readAt`: ISO timestamp of the completed read.
- `items`: board content with id, title, repository (owner/name), number, URL,
  state (OPEN, CLOSED or MERGED), Status name, `status_changed_at` from the Status
  field value, frente, target date, nativeType, milestone (title and nullable
  dueOn), and linkedPRs (URLs). Nullable board fields retain null.
- `statusUpdates`: project-level status (ON_TRACK, AT_RISK or OFF_TRACK), body,
  createdAt, nullable startDate and targetDate. Empty means no update was read.
- `prs`: open PRs with repository, number, title, URL, createdAt, isDraft,
  openThreads, resolvedThreads and nullable checkState.
- `ci`: repository, nullable defaultBranch, nullable conclusion, status and
  nullable URL. Failure or no runs uses literal status `unavailable`.
- `prsUnread` (optional): repositories whose PR list or review threads could not
  be read, set by the live reader. Absent in older snapshots and fixtures, which
  means none. An `unavailable` CI row alone does not mean the PRs were not read.

`recorded-snapshot.json` is a compact live read through the production readers.
It retains one board item per observed Status and all PRs, CI and status updates.
The other fixtures are offline regression cases shaped from the supplied source
map, including illustrative identifiers and deliberate API failures.
Portuguese Status names are verbatim GitHub source values.
