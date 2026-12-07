import { test, expect } from 'bun:test';
import { currentWave, milestonesAtRisk, queue, staleItems, stuckWork, deadlineTime, projectSnapshot, STUCK_DAYS } from '../src/projections';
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
  expect(risk).toHaveLength(1); expect(risk[0]).toMatchObject({...expected.risk,targetDate:'2026-12-11'});
  expect(risk[0]?.reasons.some(r => r.includes('Target'))).toBe(true);
  expect(risk[0]?.reasons.some(r => r.includes('dueOn'))).toBe(true);
  expect(risk[0]?.reasons.some(r => r.includes('Project-level'))).toBe(false);
  expect(projectSnapshot(snapshot,now).latestProjectStatus).toEqual(snapshot.statusUpdates[0]!);
});
test('risk never invents unread status; latest OFF_TRACK and ON_TRACK respected', () => {
  const s = structuredClone(snapshot); s.statusUpdates = [];
  expect(milestonesAtRisk(s,now)[0]?.reasons).toContain('no project status update read');
  expect(milestonesAtRisk(s,now)[0]).not.toHaveProperty('projectStatus');
  expect(projectSnapshot(s,now).latestProjectStatus).toBeNull();
  for (const item of s.items) { item.target = null; item.milestone!.dueOn = '2027-06-01'; }
  expect(milestonesAtRisk(s,now)).toEqual([]);
  for (const status of ['AT_RISK','OFF_TRACK','ON_TRACK'] as const) {
    s.statusUpdates = [{...snapshot.statusUpdates[0]!,status}];
    expect(milestonesAtRisk(s,now)).toEqual([]);
    s.items[0]!.target = '2026-12-06';
    expect(milestonesAtRisk(s,now)).toHaveLength(1);
    expect(milestonesAtRisk(s,now)[0]).toMatchObject({deadlineKind:'target',
      reasons:['Target 2026-12-06: due within 7 days']});
    s.items[0]!.target = null;
  }
});
test('queue contains PRs and open review board content', () => {
  expect(queue(snapshot).items.map(i => i.id)).toEqual(expected.queueItems);
  expect(queue(snapshot).prs).toEqual(snapshot.prs);
});
test('stuck uses the Status timestamp: wave items (Próximo, Em andamento, Em review) 7 days or more, never others', () => {
  expect(STUCK_DAYS).toBe(7);
  // Fixture: 0 Em andamento, 1 Em review, 2 Próximo, all 21 days; 3 Backlog, 4 empty Status, 5 closed Pronto.
  expect(staleItems(snapshot,now).map(s => s.item.id)).toEqual(expected.staleItems);
  expect(staleItems(snapshot,now).map(s => s.days)).toEqual([21,21,21]);
  const at = (ms: number) => new Date(now.getTime()-ms).toISOString();
  const s = structuredClone(snapshot);
  // Boundary: exactly 7 days is stuck; one millisecond less is not.
  s.items[0]!.status_changed_at = at(7*86400000);
  s.items[1]!.status_changed_at = at(7*86400000-1);
  s.items[2]!.status_changed_at = null;
  expect(staleItems(s,now).map(x => ({id:x.item.id,days:x.days}))).toEqual([{id:'0',days:7}]);
  // Backlog, empty Status and closed items never count, however old.
  const old = structuredClone(snapshot);
  for (const item of old.items) item.status_changed_at = at(400*86400000);
  old.items[4]!.status = null;
  expect(staleItems(old,now).map(x => x.item.id)).toEqual(['0','1','2']);
  old.items[0]!.state = 'CLOSED';
  expect(staleItems(old,now).map(x => x.item.id)).toEqual(['1','2']);
  // No holder is ever produced.
  expect(JSON.stringify(staleItems(snapshot,now))).not.toContain('holder');
});
test('stuck work: empty board, items without status_changed_at and a failed projection', () => {
  expect(stuckWork({...snapshot,items:[]},now)).toEqual({status:'read',items:[]});
  const unknown = structuredClone(snapshot);
  for (const item of unknown.items) item.status_changed_at = null;
  expect(stuckWork(unknown,now)).toEqual({status:'read',items:[]});
  const unparsable = structuredClone(snapshot); unparsable.items[0]!.status_changed_at = 'not a date';
  expect(stuckWork(unparsable,now)).toMatchObject({status:'read',items:[{item:{id:'1'}},{item:{id:'2'}}]});
  const broken = {...snapshot,items:null} as unknown as typeof snapshot;
  expect(stuckWork(broken,now)).toEqual({status:'nodata'});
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
test.each([
  ['2026-12-15T22:00-03:00', 'due within 7 days'],
  ['2026-12-16T23:59:59.999-03:00', 'due within 7 days'],
  ['2026-12-17T00:00-03:00', 'overdue'],
  ['2026-12-17T00:01-03:00', 'overdue'],
])('UTC-midnight milestone is %s: %s', (clock, reason) => {
  const s = structuredClone(snapshot);
  const dueOn = '2026-12-16T00:00:00Z';
  s.items = [{...s.items[0]!,target:null,milestone:{title:'December milestone',dueOn}}];
  expect(milestonesAtRisk(s,new Date(clock))).toMatchObject([{
    title:'December milestone',reasons:[`milestone dueOn ${dueOn}: ${reason}`],
  }]);
});
test('Target wins a milestone deadline tie across items even when the first has no Target', () => {
  const s = structuredClone(snapshot);
  const milestone = {title:'December milestone',dueOn:'2026-12-16T00:00:00Z'};
  s.items = [
    {...s.items[0]!,id:'without-target',target:null,milestone},
    {...s.items[0]!,id:'with-target',target:'2026-12-16',milestone},
  ];
  expect(milestonesAtRisk(s,new Date('2026-12-15T22:00-03:00'))).toMatchObject([{
    title:'December milestone',targetDate:'2026-12-16',deadlineKind:'target',
  }]);
});
test('date-only milestone deadlines use local end-of-day; non-midnight timestamps remain exact', () => {
  const s = structuredClone(snapshot); s.statusUpdates = [];
  s.items = [{...s.items[0]!,target:null,milestone:{title:'dated',dueOn:'2026-12-05'}}];
  expect(milestonesAtRisk(s,now)[0]?.reasons).toContain('milestone dueOn 2026-12-05: due within 7 days');
  s.items[0]!.milestone!.dueOn = '2026-12-05T01:00:00Z';
  expect(milestonesAtRisk(s,now)[0]?.reasons).toContain('milestone dueOn 2026-12-05T01:00:00Z: overdue');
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
test('orders stuck items by Status age, oldest first, to the minute', () => {
  const s = structuredClone(snapshot);
  const at = (days: number, minutes = 0) => new Date(now.getTime()-days*86400000-minutes*60000).toISOString();
  s.items = [[7,0],[10,0],[8,0],[10,30]].map(([days,minutes],i) => ({...s.items[0]!,id:`${days}.${minutes}`,status_changed_at:at(days!,minutes),
    status:['Em andamento','Em review','Próximo','Em andamento'][i]!}));
  expect(staleItems(s,now).map(s => ({id:s.item.id,days:s.days}))).toEqual([
    {id:'10.30',days:10},{id:'10.0',days:10},{id:'8.0',days:8},{id:'7.0',days:7},
  ]);
});
test('deadline helper maps calendar dates to Sao Paulo end-of-day and preserves other instants', () => {
  for (const value of ['2026-12-05','2026-12-05T00:00:00Z','2026-12-05T00:00:00.000Z','2026-12-05T00:00:00+00:00']) {
    expect(deadlineTime(value)).toBe(Date.parse('2026-12-06T02:59:59.999Z'));
  }
  for (const value of ['2026-12-05T10:15:00Z','2026-12-05T00:00:00.001Z','2026-12-05T00:00:00-03:00']) {
    expect(deadlineTime(value)).toBe(Date.parse(value));
  }
});

test('at-risk milestones keep the kind of their earliest date without changing which are at risk', () => {
  const s = parseSnapshot(structuredClone(raw)); const now = new Date(expected.now);
  const describe = (input: typeof s) => milestonesAtRisk(input,now).map(m => ({
    title:m.title,targetDate:m.targetDate,deadlineKind:m.deadlineKind,reasons:m.reasons,
  }));
  expect(describe(s)).toEqual([{
    title:expected.risk.title,targetDate:'2026-12-11',deadlineKind:'target',
    reasons:[
      'Target 2026-12-11: due within 7 days',
      'milestone dueOn 2026-12-11T00:00:00Z: due within 7 days',
    ],
  }]);
  for (const item of s.items) item.milestone = item.milestone && {...item.milestone,dueOn:null};
  expect(describe(s)).toEqual([{
    title:expected.risk.title,targetDate:'2026-12-11',deadlineKind:'target',
    reasons:[
      'Target 2026-12-11: due within 7 days',
    ],
  }]);

  // A dueOn-only milestone stays included; project status does not include distant dates.
  s.statusUpdates = [];
  const item = s.items[0]!;
  s.items = [
    {...item,id:'due-only',target:null,milestone:{title:'Due only',dueOn:'2026-12-06'}},
    {...item,id:'far',target:null,milestone:{title:'Distant milestone',dueOn:'2027-06-01'}},
  ];
  expect(describe(s)).toEqual([{
    title:'Due only',targetDate:'2026-12-06',deadlineKind:'dueOn',
    reasons:['milestone dueOn 2026-12-06: due within 7 days','no project status update read'],
  }]);
  s.statusUpdates = [snapshot.statusUpdates[0]!];
  expect(describe(s)).toEqual([
    {title:'Due only',targetDate:'2026-12-06',deadlineKind:'dueOn',reasons:[
      'milestone dueOn 2026-12-06: due within 7 days',
    ]},
  ]);
});


test('an AT_RISK project with distant milestones puts none at risk and still exposes the project status', () => {
  const s = structuredClone(snapshot);
  for (const item of s.items) { item.target = '2027-06-01'; item.milestone!.dueOn = '2027-07-01'; }
  const result = projectSnapshot(s,now);
  expect(result.milestonesAtRisk).toEqual([]);
  expect(result.latestProjectStatus).toEqual(snapshot.statusUpdates[0]!);
  expect(result.latestProjectStatus?.status).toBe('AT_RISK');
  s.items.push({...s.items[0]!,id:'undated',target:null,milestone:{title:'Undated milestone',dueOn:null}});
  expect(projectSnapshot(s,now).milestonesAtRisk).toEqual([]);
});

test('latest project status is the full newest entry by createdAt or null when unread', () => {
  const newest = {...snapshot.statusUpdates[0]!,status:'ON_TRACK' as const,body:'Latest project update',createdAt:'2026-12-05T17:00:00Z'};
  const s = {...snapshot,items:[],statusUpdates:[snapshot.statusUpdates[1]!,newest,snapshot.statusUpdates[0]!]};
  expect(projectSnapshot(s,now).latestProjectStatus).toEqual(newest);
  expect(projectSnapshot({...s,statusUpdates:[]},now).latestProjectStatus).toBeNull();
});
