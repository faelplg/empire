import { test, expect } from 'bun:test';
import { readPRsAndCI, waitingOnRafael, boundedRunner, READ_CONCURRENCY } from '../src/github/pr-reader';
import { withDeadline } from '../src/github/client';
import { withinTestBudget } from './support/time-budget';
import { parseSnapshot } from '../src/snapshot';
import snapshot from '../fixtures/snapshot.json';
import fixture from '../fixtures/pr-reader.json';
const prs = parseSnapshot(snapshot).prs;
test('cap below, equal and above includes drafts; oldest may be a draft', () => {
  expect(waitingOnRafael(prs).n).toBe(2); expect(waitingOnRafael(prs).draftCount).toBe(1);
  expect(waitingOnRafael(prs).prs).toHaveLength(2);
  const olderDraft = {...prs[1]!,createdAt:'2020-01-01T00:00:00Z'};
  expect(waitingOnRafael([olderDraft,prs[0]!]).oldest?.number).toBe(olderDraft.number);
  const ready = Array.from({length:3}, (_,i) => ({...prs[0]!, number:i+1, isDraft:i === 0}));
  expect(waitingOnRafael(ready).n).toBe(3); expect(waitingOnRafael(ready).cap).toBe(3);
  expect(waitingOnRafael([...ready, ready[0]!]).n).toBe(4);
  expect(waitingOnRafael(prs.map(p => ({...p,isDraft:true}))).oldest).not.toBeNull();
});
test('AC11: uses API default branch master, never main, and isolates Actions failure', async () => {
  const calls: string[] = []; const cursors: string[] = [];
  const result = await readPRsAndCI(['faelplg/faelplg.github.io','faelplg/empire'], async args => {
    const query = args.find(a => a.startsWith('query='));
    if (query) {
      if (query.includes('reviewThreads(')) {
        const id = args.find(a => a.startsWith('id='))!;
        const cursor = args.find(a => a.startsWith('cursor='));
        cursors.push(`${id}:${cursor ?? 'first'}`);
        const index = cursor === 'cursor=resolved' ? 1 : 0;
        return {data:{node:{reviewThreads:fixture.threadPages[index]}}};
      }
      if (args.includes('name=empire')) return {data:{repository:{pullRequests:{nodes:[],pageInfo:{hasNextPage:false,endCursor:null}}}}};
      const cursor = args.find(a => a.startsWith('cursor='));
      cursors.push(`prs:${cursor ?? 'first'}`);
      const index = cursor === 'cursor=draft' ? 1 : 0;
      return {data:{repository:{pullRequests:fixture.prPages[index]}}};
    }
    expect(args.slice(0,3)).toEqual(['api','--method','GET']);
    const endpoint = args.at(-1)!; calls.push(endpoint);
    if (endpoint.includes('/actions/')) {
      if (endpoint.includes('/empire/')) throw new Error('Actions unavailable');
      if (endpoint.includes('branch=main')) throw new Error('Wrong branch');
      expect(endpoint).toContain('branch=master'); return fixture.runs;
    }
    return endpoint.endsWith('/empire') ? {default_branch:'main'} : fixture.metadata;
  });
  expect(cursors).toContain('prs:cursor=draft');
  expect(cursors).toContain('id=7:cursor=resolved');
  expect(cursors).toContain('id=8:cursor=resolved');
  expect(calls).toContain('/repos/faelplg/faelplg.github.io/actions/runs?branch=master&per_page=1');
  expect(calls.some(c => c.includes('github.io/actions/runs?branch=main'))).toBe(false);
  expect(result.prs[0]?.openThreads).toBe(1); expect(result.prs[0]?.resolvedThreads).toBe(7);
  expect(result.prs[1]?.isDraft).toBe(true); expect(result.prs[0]?.checkState).toBe('SUCCESS');
  expect(result.ci.find(c => c.repository.endsWith('/empire'))?.status).toBe('unavailable');
  expect(result.ci.find(c => c.defaultBranch === 'master')?.conclusion).toBe('success');
});
test('rejects dot owner and repository segments before invoking runner', async () => {
  let calls = 0;
  for (const repository of ['./repo','../repo','owner/.','owner/..']) {
    await expect(readPRsAndCI([repository],async () => { calls++; return {}; })).rejects.toThrow('Invalid repository');
  }
  expect(calls).toBe(0);
});
test('reads four repositories at a time with at most four runner calls and stable PR order', async () => {
  const repositories = ['h','g','f','e','d','c','b','a'].map(name => `owner/${name}`);
  let active = 0, peak = 0;
  const activeThreads = new Map<string,number>(), peakThreads = new Map<string,number>();
  const result = await readPRsAndCI(repositories,async args => {
    active++; peak = Math.max(peak,active);
    const query = args.find(a => a.startsWith('query='));
    const id = args.find(a => a.startsWith('id='))?.slice(3);
    const threadRepo = id?.split(':')[0];
    if (threadRepo) {
      const count = (activeThreads.get(threadRepo) ?? 0)+1;
      activeThreads.set(threadRepo,count); peakThreads.set(threadRepo,Math.max(peakThreads.get(threadRepo) ?? 0,count));
    }
    try {
      // The second PR finishes first; completion order must not reorder output.
      await Bun.sleep(id?.endsWith(':7') ? 15 : 5);
      const pageInfo = {hasNextPage:false,endCursor:null};
      if (id) return {data:{node:{reviewThreads:{nodes:[{isResolved:false}],pageInfo}}}};
      if (query) {
        const name = args.find(a => a.startsWith('name='))!.slice(5);
        return {data:{repository:{pullRequests:{nodes:[7,8].map(number => ({
          ...fixture.prPages[number === 7 ? 0 : 1]!.nodes[0]!,id:`${name}:${number}`,
        })),pageInfo}}}};
      }
      if (args.at(-1)!.includes('/actions/')) return fixture.runs;
      return {default_branch:'main'};
    } finally {
      active--;
      if (threadRepo) activeThreads.set(threadRepo,activeThreads.get(threadRepo)!-1);
    }
  });
  const sorted = [...repositories].sort();
  expect(peak).toBe(4); expect(active).toBe(0);
  expect([...peakThreads.values()].some(n => n === 2)).toBe(true);
  expect(result.ci.map(ci => ci.repository)).toEqual(sorted);
  expect(result.prs.map(pr => `${pr.repository}#${pr.number}`)).toEqual(sorted.flatMap(repo => [`${repo}#7`,`${repo}#8`]));
  expect(result.prs.every(pr => pr.openThreads === 1)).toBe(true);
});

for (const failure of ['throws', 'missing branch']) {
  test(`AC11: default_branch lookup ${failure} makes only that repo unavailable without guessing a branch`, async () => {
    const actions: string[] = [];
    const result = await readPRsAndCI(['owner/broken','owner/healthy'], async args => {
      if (args.includes('graphql')) return {data:{repository:{pullRequests:{nodes:[],pageInfo:{hasNextPage:false,endCursor:null}}}}};
      const endpoint = args.at(-1)!;
      if (endpoint.includes('/actions/')) { actions.push(endpoint); return fixture.runs; }
      if (endpoint.endsWith('/broken')) {
        if (failure === 'throws') throw new Error('Metadata unavailable');
        return {};
      }
      return {default_branch:'master'};
    });
    expect(result.ci.find(ci => ci.repository === 'owner/broken')).toEqual({
      repository:'owner/broken',defaultBranch:null,conclusion:null,status:'unavailable',url:null,
    });
    expect(result.ci.find(ci => ci.repository === 'owner/healthy')?.conclusion).toBe('success');
    expect(actions).toEqual(['/repos/owner/healthy/actions/runs?branch=master&per_page=1']);
  });
}

test('bounded runner releases all timed-out occupied slots so the next read succeeds', async () => {
  let calls = 0;
  const bounded = boundedRunner(async args => {
    calls++;
    if (args[0] === 'hung') return new Promise(() => {});
    return {ok:true};
  });
  const read = withDeadline(bounded, 75);
  const started = performance.now();
  const outcomes = await withinTestBudget(Promise.allSettled(
    Array.from({length:READ_CONCURRENCY}, () => read(['hung'])),
  ));
  expect(calls).toBe(READ_CONCURRENCY);
  for (const outcome of outcomes) {
    expect(outcome.status).toBe('rejected');
    if (outcome.status === 'rejected') expect(outcome.reason.message).toBe('GitHub read timed out');
  }
  expect(await withinTestBudget(read(['working']))).toEqual({ok:true});
  expect(calls).toBe(READ_CONCURRENCY + 1);
  expect(performance.now() - started).toBeLessThan(500);
}, 1000);

test('bounded runner cancels queued deadlines and aborts without invoking cancelled work', async () => {
  const invoked: string[] = [];
  const release = Promise.withResolvers<void>();
  const bounded = boundedRunner(async args => {
    invoked.push(args[0]!);
    if (args[0] === 'occupied') await release.promise;
    return {ok:true};
  });
  const occupied = Array.from({length:READ_CONCURRENCY}, () => bounded(['occupied']));
  // Admission runs in a microtask; fill all slots before queuing cancelled reads.
  await Promise.resolve();
  const controller = new AbortController();
  const aborted = bounded(['aborted'], controller.signal);
  controller.abort(new Error('cancel queued read'));
  await expect(withinTestBudget(aborted)).rejects.toThrow('cancel queued read');
  await expect(withinTestBudget(withDeadline(bounded, 75)(['timed-out']))).rejects.toThrow('GitHub read timed out');
  release.resolve();
  await withinTestBudget(Promise.all(occupied));
  expect(await withinTestBudget(bounded(['working']))).toEqual({ok:true});
  expect(invoked).toEqual([...Array(READ_CONCURRENCY).fill('occupied'),'working']);
}, 1000);

for (const failure of ['PR-list','review-thread','metadata','Actions']) {
  test(`${failure} failure in one repository leaves the others in the snapshot`, async () => {
    const end = {hasNextPage:false,endCursor:null};
    const restCalls: string[] = [];
    const result = readPRsAndCI(['owner/broken','owner/healthy'], async args => {
      const query = args.find(arg => arg.startsWith('query='));
      if (query?.includes('reviewThreads(')) {
        const id = args.find(arg => arg.startsWith('id='))!;
        if (failure === 'review-thread' && id === 'id=broken:8') throw new Error('Reviews unavailable');
        return {data:{node:{reviewThreads:{nodes:[{isResolved:false},{isResolved:true}],pageInfo:end}}}};
      }
      if (query) {
        const name = args.find(arg => arg.startsWith('name='))!.slice(5);
        if (failure === 'PR-list' && name === 'broken') throw new Error('PRs unavailable');
        return {data:{repository:{pullRequests:{pageInfo:end,nodes:(name === 'broken' ? [7,8] : [7]).map(number => ({
          ...fixture.prPages[0]!.nodes[0]!,id:`${name}:${number}`,number,
          url:`https://github.com/owner/${name}/pull/${number}`,
        }))}}}};
      }
      const endpoint = args.at(-1)!;
      restCalls.push(endpoint);
      if (endpoint === '/repos/owner/broken' && failure === 'metadata') throw new Error('Metadata unavailable');
      if (endpoint.includes('/actions/')) {
        if (endpoint.includes('/broken/') && failure === 'Actions') throw new Error('Actions unavailable');
        return fixture.runs;
      }
      return fixture.metadata;
    });
    const failedPRs = ['PR-list','review-thread'].includes(failure);
    const expectedPRs = (failedPRs ? ['healthy'] : ['broken','healthy']).flatMap(name =>
      (name === 'broken' ? [7,8] : [7]).map(number => ({
        repository:`owner/${name}`,number,title:'Recorded PR',url:`https://github.com/owner/${name}/pull/${number}`,
        createdAt:'2026-12-02T00:00:00Z',isDraft:false,openThreads:1,resolvedThreads:1,checkState:'SUCCESS',
      })));
    await expect(result).resolves.toEqual({
      // Only a PR-list or review-thread failure marks the repository's PRs unread.
      prsUnread:failedPRs ? ['owner/broken'] : [],
      prs:expectedPRs,
      ci:[
        {repository:'owner/broken',defaultBranch:failure === 'Actions' ? 'master' : null,
          conclusion:null,status:'unavailable',url:null},
        {repository:'owner/healthy',defaultBranch:'master',conclusion:'success',status:'completed',
          url:fixture.runs.workflow_runs[0]!.html_url},
      ],
    });
    if (failedPRs) expect(restCalls.some(endpoint => endpoint.includes('/broken'))).toBe(false);
  });
}
