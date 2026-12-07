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
const section = (html: string, cls: string) => {
  const start = html.indexOf(`<section class="${cls}"`); return html.slice(start, html.indexOf('</section>', start));
};
const bandOf = (html: string) => html.slice(html.indexOf('<header class="band"'), html.indexOf('</header>'));
const column = (html: string, id: string) => {
  const start = html.indexOf(`aria-labelledby="column-${id}"`); return html.slice(start, html.indexOf('</section>', start));
};

test('band says "Waiting on Rafael: N of 3 PRs" as text for 0, 2 and 3, with the oldest PR and drafts', () => {
  const zero = bandOf(page({ ...snapshot, prs: [] }));
  expect(text(zero)).toContain('Waiting on Rafael: 0 of 3 PRs');
  expect(text(zero)).toContain('Nothing waiting.');
  expect(zero).not.toContain('draft');

  const two = bandOf(page({ ...snapshot, prs: [pr(3), pr(2, { openThreads: 4, resolvedThreads: 1, checkState: 'FAILURE' })] }));
  expect(text(two)).toContain('Waiting on Rafael: 2 of 3 PRs');
  expect(two).toContain('href="https://github.com/faelplg/radiant/pull/2"');
  expect(text(two)).toContain('radiant#2');
  expect(text(two)).toContain('3 days waiting');
  expect(text(two)).toContain('4 open / 1 resolved review threads');
  expect(text(two)).toContain('checks failure');

  const three = bandOf(page({ ...snapshot, prs: [pr(1), pr(2), pr(3)] }));
  expect(text(three)).toContain('Waiting on Rafael: 3 of 3 PRs');

  const fixture = bandOf(page());
  // Drafts count toward the cap: the fixture has one ready PR and one draft.
  expect(text(fixture)).toContain('Waiting on Rafael: 2 of 3 PRs');
  expect(text(fixture)).toContain('including 1 draft');
  expect(text(fixture)).not.toContain('+1 draft');
  expect(text(fixture)).toContain('architecture-systems#7');
  // The count is text; the meter is only decoration hidden from assistive technology.
  expect(fixture).toMatch(/<strong id="band-title">Waiting on Rafael: 2 of 3 PRs<\/strong>/);
  // Two ready PRs plus one draft fill the cap; an older draft is the oldest and says so.
  const withDraft = bandOf(page({ ...snapshot, prs: [pr(2), pr(3), pr(1, { isDraft: true })] }));
  expect(text(withDraft)).toContain('Waiting on Rafael: 3 of 3 PRs');
  expect(text(withDraft)).toContain('including 1 draft');
  expect(text(withDraft)).toContain('radiant#1');
  expect(text(withDraft)).toMatch(/waiting draft /);
  expect(fixture).toMatch(/class="meter" aria-hidden="true"/);
});

test('band is the first landmark and milestones at risk come before the columns', () => {
  const html = page();
  const body = html.slice(html.indexOf('<body>'));
  expect(body.indexOf('<header class="band"')).toBeLessThan(body.indexOf('<main'));
  const risk = html.indexOf('id="risk-title"');
  expect(risk).toBeGreaterThan(0);
  for (const id of ['now', 'next', 'later']) expect(risk).toBeLessThan(html.indexOf(`id="column-${id}"`));
  const milestone = section(html, 'risk');
  expect(text(milestone)).toContain('radiant v1.0');
  // Fixture: Target 2026-12-11 (end of day, Sao Paulo) and dueOn 2026-12-11T00:00Z; the dueOn is earlier.
  const facts = text(/<p class="milestone__facts">[\s\S]*?<\/p>/.exec(milestone)![0]);
  expect(facts).toContain('Target 2026-12-11');
  expect(facts).not.toContain('Target');
  expect(text(milestone)).toContain('At risk');
  expect(milestone).toContain('data-shape="risk"');
  // The project status lives in its banner, never on a milestone card.
  expect(text(milestone)).not.toMatch(/Project-level update|Project status|AT_RISK|Off track/);
  expect(body.indexOf('<div class="project-status"')).toBeLessThan(body.indexOf('<header class="band"'));
  // Every milestone card carries the read time, including a second milestone.
  const two = { ...snapshot, items: [...snapshot.items, { ...snapshot.items[0]!, id: 'm2', repository: 'faelplg/empire',
    url: 'https://github.com/faelplg/empire/issues/9', milestone: { title: 'empire v0.1', dueOn: null } }] };
  const cards = section(page(two), 'risk').split('<li class="milestone">').slice(1);
  expect(cards).toHaveLength(2);
  for (const card of cards) expect(card).toContain('<span class="milestone__read">read at 15:00</span>');
});

test('milestone date is labelled by its real source: Target or dueOn', () => {
  const base = snapshot.items[0]!;
  const card = (title: string, target: string | null, dueOn: string | null) => ({ ...base, id: title, title,
    url: `https://github.com/faelplg/radiant/issues/${title.length}`, target, milestone: { title, dueOn } });
  const s: Snapshot = { ...snapshot, items: [
    card('only-due', null, '2026-12-08T00:00:00Z'),
    card('only-target', '2026-12-09', null),
    card('target-first', '2026-12-07', '2026-12-10T00:00:00Z'),
    card('due-first', '2026-12-10', '2026-12-06T00:00:00Z'),
  ] };
  // Only the date line; the reasons list names every date with its own source.
  const cards = new Map(section(page(s), 'risk').split('<li class="milestone">').slice(1)
    .map(c => [/class="milestone__title">([^<]+)</.exec(c)![1]!, text(/<p class="milestone__facts">[\s\S]*?<\/p>/.exec(c)![0])]));
  expect(cards.size).toBe(4);
  expect(cards.get('only-due')).toContain('dueOn 2026-12-08');
  expect(cards.get('only-due')).not.toContain('Target 2026-12-08');
  expect(cards.get('only-target')).toContain('Target 2026-12-09');
  expect(cards.get('only-target')).not.toContain('dueOn');
  expect(cards.get('target-first')).toContain('Target 2026-12-07');
  expect(cards.get('target-first')).not.toMatch(/dueOn 2026-12-07|Target 2026-12-10/);
  expect(cards.get('due-first')).toContain('dueOn 2026-12-06');
  expect(cards.get('due-first')).not.toContain('Target');
});

test('an undated milestone is not at risk through the project update', () => {
  const s: Snapshot = { ...snapshot, items: [{ ...snapshot.items[0]!, target: null, milestone: { title: 'undated', dueOn: null } }] };
  const html = text(section(page(s), 'risk'));
  expect(html).toContain('No milestone at risk.');
  expect(html).not.toContain('undated');
  expect(html).not.toContain('Date not set');
});

const banners = (html: string) => html.split('<div class="project-status"').length - 1;
const update = (status: 'AT_RISK' | 'OFF_TRACK' | 'ON_TRACK') => ({ ...snapshot.statusUpdates[0]!, status });
const far = (s: Snapshot): Snapshot => ({ ...s, items: s.items.map(i => ({ ...i, target: i.target ? '2027-06-30' : null,
  milestone: i.milestone ? { ...i.milestone, dueOn: i.milestone.dueOn ? '2027-06-30T00:00:00Z' : null } : null })) });

test('an AT_RISK project with only far milestones shows the banner once and no milestone card', () => {
  const html = page(far({ ...snapshot, statusUpdates: [update('AT_RISK')] }));
  expect(banners(html)).toBe(1);
  const banner = html.slice(html.indexOf('<div class="project-status"'), html.indexOf('<header class="band"'));
  expect(text(banner)).toContain('Project status: At risk');
  expect(banner).toContain('data-shape="risk"');
  expect(html.split('Project status: At risk').length - 1).toBe(1);
  const risk = section(html, 'risk');
  expect(risk).not.toContain('<li class="milestone">');
  expect(text(risk)).toContain('No milestone at risk.');
  expect(text(risk)).not.toMatch(/At risk|AT_RISK|Project/);
  // The waiting band keeps its text and stays the first landmark.
  expect(text(bandOf(html))).toContain('Waiting on Rafael: 2 of 3 PRs');
  expect(html.indexOf('<header class="band"')).toBeLessThan(html.indexOf('<main'));
});

test('a milestone with a tight Target or dueOn is still at risk with its date reason', () => {
  for (const statusUpdates of [[update('ON_TRACK')], [update('AT_RISK')], []]) {
    const s = far({ ...snapshot, statusUpdates });
    const tight: Snapshot = { ...s, items: [...s.items,
      { ...snapshot.items[0]!, id: 'tight-target', title: 'tight target', url: 'https://github.com/faelplg/empire/issues/40',
        target: '2026-12-08', milestone: { title: 'target soon', dueOn: null } },
      { ...snapshot.items[0]!, id: 'tight-due', title: 'tight due', url: 'https://github.com/faelplg/empire/issues/41',
        target: null, milestone: { title: 'due soon', dueOn: '2026-12-09T00:00:00Z' } }] };
    const cards = section(page(tight), 'risk').split('<li class="milestone">').slice(1).map(text);
    expect(cards).toHaveLength(2);
    expect(cards.find(c => c.includes('target soon'))).toMatch(/Target 2026-12-08.*due within 7 days/);
    expect(cards.find(c => c.includes('due soon'))).toMatch(/dueOn 2026-12-09.*due within 7 days/);
  }
});

test('OFF_TRACK shows the banner once; ON_TRACK and no update show no risk banner and no status word', () => {
  const off = page({ ...snapshot, statusUpdates: [update('OFF_TRACK')] });
  expect(banners(off)).toBe(1);
  expect(text(off).split('Project status: Off track').length - 1).toBe(1);
  expect(text(section(off, 'risk'))).not.toMatch(/Off track|OFF_TRACK/);
  for (const statusUpdates of [[update('ON_TRACK')], []]) {
    const html = page({ ...snapshot, statusUpdates });
    expect(banners(html)).toBe(0);
    expect(html).not.toMatch(/Project status:|ON_TRACK|AT_RISK|OFF_TRACK|on track|off track/i);
  }
  // Only the latest update counts: an older AT_RISK under a newer ON_TRACK shows nothing.
  const newer = page({ ...snapshot, statusUpdates: [update('AT_RISK'), { ...update('ON_TRACK'), createdAt: '2026-12-05T12:00:00Z' }] });
  expect(banners(newer)).toBe(0);
});

test('the latest project update date is its Brasilia day, while deadlines keep the date they were set to', () => {
  // 01:30 UTC on Dec 5 is still Dec 4 in Brasilia (UTC-3); 03:30 UTC is Dec 5 in both.
  const at = (createdAt: string) => {
    const html = page(far({ ...snapshot, statusUpdates: [{ ...update('AT_RISK'), createdAt }] }));
    return text(html.slice(html.indexOf('<div class="project-status"'), html.indexOf('<header class="band"')));
  };
  expect(at('2026-12-05T01:30:00Z')).toContain('latest project update 2026-12-04');
  expect(at('2026-12-05T02:59:59Z')).toContain('latest project update 2026-12-04');
  expect(at('2026-12-05T03:00:00Z')).toContain('latest project update 2026-12-05');
  expect(at('2026-12-04T23:30:00-03:00')).toContain('latest project update 2026-12-04');
  // A milestone dueOn arrives as a midnight UTC timestamp; its picked date is kept.
  const s = structuredClone(snapshot);
  for (const item of s.items) item.target = null;
  const facts = section(page(s), 'risk');
  expect(text(facts)).toContain('dueOn 2026-12-11');
});

test('a milestone without a status update read never invents a project status', () => {
  const html = section(page({ ...snapshot, statusUpdates: [] }), 'risk');
  expect(text(html)).toContain('no project status update read');
  expect(html).not.toMatch(/ON_TRACK|AT_RISK|OFF_TRACK|on track|off track/i);
});

test('each row has project, linked title, state word and glyph, and read-at text', () => {
  const html = page();
  const rows = [...html.matchAll(/<li class="row">([\s\S]*?)<\/li>/g)].map(m => m[1]!);
  expect(rows).toHaveLength(5);
  for (const row of rows) {
    expect(row).toContain('class="row__project">radiant<');
    expect(row).toMatch(/<a href="https:\/\/github\.com\/faelplg\/radiant\/issues\/\d+">Recorded board item<\/a>/);
    expect(row).toContain('read at 15:00');
    // State word plus glyph on every row, in every column.
    expect(row).toMatch(/<span class="state state--[\w-]+"><svg class="glyph"[^>]*aria-hidden="true"[^>]*>[\s\S]+?<\/svg><span class="state__word">[^<]+<\/span>/);
  }
  // Now: stuck "Em andamento" and "Em review" (7 days or more) show Stuck with days as text.
  const now = column(html, 'now');
  expect(text(now).match(/Stuck 21 days/g)).toHaveLength(2);
  expect(now).toContain('data-shape="stuck"');
  expect(text(column(html, 'next'))).toContain('Stuck 21 days');
  // A recent Status change on Em review shows In review with its glyph.
  const review = page({ ...snapshot, items: snapshot.items.map(i => i.id === '1' ? { ...i, status_changed_at: '2026-12-01T12:00:00Z' } : i) });
  expect(text(column(review, 'now'))).toContain('In review');
  expect(column(review, 'now')).toContain('data-shape="review"');
  // Without staleness, Em andamento is In progress with its glyph.
  const fresh = page({ ...snapshot, items: snapshot.items.map(i => ({ ...i, status_changed_at: '2026-12-05T12:00:00Z' })) });
  expect(text(column(fresh, 'now'))).toContain('In progress');
  expect(column(fresh, 'now')).toContain('data-shape="progress"');
  expect(text(html)).toContain('(Brasilia time)');
});

test('rows with no delivery state show the neutral queue marker and their status word in every column', () => {
  const fresh = page({ ...snapshot, items: snapshot.items.map(i => ({ ...i, status_changed_at: '2026-12-05T12:00:00Z' })) });
  const rowsOf = (html: string) => [...html.matchAll(/<li class="row">([\s\S]*?)<\/li>/g)].map(m => m[1]!);
  const next = rowsOf(column(fresh, 'next'));
  const later = rowsOf(column(fresh, 'later'));
  expect(next).toHaveLength(1); expect(later).toHaveLength(2);
  const queued = (row: string, word: string) => {
    expect(row).toContain('data-shape="queue"');
    expect(row).toContain(`<span class="state__word">${word}</span>`);
  };
  queued(next[0]!, 'Next');
  queued(later.find(r => r.includes('/issues/4"'))!, 'Backlog');
  queued(later.find(r => r.includes('/issues/5"'))!, 'No status');
  for (const id of ['now', 'next', 'later']) for (const row of rowsOf(column(fresh, id))) expect(row).toMatch(/<svg class="glyph"/);
  // The legend keeps the 7 states and explains the marker.
  const legend = fresh.slice(fresh.indexOf('<ul class="legend">'), fresh.indexOf('</ul>', fresh.indexOf('<ul class="legend">')));
  expect([...legend.matchAll(/<li>/g)]).toHaveLength(7);
  expect(legend).not.toContain('data-shape="queue"');
  expect(text(fresh)).toContain('Next, Backlog, No status: queue marker, not a delivery state');
});

test('Later column holds other open items and excludes closed items', () => {
  const later = column(page(), 'later');
  expect(later).toContain('/issues/4"');
  expect(later).toContain('/issues/5"');
  expect(text(later)).toContain('No status');
  expect(later).not.toContain('/issues/6"');
  const closedEmpty = { ...snapshot, items: snapshot.items.map(i => i.id === '5' ? { ...i, status: null } : i) };
  expect(column(page(closedEmpty), 'later')).not.toContain('/issues/6"');
});

test('health panel: CI word, glyph and run link; "source not confirmed" text on unavailable CI and bot routines; no Demerzel', () => {
  const html = page();
  const aside = html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
  const rows = [...aside.matchAll(/<li class="health__row">([\s\S]*?)<\/li>/g)].map(m => m[1]!);
  const passing = rows.find(r => r.includes('faelplg.github.io'))!;
  expect(passing).toContain('href="https://github.com/faelplg/faelplg.github.io/actions/runs/1"');
  expect(text(passing)).toContain('Passing');
  expect(passing).toContain('data-shape="done"');
  expect(passing).not.toContain('source not confirmed');
  const unavailable = rows.find(r => r.includes('empire'))!;
  expect(text(unavailable)).toContain('unavailable');
  expect(text(unavailable)).toContain('source not confirmed');
  const bots = rows.find(r => r.includes('Bot routines'))!;
  expect(text(bots).trim()).toBe('Bot routines source not confirmed');
  expect(html).not.toMatch(/demerzel/i);
  expect(() => page({ ...snapshot, ci: [] })).not.toThrow();
});

const healthRows = (html: string) => [...html.slice(html.indexOf('<aside')).matchAll(/<li class="health__row">([\s\S]*?)<\/li>/g)].map(m => m[1]!);
const ciRow = (ci: Snapshot['ci'][number]) => healthRows(page({ ...snapshot, ci: [ci] }))[0]!;
const run = (conclusion: string | null, defaultBranch: string | null = 'master', status = 'completed'): Snapshot['ci'][number] => ({
  repository: 'faelplg/faelplg.github.io', defaultBranch, conclusion, status,
  url: defaultBranch ? 'https://github.com/faelplg/faelplg.github.io/actions/runs/1' : null,
});

test('CI red names the real default branch from the reader, never a guessed main', () => {
  const master = ciRow(run('failure', 'master'));
  expect(text(master)).toContain('CI red on master');
  expect(text(master)).not.toMatch(/\bmain\b/);
  expect(master).toContain('data-shape="ci-red"');
  expect(text(ciRow({ ...run('failure', 'main'), repository: 'faelplg/empire' }))).toContain('CI red on main');
  // The legend has no branch to name, so it stays branch-neutral.
  const html = page();
  const legend = html.slice(html.indexOf('<ul class="legend">'), html.indexOf('</ul>', html.indexOf('<ul class="legend">')));
  expect(text(legend)).toContain('CI red');
  expect(legend).not.toMatch(/CI red on/);
});

test('failure, timed_out, cancelled and startup_failure are CI red; action_required, skipped, stale and neutral are not', () => {
  for (const conclusion of ['failure', 'timed_out', 'cancelled', 'startup_failure']) {
    const row = ciRow(run(conclusion));
    expect(row, conclusion).toContain('data-shape="ci-red"');
    expect(text(row), conclusion).toContain('CI red on master');
  }
  for (const conclusion of ['action_required', 'skipped', 'stale', 'neutral']) {
    const row = ciRow(run(conclusion));
    expect(row, conclusion).not.toContain('data-shape="ci-red"');
    expect(text(row), conclusion).not.toContain('CI red');
    expect(text(row), conclusion).toContain(conclusion.replaceAll('_', ' '));
  }
  const passing = ciRow(run('success'));
  expect(passing).toContain('data-shape="done"');
  expect(text(passing)).toContain('Passing');
  // A failed default_branch lookup or Actions call is "unavailable" with the badge, never CI red.
  for (const failed of [run(null, null, 'unavailable'), run(null, 'master', 'unavailable')]) {
    const row = ciRow(failed);
    expect(text(row)).toContain('unavailable');
    expect(text(row)).toContain('source not confirmed');
    expect(row).not.toContain('data-shape="ci-red"');
    expect(text(row)).not.toContain('CI red');
  }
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

test('repository and frente filters change rows, never the band; unknown values are ignored', () => {
  const s: Snapshot = { ...snapshot, items: [...snapshot.items,
    { ...snapshot.items[0]!, id: 'x', repository: 'faelplg/empire', url: 'https://github.com/faelplg/empire/issues/2', number: 2, frente: 'Lab' }] };
  const all = page(s);
  const radiant = page(s, { filters: { repository: 'faelplg/radiant' } });
  const lab = page(s, { filters: { frente: 'Lab' } });
  const rows = (html: string) => [...html.matchAll(/<li class="row">/g)].length;
  expect(rows(all)).toBe(6); expect(rows(radiant)).toBe(5); expect(rows(lab)).toBe(1);
  expect(column(lab, 'now')).toContain('/empire/issues/2"');
  expect(bandOf(radiant)).toBe(bandOf(all));
  expect(section(radiant, 'risk')).toBe(section(all, 'risk'));
  expect(radiant).toContain('<option value="faelplg/radiant" selected>radiant</option>');
  expect(page(s, { filters: { repository: 'faelplg/nope' } })).toBe(all);
  expect(all).toMatch(/<form class="filters" method="get" action="\/">/);
  expect(all).toContain('<label for="filter-repository">Repository</label>');
  expect(all).toContain('<label for="filter-frente">Frente</label>');
  expect(all).toContain('href="/?refresh=1"');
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
  expect(await home.text()).toContain('Waiting on Rafael: 2 of 3 PRs');
  const css = await handle(req('/assets/empire.css'));
  expect(css.status).toBe(200);
  expect(css.headers.get('Content-Type')).toStartWith('text/css');
  expect(await css.text()).toContain('--empire-state-waiting');
  expect(await (await handle(req('/', 'HEAD'))).text()).toBe('');
  for (const path of ['/', '/assets/empire.css']) for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    expect((await handle(req(path, method))).status).toBe(405);
  }
  expect(calls).toBe(1);
  await handle(req('/?refresh=1')); expect(calls).toBe(2);
  await handle(req('/?repository=faelplg/radiant')); expect(calls).toBe(2);

  const failing = createHandler(async () => { throw new Error('private upstream detail'); });
  const error = await failing(req('/'));
  expect(error.status).toBe(502);
  expect(error.headers.get('Content-Type')).toStartWith('text/html');
  const body = await error.text();
  expect(body).toContain('<a href="/?refresh=1">Retry</a>');
  expect(body).not.toContain('private upstream detail');
  expect(body).not.toContain('Waiting on Rafael');
});

test('a failed refresh after a good read shows the error page, not stale or partial data', async () => {
  let calls = 0;
  const handle = createHandler(async () => { if (++calls > 1) throw new Error('down'); return snapshot; });
  expect((await handle(req('/'))).status).toBe(200);
  const failed = await handle(req('/?refresh=1'));
  expect(failed.status).toBe(502);
  expect(await failed.text()).not.toContain('Waiting on Rafael');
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
