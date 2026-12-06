import { test, expect } from 'bun:test';
import { currentWave, milestonesAtRisk, queue, staleItems } from '../src/projections';
import { parseSnapshot } from '../src/snapshot';
import raw from '../fixtures/snapshot.json';
import expected from '../fixtures/projections.json';
const snapshot = parseSnapshot(raw); const now = new Date(expected.now);
test('current wave: empty status belongs only to Later when open', () => {
  const wave = currentWave(snapshot);
  for (const name of ['now','next','later'] as const) expect(wave[name].map(i => i.id)).toEqual(expected.wave[name]);
  const closed = structuredClone(snapshot); closed.items[4]!.state = 'CLOSED';
  expect(currentWave(closed).later.map(i => i.id)).toEqual(['3']);
});
test('risk groups milestone with dates and latest project-level status', () => {
  const risk = milestonesAtRisk(snapshot, now);
  expect(risk).toHaveLength(1); expect(risk[0]).toMatchObject(expected.risk);
  expect(risk[0]?.reasons.some(r => r.includes('Target'))).toBe(true);
  expect(risk[0]?.reasons.some(r => r.includes('dueOn'))).toBe(true);
  expect(risk[0]?.reasons.some(r => r.includes('Project-level'))).toBe(true);
});
test('risk never invents unread status; latest OFF_TRACK and ON_TRACK respected', () => {
  const s = structuredClone(snapshot); s.statusUpdates = [];
  expect(milestonesAtRisk(s,now)[0]?.reasons).toContain('no status update read');
  expect(milestonesAtRisk(s,now)[0]?.projectStatus).toBeNull();
  for (const item of s.items) { item.target = null; item.milestone!.dueOn = '2027-06-01'; }
  expect(milestonesAtRisk(s,now)).toEqual([]);
  s.statusUpdates = [{...snapshot.statusUpdates[0]!,status:'OFF_TRACK'}];
  expect(milestonesAtRisk(s,now)[0]?.projectStatus).toBe('OFF_TRACK');
  s.statusUpdates[0]!.status = 'ON_TRACK'; expect(milestonesAtRisk(s,now)).toEqual([]);
});
test('queue contains PRs and open review board content', () => {
  expect(queue(snapshot).items.map(i => i.id)).toEqual(expected.queueItems);
  expect(queue(snapshot).prs).toEqual(snapshot.prs);
});
test('stale uses Status timestamp, strict five-day boundary and excludes review', () => {
  expect(staleItems(snapshot,now).map(s => s.item.id)).toEqual(expected.staleItems);
  const s = structuredClone(snapshot);
  s.items[0]!.status_changed_at = new Date(now.getTime()-5*86400000).toISOString();
  s.items[2]!.status_changed_at = null;
  expect(staleItems(s,now)).toEqual([]);
  expect(JSON.stringify(staleItems(snapshot,now))).not.toContain('holder');
});
