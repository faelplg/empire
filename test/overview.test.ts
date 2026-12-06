import { test, expect } from 'bun:test';
import { buildOverview, formatReadAt } from '../src/overview';
import { parseSnapshot } from '../src/snapshot';
import raw from '../fixtures/snapshot.json';
import expected from '../fixtures/projections.json';
test('overview composes queue, risk first, wave and source-labelled health without Demerzel', () => {
  const s = parseSnapshot(raw); const overview = buildOverview(s,new Date(expected.now));
  expect(overview.waitingOnRafael).toMatchObject({n:2,cap:3,draftCount:1});
  expect(overview.waitingOnRafael.oldest?.number).toBe(7);
  expect(overview.latestProjectStatus).toEqual(s.statusUpdates[0]!);
  expect(buildOverview({...s,statusUpdates:[]},new Date(expected.now)).latestProjectStatus).toBeNull();
  expect(overview.milestonesAtRisk[0]?.title).toBe(expected.risk.title);
  expect(overview.now.map(i => i.id)).toEqual(expected.wave.now);
  expect(overview.next.map(i => i.id)).toEqual(expected.wave.next);
  expect(overview.later.map(i => i.id)).toEqual(expected.wave.later);
  for (const datum of overview.health) if (!datum.source) expect(datum.sourceNote).toBe('source not confirmed');
  expect(overview.health[1]?.sourceNote).toBe('source not confirmed');
  expect(overview).not.toHaveProperty('demerzel');
  expect(buildOverview({...s, ci:[]},new Date(expected.now)).health).toEqual([]);
});
test('read timestamp is Sao Paulo time including midnight boundary', () => {
  expect(formatReadAt(new Date('2026-12-05T18:04:00Z'))).toBe('read at 15:04');
  expect(formatReadAt(new Date('2026-12-05T02:15:00Z'))).toBe('read at 23:15');
});
