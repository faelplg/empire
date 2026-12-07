import type { Snapshot } from './snapshot';
import { projectSnapshot } from './projections';
import { waitingOnRafael } from './github/pr-reader';
import type { DemerzelPanel } from './demerzel';
export function formatReadAt(date: Date): string {
  return `read at ${new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)}`;
}
// demerzel is null when no Demerzel read was asked for; the panel then has no Demerzel block.
export function buildOverview(snapshot: Snapshot, now: Date, demerzel: DemerzelPanel | null = null) {
  const readAt = formatReadAt(new Date(snapshot.readAt));
  return {
    waitingOnRafael: waitingOnRafael(snapshot.prs),
    ...projectSnapshot(snapshot, now),
    readAt,
    source: 'https://github.com/users/faelplg/projects/1',
    health: snapshot.ci.map(ci => ({ ...ci, readAt,
      source: ci.url,
      ...(ci.status === 'unavailable' || !ci.url ? { sourceNote: 'source not confirmed' as const } : {}),
    })),
    demerzel,
  };
}
