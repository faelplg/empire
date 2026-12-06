import type { Snapshot, BoardItem } from './snapshot';
const DAY = 86_400_000;
export const RISK_HORIZON_DAYS = 7;
// Date-only deadlines expire at 23:59:59.999 in Sao Paulo (UTC-3, no DST).
// Full timestamps retain the exact instant supplied by GitHub.
export function deadlineTime(value: string): number {
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999-03:00` : value);
}
export function currentWave(snapshot: Snapshot) {
  const open = snapshot.items.filter(i => i.state === 'OPEN');
  return {
    now: open.filter(i => i.status === 'Em andamento' || i.status === 'Em review'),
    next: open.filter(i => i.status === 'Próximo'),
    later: open.filter(i => !['Em andamento','Em review','Próximo'].includes(i.status ?? '')),
  };
}
export function milestonesAtRisk(snapshot: Snapshot, now: Date) {
  const latest = snapshot.statusUpdates.toSorted((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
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
      .toSorted((a,b) => deadlineTime(a.date) - deadlineTime(b.date));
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
    if (latest && ['AT_RISK','OFF_TRACK'].includes(latest.status)) reasons.push(`Project-level update: ${latest.status}; not a milestone-specific assessment`);
    if (!reasons.length) return [];
    if (!latest) reasons.push('no status update read');
    return [{ repository: group.repository, title: group.title, targetDate, deadlineKind, reasons: [...new Set(reasons)],
      projectStatus: latest?.status ?? null, items: group.items }];
  }).toSorted((a,b) => (a.targetDate ? deadlineTime(a.targetDate) : Infinity) - (b.targetDate ? deadlineTime(b.targetDate) : Infinity));
}
export function queue(snapshot: Snapshot) {
  return { prs: snapshot.prs, items: snapshot.items.filter(i => i.state === 'OPEN' && i.status === 'Em review') };
}
export function staleItems(snapshot: Snapshot, now: Date) {
  return snapshot.items.filter(i => i.state === 'OPEN' && ['Próximo','Em andamento'].includes(i.status ?? '') &&
    i.status_changed_at !== null && now.getTime() - Date.parse(i.status_changed_at) > 5 * DAY)
    .map(item => ({ item, days: Math.floor((now.getTime() - Date.parse(item.status_changed_at!)) / DAY) }))
    .toSorted((a,b) => b.days - a.days);
}
export function projectSnapshot(snapshot: Snapshot, now: Date) {
  return { milestonesAtRisk: milestonesAtRisk(snapshot, now), ...currentWave(snapshot), queue: queue(snapshot), staleItems: staleItems(snapshot, now) };
}
