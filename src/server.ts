import { parseSnapshot, type Snapshot } from './snapshot';
import { readProject } from './github/project-reader';
import { readPRsAndCI } from './github/pr-reader';
import { buildOverview } from './overview';
import { ghRunner, withDeadline, READ_DEADLINE_MS, type Runner } from './github/client';
import { renderOverviewPage, renderErrorPage } from './ui/render';
import { STYLESHEET } from './ui/assets';
import { liveDemerzel, DEMERZEL_DEADLINE_MS, DEMERZEL_GRACE_MS, type DemerzelPanel, type DemerzelSource } from './demerzel';
export { DEMERZEL_DEADLINE_MS, DEMERZEL_GRACE_MS };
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
// source is given. It never throws, so a missing or failing Demerzel never fails
// the snapshot or the page. The deadline bounds the whole read as the page sees
// it, cleanup included: the read is aborted when only the grace period is left,
// which stops and reaps its commands, and the page waits at most until the
// deadline for that.
const UNAVAILABLE: DemerzelPanel = { kind: 'unavailable' };
const settleWithin = <T>(promise: Promise<T>, ms: number, fallback: T) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([promise, new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), ms); })]).finally(() => clearTimeout(timer));
};
export function createHandler(load: () => Promise<Snapshot> = collectSnapshot, clock: () => Date = () => new Date(),
  ui: { sample?: boolean; demerzel?: DemerzelSource; demerzelDeadlineMs?: number; demerzelGraceMs?: number } = {}) {
  let cached: Snapshot | undefined; let demerzel: DemerzelPanel | null = null; let pending: Promise<Snapshot> | undefined;
  // A Demerzel read that ignored its abort and is still running. While it runs,
  // no new read starts, so abandoned reads can never pile up.
  let running: Promise<unknown> | undefined;
  async function readDemerzelSafely(snapshot: Snapshot): Promise<DemerzelPanel | null> {
    const source = ui.demerzel;
    if (!source) return null;
    if (running) return UNAVAILABLE;
    const controller = new AbortController();
    let read: Promise<DemerzelPanel>;
    try { read = source(snapshot.ci.map(c => c.repository), controller.signal).catch(() => UNAVAILABLE); }
    catch { return UNAVAILABLE; }
    const tracked: Promise<unknown> = read.finally(() => { if (running === tracked) running = undefined; });
    running = tracked;
    const LATE = Symbol('late');
    const deadline = ui.demerzelDeadlineMs ?? DEMERZEL_DEADLINE_MS;
    const grace = Math.min(ui.demerzelGraceMs ?? DEMERZEL_GRACE_MS, deadline);
    const first = await settleWithin<DemerzelPanel | typeof LATE>(read, deadline - grace, LATE);
    if (first !== LATE) return first;
    controller.abort();
    await settleWithin(read, grace, UNAVAILABLE);
    return UNAVAILABLE;
  }
  async function refresh() {
    if (!pending) pending = (async () => {
      const snapshot = parseSnapshot(await load());
      const panel = await readDemerzelSafely(snapshot);
      cached = snapshot; demerzel = panel; return snapshot;
    })().catch(error => {
      // A failed read drops the cached snapshot, so the next request reads again
      // instead of serving numbers from before the failure as current.
      cached = undefined; demerzel = null; throw error;
    }).finally(() => { pending = undefined; });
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
