import { test, expect, spyOn } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHandler, startServer, assertLoopback, collectSnapshot } from '../src/server';
import { parseSnapshot } from '../src/snapshot';
import { withinTestBudget } from './support/time-budget';
import raw from '../fixtures/snapshot.json';
const snapshot = parseSnapshot(raw);
const req = (path: string, method = 'GET') => new Request(`http://127.0.0.1${path}`,{method});
test('refuses all non-loopback hosts before listening', () => {
  for (const host of ['::','[::1]','0.0.0.0','192.168.1.2','example.com','127.0.0.1.evil','']) expect(() => startServer({host,port:0})).toThrow('loopback');
  for (const host of ['127.0.0.1','::1','localhost']) expect(() => assertLoopback(host)).not.toThrow();
});
test('every write method returns 405 without reading data', async () => {
  let calls = 0; const handle = createHandler(async () => { calls++; return snapshot; });
  for (const path of ['/api/snapshot','/api/refresh','/api/projections','/health','/unknown']) {
    for (const method of ['POST','PUT','PATCH','DELETE']) {
      const response = await handle(req(path,method)); expect(response.status).toBe(405); expect(response.headers.get('Allow')).toBe('GET, HEAD');
    }
  }
  expect(calls).toBe(0);
});
test('serves real loopback HTTP snapshot, overview, health and HEAD', async () => {
  const server = startServer({port:0,load:async () => snapshot,demerzel:null});
  try {
    const base = `http://127.0.0.1:${server.port}`;
    expect(await (await fetch(`${base}/api/snapshot`)).json()).toEqual(raw);
    expect((await (await fetch(`${base}/api/projections`)).json() as any).waitingOnRafael.n).toBe(2);
    expect(await (await fetch(`${base}/health`)).json()).toEqual({status:'ok'});
    expect(await (await fetch(`${base}/api/snapshot`,{method:'HEAD'})).text()).toBe('');
    expect((await fetch(`${base}/unknown`)).status).toBe(404);
  } finally { server.stop(true); }
});
test('cached reads ignore focused hints until explicit refresh', async () => {
  let calls = 0; let now = 0;
  const handle = createHandler(async () => { calls++; return snapshot; },() => new Date(now));
  await handle(req('/api/snapshot')); expect(calls).toBe(1);
  now += 120_000; await handle(req('/api/snapshot')); expect(calls).toBe(1);
  await handle(req('/api/snapshot?focused=1')); expect(calls).toBe(1);
  await handle(req('/api/snapshot?focused=1')); expect(calls).toBe(1);
  await handle(req('/api/refresh')); expect(calls).toBe(2);
  await handle(req('/?refresh=1')); expect(calls).toBe(3);
});
test('concurrent reads share refresh; failures retry and never publish partial snapshots', async () => {
  let calls = 0;
  const handle = createHandler(async () => { calls++; await Bun.sleep(1); if (calls === 1) throw new Error('private upstream detail'); return snapshot; });
  const failed = await Promise.all([handle(req('/api/snapshot')),handle(req('/api/snapshot'))]);
  expect(calls).toBe(1); expect(failed.map(r => r.status)).toEqual([502,502]);
  expect(await failed[0]!.text()).not.toContain('private upstream detail');
  expect((await handle(req('/api/snapshot'))).status).toBe(200); expect(calls).toBe(2);
});
test('repository contains no token-looking values', async () => {
  const patterns = new RegExp(['gh'+'p_', 'gh'+'o_', 'github'+'_pat_'].join('|'));
  async function scan(dir: string): Promise<void> {
    for (const entry of await readdir(dir,{withFileTypes:true})) {
      if (['node_modules','.git'].includes(entry.name) || entry.isSymbolicLink()) continue;
      const path = join(dir,entry.name);
      if (entry.isDirectory()) await scan(path);
      else expect(patterns.test(await readFile(path,'utf8'))).toBe(false);
    }
  }
  await scan(new URL('..',import.meta.url).pathname);
});
test('loopback address validator rejects wildcard and LAN hosts', () => {
  for (const host of ['::','[::1]','0.0.0.0','192.168.1.2','example.com','127.0.0.1.evil','']) expect(() => assertLoopback(host)).toThrow();
});
test('incomplete collector result is refused and retried', async () => {
  let calls = 0;
  const handle = createHandler(async () => { calls++; return (calls === 1 ? {} : snapshot) as typeof snapshot; });
  expect((await handle(req('/api/snapshot'))).status).toBe(502);
  expect((await handle(req('/api/snapshot'))).status).toBe(200);
});
test('slow snapshot routes survive a one-second idle timeout and share startup refresh', async () => {
  // This Bun build does not consistently expire a 2.5-second request. Exercise a
  // longer request too so the regression detects real socket closure.
  await Promise.all([2500,6500].map(async delay => {
    let calls = 0;
    const server = startServer({port:0,idleTimeout:1,demerzel:null,load:async () => {
      calls++; await Bun.sleep(delay); return snapshot;
    }});
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const responses = await Promise.all(['/api/snapshot','/api/projections','/api/refresh'].map(path => fetch(`${base}${path}`)));
      for (const response of responses) expect(response.status).toBe(200);
      expect(await responses[0]!.json()).toEqual(raw);
      expect((await responses[1]!.json() as {waitingOnRafael:{n:number}}).waitingOnRafael.n).toBe(2);
      expect(await responses[2]!.json()).toEqual(raw);
      expect(calls).toBe(1);
    } finally { server.stop(true); }
  }));
},12000);
test('warms the cache immediately and a request shares the pending startup read', async () => {
  let calls = 0;
  const pending = Promise.withResolvers<typeof snapshot>();
  const server = startServer({port:0,demerzel:null,load:() => { calls++; return pending.promise; }});
  try {
    expect(calls).toBe(1);
    const response = fetch(`http://127.0.0.1:${server.port}/api/snapshot`);
    pending.resolve(snapshot);
    expect(await (await response).json()).toEqual(raw);
    expect(await (await fetch(`http://127.0.0.1:${server.port}/api/snapshot`)).json()).toEqual(raw);
    expect(calls).toBe(1);
  } finally { pending.resolve(snapshot); server.stop(true); }
});
test('startup read failure logs only a safe message and the next request retries', async () => {
  let calls = 0;
  const logged = Promise.withResolvers<void>();
  const messages: unknown[][] = [];
  const logger = spyOn(console,'error').mockImplementation((...args) => { messages.push(args); logged.resolve(); });
  const server = startServer({port:0,demerzel:null,load:async () => {
    calls++; if (calls === 1) throw new Error('private upstream detail'); return snapshot;
  }});
  try {
    await logged.promise;
    expect(messages).toEqual([['Initial snapshot read failed; next request will retry']]);
    expect(await (await fetch(`http://127.0.0.1:${server.port}/api/snapshot`)).json()).toEqual(raw);
    expect(calls).toBe(2);
  } finally { server.stop(true); logger.mockRestore(); }
});

test('collector deadline returns 502 for a hung runner, shares failure and clears pending for retry', async () => {
  let hanging = true; let calls = 0;
  const end = {nodes:[],pageInfo:{hasNextPage:false,endCursor:null}};
  const handle = createHandler(() => collectSnapshot(async () => {
    calls++;
    if (hanging) return new Promise(() => {});
    return {data:{user:{projectV2:{items:end,statusUpdates:end}}}};
  }, 75));
  const started = performance.now();
  const failed = await withinTestBudget(Promise.all([handle(req('/api/snapshot')),handle(req('/api/refresh'))]));
  expect(failed.map(response => response.status)).toEqual([502,502]);
  expect(calls).toBe(1);
  expect(performance.now() - started).toBeLessThan(500);
  hanging = false;
  const recovered = await handle(req('/api/snapshot'));
  expect(recovered.status).toBe(200);
  expect((await recovered.json() as {items:unknown[]}).items).toEqual([]);
  expect(calls).toBe(3);
}, 1000);

test('collector bounds injected REST reads and marks timed-out CI unavailable', async () => {
  const end = {nodes:[],pageInfo:{hasNextPage:false,endCursor:null}};
  const {default:itemFixture} = await import('../fixtures/project.json');
  const item = {...itemFixture.itemPages[0]!.nodes[0]!,links:null};
  const calls: string[] = [];
  const started = performance.now();
  const result = await withinTestBudget(collectSnapshot(async args => {
    const query = args.find(arg => arg.startsWith('query='));
    if (query?.includes('statusUpdates(first:')) return {data:{user:{projectV2:{statusUpdates:end}}}};
    if (query?.includes('projectV2(number:')) return {data:{user:{projectV2:{items:{...end,nodes:[item]}}}}};
    if (query) return {data:{repository:{pullRequests:end}}};
    calls.push(args.at(-1)!);
    return new Promise(() => {});
  }, 75));
  expect(result.ci).toEqual([{repository:'faelplg/radiant',defaultBranch:null,conclusion:null,status:'unavailable',url:null}]);
  expect(calls).toEqual(['/repos/faelplg/radiant']);
  expect(performance.now() - started).toBeLessThan(500);
}, 1000);
