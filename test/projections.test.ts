import { test, expect } from 'bun:test';
import { currentWave, milestonesAtRisk, queue, staleItems, deadlineTime } from '../src/projections';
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
test('date-only targets expire at the end of their Sao Paulo calendar day', () => {
  const s = structuredClone(snapshot); s.statusUpdates = [];
  s.items = [{...s.items[0]!,milestone:null,target:'2026-12-05'}];
  const evening = new Date('2026-12-06T02:59:59.999Z');
  expect(milestonesAtRisk(s,evening)[0]?.reasons).toContain('Target 2026-12-05: due within 7 days');
  expect(milestonesAtRisk(s,new Date('2026-12-06T03:00:00Z'))[0]?.reasons).toContain('Target 2026-12-05: overdue');
  s.items[0]!.target = '2026-12-04';
  expect(milestonesAtRisk(s,new Date('2026-12-05T18:00:00Z'))[0]?.reasons).toContain('Target 2026-12-04: overdue');
});
test('date-only milestone deadlines use local end-of-day; full timestamps remain exact', () => {
  const s = structuredClone(snapshot); s.statusUpdates = [];
  s.items = [{...s.items[0]!,target:null,milestone:{title:'dated',dueOn:'2026-12-05'}}];
  expect(milestonesAtRisk(s,now)[0]?.reasons).toContain('milestone dueOn 2026-12-05: due within 7 days');
  s.items[0]!.milestone!.dueOn = '2026-12-05T00:00:00Z';
  expect(milestonesAtRisk(s,now)[0]?.reasons).toContain('milestone dueOn 2026-12-05T00:00:00Z: overdue');
});
test('orders multiple milestones by deadline including mixed date-only and exact timestamps', () => {
  const s = structuredClone(snapshot); s.statusUpdates = [];
  s.items = [
    {...s.items[0]!,id:'late',target:'2026-12-07',milestone:{title:'late',dueOn:null}},
    {...s.items[0]!,id:'early',target:'2026-12-05',milestone:{title:'early',dueOn:null}},
    {...s.items[0]!,id:'middle',target:null,milestone:{title:'middle',dueOn:'2026-12-07T01:00:00Z'}},
  ];
  expect(milestonesAtRisk(s,now).map(m => m.title)).toEqual(['early','middle','late']);
});
test('orders stale items by different Status ages, oldest first', () => {
  const s = structuredClone(snapshot);
  s.items = [6,10,8].map(days => ({...s.items[0]!,id:String(days),status_changed_at:new Date(now.getTime()-days*86400000).toISOString()}));
  expect(staleItems(s,now).map(s => ({id:s.item.id,days:s.days}))).toEqual([
    {id:'10',days:10},{id:'8',days:8},{id:'6',days:6},
  ]);
});
test('deadline helper maps date-only values to Sao Paulo end-of-day and preserves ISO instants', () => {
  expect(deadlineTime('2026-12-05')).toBe(Date.parse('2026-12-06T02:59:59.999Z'));
  expect(deadlineTime('2026-12-05T10:15:00Z')).toBe(Date.parse('2026-12-05T10:15:00Z'));
});

test('at-risk milestones keep the kind of their earliest date without changing which are at risk', () => {
  const s = parseSnapshot(structuredClone(raw)); const now = new Date(expected.now);
  const describe = (input: typeof s) => milestonesAtRisk(input,now).map(m => ({
    title:m.title,targetDate:m.targetDate,deadlineKind:m.deadlineKind,reasons:m.reasons,
  }));
  expect(describe(s)).toEqual([{
    title:expected.risk.title,targetDate:expected.risk.targetDate,deadlineKind:'dueOn',
    reasons:[
      'Target 2026-12-11: due within 7 days',
      'milestone dueOn 2026-12-11T00:00:00Z: due within 7 days',
      'Project-level update: AT_RISK; not a milestone-specific assessment',
    ],
  }]);
  for (const item of s.items) item.milestone = item.milestone && {...item.milestone,dueOn:null};
  expect(describe(s)).toEqual([{
    title:expected.risk.title,targetDate:'2026-12-11',deadlineKind:'target',
    reasons:[
      'Target 2026-12-11: due within 7 days',
      'Project-level update: AT_RISK; not a milestone-specific assessment',
    ],
  }]);

  // Isolate inclusion by dueOn and by project status, plus an excluded distant date.
  s.statusUpdates = [];
  const item = s.items[0]!;
  s.items = [
    {...item,id:'due-only',target:null,milestone:{title:'Due only',dueOn:'2026-12-06'}},
    {...item,id:'far',target:null,milestone:{title:'Distant milestone',dueOn:'2027-06-01'}},
  ];
  expect(describe(s)).toEqual([{
    title:'Due only',targetDate:'2026-12-06',deadlineKind:'dueOn',
    reasons:['milestone dueOn 2026-12-06: due within 7 days','no status update read'],
  }]);
  s.statusUpdates = [snapshot.statusUpdates[0]!];
  expect(describe(s)).toEqual([
    {title:'Due only',targetDate:'2026-12-06',deadlineKind:'dueOn',reasons:[
      'milestone dueOn 2026-12-06: due within 7 days',
      'Project-level update: AT_RISK; not a milestone-specific assessment',
    ]},
    {title:'Distant milestone',targetDate:'2027-06-01',deadlineKind:'dueOn',reasons:[
      'Project-level update: AT_RISK; not a milestone-specific assessment',
    ]},
  ]);
});
