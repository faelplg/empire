import type { Snapshot, BoardItem } from './snapshot';
const DAY = 86_400_000;
export const RISK_HORIZON_DAYS = 7;
// Date-only and GitHub UTC-midnight deadlines expire at Sao Paulo end-of-day (UTC-3).
// Other timestamps retain their exact instant.
// UTC-midnight recognition is limited to GitHub's T00:00:00Z / .000Z / +00:00 format.
export function deadlineTime(value: string): number {
  const calendarDate = /^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.0+)?(?:Z|\+00:00))?$/.exec(value)?.[1];
  return Date.parse(calendarDate ? `${calendarDate}T23:59:59.999-03:00` : value);
}
export function currentWave(snapshot: Snapshot) {
  const open = snapshot.items.filter(i => i.state === 'OPEN');
  return {
    now: open.filter(i => i.status === 'Em andamento' || i.status === 'Em review'),
    next: open.filter(i => i.status === 'Próximo'),
    later: open.filter(i => !['Em andamento','Em review','Próximo'].includes(i.status ?? '')),
  };
}
function latestProjectStatus(snapshot: Snapshot) {
  return snapshot.statusUpdates.toSorted((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null;
}
export function milestonesAtRisk(snapshot: Snapshot, now: Date) {
  const latest = latestProjectStatus(snapshot);
  const groups = new Map<string, { repository: string; title: string; items: BoardItem[] }>();
  for (const item of snapshot.items.filter(i => i.state === 'OPEN')) {
    if (!item.milestone && !item.target) continue;
    const title = item.milestone?.title ?? item.title;
    const key = `${item.repository}:${item.milestone ? 'milestone:'+title : 'item:'+item.id}`;
    const group = groups.get(key) ?? { repository: item.repository, title, items: [] };
    group.items.push(item); groups.set(key, group);
  }
  return [...groups.values()].flatMap(group => {
    // Keep where the earliest date came from, so the UI can label it. On a tie, Target wins.
    const dates = group.items.flatMap(i => [
      { date: i.target, kind: 'target' as const }, { date: i.milestone?.dueOn ?? null, kind: 'dueOn' as const },
    ]).filter((d): d is { date: string; kind: 'target' | 'dueOn' } => d.date !== null)
      .toSorted((a,b) => deadlineTime(a.date) - deadlineTime(b.date) || Number(a.kind === 'dueOn') - Number(b.kind === 'dueOn'));
    const targetDate = dates[0]?.date ?? null;
    const deadlineKind = dates[0]?.kind ?? null;
    const reasons: string[] = [];
    for (const item of group.items) {
      for (const [label, date] of [['Target',item.target],['milestone dueOn',item.milestone?.dueOn]] as const) {
        if (date && deadlineTime(date) <= now.getTime() + RISK_HORIZON_DAYS * DAY) {
          reasons.push(`${label} ${date}: ${deadlineTime(date) < now.getTime() ? 'overdue' : 'due within 7 days'}`);
        }
      }
    }
    if (!reasons.length) return [];
    if (!latest) reasons.push('no project status update read');
    return [{ repository: group.repository, title: group.title, targetDate, deadlineKind, reasons: [...new Set(reasons)],
      items: group.items }];
  }).toSorted((a,b) => (a.targetDate ? deadlineTime(a.targetDate) : Infinity) - (b.targetDate ? deadlineTime(b.targetDate) : Infinity));
}
export function queue(snapshot: Snapshot) {
  return { prs: snapshot.prs, items: snapshot.items.filter(i => i.state === 'OPEN' && i.status === 'Em review') };
}
// Stuck work (issue #3, 2026-12-07): an open item in the current wave (Próximo,
// Em andamento or Em review) whose Status has not changed for STUCK_DAYS days or
// more. The age comes only from status_changed_at (the Status field's updatedAt);
// an item without it is never stuck, since its age is unknown. Oldest first.
export const STUCK_DAYS = 7;
const WAVE_STATUSES = ['Próximo', 'Em andamento', 'Em review'];
export function staleItems(snapshot: Snapshot, now: Date) {
  return snapshot.items.flatMap(item => {
    if (item.state !== 'OPEN' || !WAVE_STATUSES.includes(item.status ?? '') || item.status_changed_at === null) return [];
    const changed = Date.parse(item.status_changed_at);
    const days = Math.floor((now.getTime() - changed) / DAY);
    return Number.isFinite(changed) && days >= STUCK_DAYS ? [{ item, days, changed }] : [];
  }).toSorted((a, b) => a.changed - b.changed).map(({ item, days }) => ({ item, days }));
}
export type StaleItem = ReturnType<typeof staleItems>[number];
// The Stuck work module's data. nodata when the projection could not be computed,
// so the module never shows a number it did not just read.
export type StuckWork = { status: 'read'; items: StaleItem[] } | { status: 'nodata' };
export function stuckWork(snapshot: Snapshot, now: Date): StuckWork {
  try { return { status: 'read', items: staleItems(snapshot, now) }; } catch { return { status: 'nodata' }; }
}
export function projectSnapshot(snapshot: Snapshot, now: Date) {
  return { latestProjectStatus: latestProjectStatus(snapshot), milestonesAtRisk: milestonesAtRisk(snapshot, now), ...currentWave(snapshot), queue: queue(snapshot), staleItems: staleItems(snapshot, now) };
}
