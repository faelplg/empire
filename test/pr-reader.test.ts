import { test, expect } from 'bun:test';
import { readPRsAndCI, waitingOnRafael } from '../src/github/pr-reader';
import { parseSnapshot } from '../src/snapshot';
import snapshot from '../fixtures/snapshot.json';
import fixture from '../fixtures/pr-reader.json';
const prs = parseSnapshot(snapshot).prs;
test('cap below, equal, above and drafts listed separately; oldest excludes drafts', () => {
  expect(waitingOnRafael(prs).n).toBe(1); expect(waitingOnRafael(prs).draftCount).toBe(1);
  expect(waitingOnRafael(prs).prs).toHaveLength(2);
  const olderDraft = {...prs[1]!,createdAt:'2020-01-01T00:00:00Z'};
  expect(waitingOnRafael([olderDraft,prs[0]!]).oldest?.number).toBe(7);
  const ready = Array.from({length:3}, (_,i) => ({...prs[0]!, number:i+1}));
  expect(waitingOnRafael(ready).n).toBe(3); expect(waitingOnRafael(ready).cap).toBe(3);
  expect(waitingOnRafael([...ready, ready[0]!]).n).toBe(4);
  expect(waitingOnRafael(prs.map(p => ({...p,isDraft:true}))).oldest).toBeNull();
});
test('uses master default branch, paginates PRs and threads, isolates Actions failure', async () => {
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
