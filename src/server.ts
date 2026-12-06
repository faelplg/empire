import { parseSnapshot, type Snapshot } from './snapshot';
import { readProject } from './github/project-reader';
import { readPRsAndCI } from './github/pr-reader';
import { buildOverview } from './overview';
import { ghRunner, type Runner } from './github/client';
export const POLL_INTERVAL_MS = 60_000;
export async function collectSnapshot(runner: Runner = ghRunner): Promise<Snapshot> {
  const project = await readProject(runner);
  const repos = await readPRsAndCI(project.repositories, runner);
  return parseSnapshot({ readAt: new Date().toISOString(), items: project.items, statusUpdates: project.statusUpdates, ...repos });
}
export function assertLoopback(host: string) {
  if (!['127.0.0.1','::1','localhost'].includes(host)) throw new Error('Only loopback hosts are allowed');
}
// Focused clients send ?focused=1; reread at most once per 60 seconds.
// Clients stop polling on blur or when hidden; the server has no background timer.
export function createHandler(load: () => Promise<Snapshot> = collectSnapshot, clock: () => Date = () => new Date()) {
  let cached: Snapshot | undefined; let refreshedAt = 0; let pending: Promise<Snapshot> | undefined;
  async function refresh() {
    if (!pending) pending = (async () => {
      const snapshot = parseSnapshot(await load()); cached = snapshot; refreshedAt = clock().getTime(); return snapshot;
    })().finally(() => { pending = undefined; });
    return pending;
  }
  return Object.assign(async (request: Request): Promise<Response> => {
    if (!['GET','HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    const url = new URL(request.url);
    const json = (value: unknown, status = 200) => new Response(request.method === 'HEAD' ? null : JSON.stringify(value), {
      status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
    if (url.pathname === '/health') return json({ status: 'ok' });
    if (!['/api/snapshot','/api/projections','/api/refresh'].includes(url.pathname)) return json({ error: 'Not found' },404);
    try {
      const focused = url.searchParams.get('focused') === '1';
      if (!cached || url.pathname === '/api/refresh' || (focused && clock().getTime()-refreshedAt >= POLL_INTERVAL_MS)) await refresh();
      return json(url.pathname === '/api/projections' ? buildOverview(cached!, clock()) : cached);
    } catch { return json({ error: 'Snapshot read failed; retry refresh' },502); }
  }, { refresh });
}
export function startServer(options: { host?: string; port?: number; idleTimeout?: number; load?: () => Promise<Snapshot> } = {}) {
  const host = options.host ?? '127.0.0.1'; assertLoopback(host);
  const handler = createHandler(options.load);
  const server = Bun.serve({
    hostname: host, port: options.port ?? 3000, idleTimeout: options.idleTimeout ?? 30,
    fetch(request, server) {
      const path = new URL(request.url).pathname;
      if (['GET','HEAD'].includes(request.method) && ['/', '/api/snapshot','/api/projections','/api/refresh'].includes(path)) {
        server.timeout(request, 0);
      }
      return handler(request);
    },
  });
  void handler.refresh().catch(() => console.error('Initial snapshot read failed; next request will retry'));
  return server;
}
if (import.meta.main) startServer();
