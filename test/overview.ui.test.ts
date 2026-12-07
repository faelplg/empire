import { test, expect } from 'bun:test';
import { buildOverview } from '../src/overview';
import { parseSnapshot, type Snapshot, type PullRequest } from '../src/snapshot';
import { renderOverviewPage } from '../src/ui/render';
import { createHandler, startServer } from '../src/server';
import raw from '../fixtures/snapshot.json';
import expected from '../fixtures/projections.json';

const snapshot = parseSnapshot(structuredClone(raw));
const now = new Date(expected.now);
const page = (s: Snapshot = snapshot, options: Parameters<typeof renderOverviewPage>[1] = {}) =>
  renderOverviewPage(buildOverview(s, now), { now, ...options });
const text = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
const pr = (number: number, extra: Partial<PullRequest> = {}): PullRequest => ({
  repository: 'faelplg/radiant', number, title: `PR ${number}`, url: `https://github.com/faelplg/radiant/pull/${number}`,
  createdAt: `2026-12-0${number}T00:00:00Z`, isDraft: false, openThreads: 1, resolvedThreads: 2, checkState: 'SUCCESS', ...extra,
});
const waitingOf = (html: string) => {
  const start = html.indexOf('id="module-waiting"'); return html.slice(start, html.indexOf('</section>', start));
};

test('Waiting on Rafael says "N of 3 PRs" as text for 0, 2 and 3, oldest first, drafts counted', () => {
  const zero = waitingOf(page({ ...snapshot, prs: [] }));
  expect(text(zero)).toContain('0 of 3 PRs');
  expect(text(zero)).toContain('Nothing waiting.');
  expect(zero).toContain('status--ok');
  const two = waitingOf(page({ ...snapshot, prs: [pr(3), pr(2, { openThreads: 4, checkState: 'FAILURE' })] }));
  expect(text(two)).toContain('2 of 3 PRs');
  expect(two.indexOf('/pull/2"')).toBeLessThan(two.indexOf('/pull/3"'));
  expect(text(two)).toContain('radiant#2 PR 2');
  expect(text(two)).toContain('3 days waiting · 4 open threads · checks failure');
  expect(text(waitingOf(page({ ...snapshot, prs: [pr(1), pr(2), pr(3)] })))).toContain('3 of 3 PRs');
  // Drafts count toward the cap: the fixture has one ready PR and one draft.
  const fixture = waitingOf(page());
  expect(text(fixture)).toContain('2 of 3 PRs');
  expect(text(fixture)).toContain('Including 1 draft.');
  expect(text(fixture)).toMatch(/days waiting · draft ·/);
  const over = waitingOf(page({ ...snapshot, prs: [pr(1), pr(2), pr(3), pr(4)] }));
  expect(text(over)).toContain('4 of 3 PRs');
  expect(text(over)).toContain('Over the cap by 1.');
  expect(text(over)).toContain('Open all 4 PRs on GitHub');
  // The search is scoped to the repositories the snapshot reads, never the whole owner.
  const repos = snapshot.ci.map(c => c.repository);
  expect(over).toContain(`href="https://github.com/pulls?q=${encodeURIComponent(['is:open is:pr', ...repos.map(r => `repo:${r}`)].join(' '))}"`);
  expect(over).not.toContain('user%3A');
});

test('escapes every dynamic string and drops non-http links', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const s: Snapshot = { ...snapshot,
    items: snapshot.items.map(i => ({ ...i, title: evil, repository: `faelplg/${evil}`, frente: evil,
      milestone: i.milestone && { ...i.milestone, title: evil } })),
    prs: [pr(1, { title: evil, url: 'javascript:alert(1)', checkState: evil })],
  };
  const html = page(s);
  expect(html).not.toContain('<img');
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(html).not.toContain('javascript:');
});

test('sample marker appears only when asked', () => {
  expect(text(page(snapshot, { sample: true }))).toContain('Sample data');
  expect(page()).not.toContain('Sample data');
});

const req = (path: string, method = 'GET') => new Request(`http://127.0.0.1${path}`, { method });
test('routes: / is HTML, the stylesheet is CSS, writes are 405, a failed read is a 502 page with retry', async () => {
  let calls = 0;
  const handle = createHandler(async () => { calls++; return snapshot; }, () => now);
  const home = await handle(req('/'));
  expect(home.status).toBe(200);
  expect(home.headers.get('Content-Type')).toStartWith('text/html');
  expect(home.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
  expect(await home.text()).toContain('2 of 3 PRs');
  const css = await handle(req('/assets/empire.css'));
  expect(css.status).toBe(200);
  expect(css.headers.get('Content-Type')).toStartWith('text/css');
  expect(await css.text()).toContain('.status--attention .glyph');
  expect(await (await handle(req('/', 'HEAD'))).text()).toBe('');
  for (const path of ['/', '/assets/empire.css']) for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    expect((await handle(req(path, method))).status).toBe(405);
  }
  expect(calls).toBe(1);
  await handle(req('/?refresh=1')); expect(calls).toBe(2);
  // Query strings other than refresh do not read again (the filters are gone).
  await handle(req('/?repository=faelplg/radiant')); expect(calls).toBe(2);

  const failing = createHandler(async () => { throw new Error('private upstream detail'); });
  const error = await failing(req('/'));
  expect(error.status).toBe(502);
  expect(error.headers.get('Content-Type')).toStartWith('text/html');
  const body = await error.text();
  expect(body).toContain('<a href="/?refresh=1">Retry</a>');
  expect(body).not.toContain('private upstream detail');
  // Every module is nodata on the error page: no number from before the failure.
  expect(body).toContain('PR read failed');
  expect(body.slice(body.indexOf('<main')).replace(/<svg[\s\S]*?<\/svg>|<[^>]+>/g, '')).not.toMatch(/\d/);
});

test('a failed refresh after a good read shows the error page, not stale or partial data', async () => {
  let calls = 0;
  const handle = createHandler(async () => { if (++calls > 1) throw new Error('down'); return snapshot; });
  expect((await handle(req('/'))).status).toBe(200);
  const failed = await handle(req('/?refresh=1'));
  expect(failed.status).toBe(502);
  expect(await failed.text()).not.toContain('2 of 3 PRs');
});

test('real loopback server serves the overview and stylesheet', async () => {
  const server = startServer({ port: 0, load: async () => snapshot, demerzel: null });
  try {
    const base = `http://127.0.0.1:${server.port}`;
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toContain('<link rel="stylesheet" href="/assets/empire.css">');
    expect((await fetch(`${base}/assets/empire.css`)).headers.get('Content-Type')).toStartWith('text/css');
  } finally { server.stop(true); }
});
