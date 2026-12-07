import { parseSnapshot, type Snapshot } from './snapshot';
import { readProject } from './github/project-reader';
import { readPRsAndCI } from './github/pr-reader';
import { buildOverview } from './overview';
import { ghRunner, withDeadline, READ_DEADLINE_MS, type Runner } from './github/client';
import { renderOverviewPage, renderErrorPage } from './ui/render';
import { STYLESHEET } from './ui/assets';
import { liveDemerzel, DEMERZEL_TIMEOUT_MS, type DemerzelPanel, type DemerzelSource } from './demerzel';
export async function collectSnapshot(runner: Runner = ghRunner, deadlineMs = READ_DEADLINE_MS): Promise<Snapshot> {
  runner = withDeadline(runner, deadlineMs);
  const project = await readProject(runner);
  const repos = await readPRsAndCI(project.repositories, runner);
  return parseSnapshot({ readAt: new Date().toISOString(), items: project.items, statusUpdates: project.statusUpdates, ...repos });
}
export function assertLoopback(host: string) {
  if (!['127.0.0.1','::1','localhost'].includes(host)) throw new Error('Only loopback hosts are allowed');
}
const SNAPSHOT_ROUTES = ['/', '/api/snapshot', '/api/projections', '/api/refresh'];
// The overview page runs no script; this policy also blocks any injected one.
const HTML_POLICY = "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
// The Demerzel panel (U7) is read with the snapshot, after it, and only when a
// source is given. It is bounded by its own short timeout and never throws, so a
// missing or failing Demerzel never fails the snapshot or the page.
// The deadline also covers the source as a whole, beyond each command's own timeout.
export const DEMERZEL_DEADLINE_MS = DEMERZEL_TIMEOUT_MS + 1_000;
async function readDemerzelSafely(source: DemerzelSource | undefined, snapshot: Snapshot, deadlineMs: number): Promise<DemerzelPanel | null> {
  if (!source) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<DemerzelPanel>(resolve => { timer = setTimeout(() => resolve({ kind: 'unavailable' }), deadlineMs); });
  try {
    return await Promise.race([source(snapshot.ci.map(c => c.repository)), late]);
  } catch {
    return { kind: 'unavailable' };
  } finally { clearTimeout(timer); }
}
export function createHandler(load: () => Promise<Snapshot> = collectSnapshot, clock: () => Date = () => new Date(),
  ui: { sample?: boolean; demerzel?: DemerzelSource; demerzelDeadlineMs?: number } = {}) {
  let cached: Snapshot | undefined; let demerzel: DemerzelPanel | null = null; let pending: Promise<Snapshot> | undefined;
  async function refresh() {
    if (!pending) pending = (async () => {
      const snapshot = parseSnapshot(await load());
      const panel = await readDemerzelSafely(ui.demerzel, snapshot, ui.demerzelDeadlineMs ?? DEMERZEL_DEADLINE_MS);
      cached = snapshot; demerzel = panel; return snapshot;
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
      const explicit = url.pathname === '/api/refresh' || (page && url.searchParams.get('refresh') === '1');
      if (!cached || explicit) await refresh();
      if (page) {
        const now = clock();
        return html(renderOverviewPage(buildOverview(cached!, now, demerzel), { now, sample: ui.sample ?? false,
          filters: { repository: url.searchParams.get('repository'), frente: url.searchParams.get('frente') } }));
      }
      return json(url.pathname === '/api/projections' ? buildOverview(cached!, clock(), demerzel) : cached);
    } catch {
      return page ? html(renderErrorPage(), 502) : json({ error: 'Snapshot read failed; retry refresh' },502);
    }
  }, { refresh });
}
// demerzel defaults to the live read of `demerzel status --all --json`; null turns the panel off.
export function startServer(options: { host?: string; port?: number; idleTimeout?: number; load?: () => Promise<Snapshot>; sample?: boolean;
  demerzel?: DemerzelSource | null } = {}) {
  const host = options.host ?? '127.0.0.1'; assertLoopback(host);
  const demerzel = options.demerzel === undefined ? liveDemerzel : options.demerzel ?? undefined;
  const handler = createHandler(options.load, undefined, { sample: options.sample, demerzel });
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
