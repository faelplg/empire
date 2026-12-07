export interface BoardItem {
  id: string; title: string; repository: string; number: number; url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED'; status: string | null; status_changed_at: string | null;
  frente: string | null; target: string | null; nativeType: string | null;
  milestone: { title: string; dueOn: string | null } | null; linkedPRs: string[];
}
export interface ProjectStatusUpdate {
  status: 'AT_RISK' | 'OFF_TRACK' | 'ON_TRACK'; body: string; createdAt: string;
  startDate: string | null; targetDate: string | null;
}
export interface PullRequest {
  repository: string; number: number; title: string; url: string; createdAt: string;
  isDraft: boolean; openThreads: number; resolvedThreads: number; checkState: string | null;
}
export interface RepositoryCI {
  repository: string; defaultBranch: string | null; conclusion: string | null;
  status: string; url: string | null;
}
export interface Snapshot {
  readAt: string; items: BoardItem[]; statusUpdates: ProjectStatusUpdate[];
  prs: PullRequest[]; ci: RepositoryCI[];
  // Repositories whose PR list or review threads could not be read, set by the live
  // reader. Optional, so older snapshots and recorded fixtures still parse.
  prsUnread?: string[];
}
type Obj = Record<string, unknown>;
function object(value: unknown): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected object');
  return value as Obj;
}
function string(value: unknown): asserts value is string {
  if (typeof value !== 'string') throw new Error('Expected string');
}
function nullable(value: unknown) { if (value !== null) string(value); }
function date(value: unknown, optional = false) {
  if (optional && value === null) return;
  string(value); if (!Number.isFinite(Date.parse(value))) throw new Error('Invalid date');
}
function list(value: unknown): unknown[] { if (!Array.isArray(value)) throw new Error('Expected array'); return value; }
function integer(value: unknown) { if (!Number.isInteger(value) || Number(value) < 0) throw new Error('Expected nonnegative integer'); }
export function parseSnapshot(value: unknown): Snapshot {
  const s = object(value); date(s.readAt);
  for (const raw of list(s.items)) {
    const i = object(raw);
    // An item with no Status change time may omit the field; it means the same as null.
    if (!('status_changed_at' in i)) i.status_changed_at = null;
    for (const k of ['id', 'title', 'repository', 'url']) string(i[k]);
    integer(i.number);
    if (!['OPEN','CLOSED','MERGED'].includes(String(i.state))) throw new Error('Invalid content state');
    for (const k of ['status','frente','nativeType']) nullable(i[k]);
    date(i.status_changed_at, true); date(i.target, true);
    if (i.milestone !== null) { const m = object(i.milestone); string(m.title); date(m.dueOn, true); }
    list(i.linkedPRs).forEach(string);
  }
  for (const raw of list(s.statusUpdates)) {
    const u = object(raw);
    if (!['AT_RISK','OFF_TRACK','ON_TRACK'].includes(String(u.status))) throw new Error('Invalid project status');
    string(u.body); date(u.createdAt); date(u.startDate, true); date(u.targetDate, true);
  }
  for (const raw of list(s.prs)) {
    const p = object(raw);
    for (const k of ['repository','title','url']) string(p[k]);
    date(p.createdAt); integer(p.number); integer(p.openThreads); integer(p.resolvedThreads);
    if (typeof p.isDraft !== 'boolean') throw new Error('Expected draft flag'); nullable(p.checkState);
  }
  if ('prsUnread' in s) list(s.prsUnread).forEach(string);
  for (const raw of list(s.ci)) {
    const c = object(raw); string(c.repository); string(c.status);
    nullable(c.defaultBranch); nullable(c.conclusion); nullable(c.url);
    if (c.status !== 'unavailable' && (c.defaultBranch === null || c.url === null)) throw new Error('Incomplete CI');
  }
  return value as Snapshot;
}
