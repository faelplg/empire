import { parseSnapshot, type Snapshot } from './snapshot';
import { readProject } from './github/project-reader';
import { readPRsAndCI } from './github/pr-reader';
import { buildOverview } from './overview';
import { ghRunner, type Runner } from './github/client';
import { renderOverviewPage, renderErrorPage } from './ui/render';
import { STYLESHEET } from './ui/assets';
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
const SNAPSHOT_ROUTES = ['/', '/api/snapshot', '/api/projections', '/api/refresh'];
// The overview page runs no script; this policy also blocks any injected one.
const HTML_POLICY = "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
export function createHandler(load: () => Promise<Snapshot> = collectSnapshot, clock: () => Date = () => new Date(),
  ui: { sample?: boolean } = {}) {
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
    const text = (body: string, type: string, status = 200, headers: Record<string, string> = {}) =>
      new Response(request.method === 'HEAD' ? null : body, {
        status, headers: { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
      });
    const html = (body: string, status = 200) => text(body, 'text/html', status, { 'Content-Security-Policy': HTML_POLICY });
    if (url.pathname === '/health') return json({ status: 'ok' });
    if (url.pathname === '/assets/empire.css') return text(STYLESHEET, 'text/css');
    if (!SNAPSHOT_ROUTES.includes(url.pathname)) return json({ error: 'Not found' },404);
    const page = url.pathname === '/';
    try {
      const focused = url.searchParams.get('focused') === '1';
      const explicit = url.pathname === '/api/refresh' || (page && url.searchParams.get('refresh') === '1');
      if (!cached || explicit || (focused && clock().getTime()-refreshedAt >= POLL_INTERVAL_MS)) await refresh();
      if (page) {
        const now = clock();
        return html(renderOverviewPage(buildOverview(cached!, now), { now, sample: ui.sample ?? false,
          filters: { repository: url.searchParams.get('repository'), frente: url.searchParams.get('frente') } }));
      }
      return json(url.pathname === '/api/projections' ? buildOverview(cached!, clock()) : cached);
    } catch {
      return page ? html(renderErrorPage(), 502) : json({ error: 'Snapshot read failed; retry refresh' },502);
    }
  }, { refresh });
}
export function startServer(options: { host?: string; port?: number; idleTimeout?: number; load?: () => Promise<Snapshot>; sample?: boolean } = {}) {
  const host = options.host ?? '127.0.0.1'; assertLoopback(host);
  const handler = createHandler(options.load, undefined, { sample: options.sample });
  const server = Bun.serve({
    hostname: host, port: options.port ?? 3000, idleTimeout: options.idleTimeout ?? 30,
    fetch(request, server) {
      const path = new URL(request.url).pathname;
      if (['GET','HEAD'].includes(request.method) && SNAPSHOT_ROUTES.includes(path)) {
        server.timeout(request, 0);
      }
      return handler(request);
    },
  });
  void handler.refresh().catch(() => console.error('Initial snapshot read failed; next request will retry'));
  return server;
}
if (import.meta.main) startServer();
