import { test, expect } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHandler, startServer, assertLoopback, POLL_INTERVAL_MS } from '../src/server';
import { parseSnapshot } from '../src/snapshot';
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
  const server = startServer({port:0,load:async () => snapshot});
  try {
    const base = `http://127.0.0.1:${server.port}`;
    expect(await (await fetch(`${base}/api/snapshot`)).json()).toEqual(raw);
    expect((await (await fetch(`${base}/api/projections`)).json() as any).waitingOnRafael.n).toBe(1);
    expect(await (await fetch(`${base}/health`)).json()).toEqual({status:'ok'});
    expect(await (await fetch(`${base}/api/snapshot`,{method:'HEAD'})).text()).toBe('');
    expect((await fetch(`${base}/unknown`)).status).toBe(404);
  } finally { server.stop(true); }
});
test('focused hint polls at most once per minute; background stays cached; explicit refresh rereads', async () => {
  let calls = 0; let now = 0;
  const handle = createHandler(async () => { calls++; return snapshot; },() => new Date(now));
  await handle(req('/api/snapshot')); expect(calls).toBe(1);
  now += POLL_INTERVAL_MS; await handle(req('/api/snapshot')); expect(calls).toBe(1);
  await handle(req('/api/snapshot?focused=1')); expect(calls).toBe(2);
  await handle(req('/api/snapshot?focused=1')); expect(calls).toBe(2);
  await handle(req('/api/refresh')); expect(calls).toBe(3);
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
