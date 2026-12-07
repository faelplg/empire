// Stuck work module (issue #3, AC2 to AC4), moved into the issue #10 module grid:
// 7-day rule, cap of 3, glyph plus word, one open-in-source link, nodata with no
// stale number, no invented holder.
import { test, expect } from 'bun:test';
import { buildOverview, BOARD_URL } from '../src/overview';
import { parseSnapshot, type Snapshot, type BoardItem } from '../src/snapshot';
import { renderOverviewPage } from '../src/ui/render';
import { MODULE_CAP as STUCK_CAP } from '../src/modules';
import { createHandler } from '../src/server';
import raw from '../fixtures/snapshot.json';
import expected from '../fixtures/projections.json';

const snapshot = parseSnapshot(structuredClone(raw));
const now = new Date(expected.now);
const DAY = 86_400_000;
const render = (s: Snapshot = snapshot, options: Parameters<typeof renderOverviewPage>[1] = {}) =>
  renderOverviewPage(buildOverview(s, now), { now, ...options });
const text = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const moduleOf = (html: string) => {
  const start = html.lastIndexOf('<section', html.indexOf('id="module-stuck"'));
  expect(start).toBeGreaterThanOrEqual(0);
  return html.slice(start, html.indexOf('</section>', start));
};
const links = (html: string) => [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g)].map(m => ({ href: m[1]!, text: m[2]! }));
const item = (id: string, days: number, extra: Partial<BoardItem> = {}): BoardItem => ({
  ...snapshot.items[0]!, id, number: Number(id), title: `Item ${id}`, url: `https://github.com/faelplg/radiant/issues/${id}`,
  status_changed_at: new Date(now.getTime() - days * DAY).toISOString(), ...extra,
});
// The other sections that must stay intact whatever the module shows.
const intact = (html: string) => {
  for (const id of ['waiting', 'risk', 'ci']) expect(html).toContain(`id="module-${id}"`);
  expect(html).toContain('class="answers"');
};
const items = (module: string) => [...module.matchAll(/<li class="module__item">([\s\S]*?)<\/li>/g)].map(m => m[1]!);

test('fixture: status glyph and word, headline, items as a labelled ordered list, days waiting in text, read time', () => {
  const module = moduleOf(render());
  expect(module).toContain('>Stuck work</h2>');
  expect(module).toMatch(/<span class="status status--blocked"><svg[^>]*aria-hidden="true"[^>]*data-shape="blocked"[\s\S]*?<\/svg><span class="status__word">Blocked<\/span>/);
  expect(module).toContain('<p class="module__headline">3 items stuck</p>');
  expect(module).toContain('<ol class="module__items" aria-label="Stuck work, worst first">');
  expect(text(module)).toContain('read at 15:00');
  expect(text(module)).toContain('No Status change for 7 days or more, oldest first.');
  const rows = items(module);
  expect(rows).toHaveLength(3);
  for (const [i, row] of rows.entries()) {
    expect(row).toContain(`<a class="module__label" href="https://github.com/faelplg/radiant/issues/${i + 1}">Recorded board item</a>`);
    expect(text(row)).toContain(`radiant#${i + 1} · 21 days waiting`);
  }
  // The board status stays as a word in the meta line.
  expect(rows.map(r => /waiting · ([^<]+)<\/span>/.exec(r)![1])).toEqual(['In progress', 'In review', 'Next']);
  // AC3: no holder is invented.
  expect(module).not.toMatch(/holder|holds|assignee/i);
});

test('at most 3 items, oldest first; one open link with the count when items were cut', () => {
  const s = { ...snapshot, items: [item('1', 8), item('2', 30, { status: 'Em review' }), item('3', 7, { status: 'Próximo' }),
    item('4', 12), item('5', 9), item('6', 15), item('7', 40), item('8', 10), item('9', 11)] };
  const module = moduleOf(render(s));
  expect(module).toContain('<p class="module__headline">9 items stuck</p>');
  const shown = items(module);
  expect(shown).toHaveLength(STUCK_CAP);
  expect(shown.map(r => /Item (\d+)/.exec(r)![1])).toEqual(['7', '2', '6']);
  expect(shown.map(r => /(\d+) days waiting/.exec(text(r))![1])).toEqual(['40', '30', '15']);
  const board = links(module).filter(l => l.href === BOARD_URL);
  expect(board).toEqual([{ href: BOARD_URL, text: 'Open all 9 on the board' }]);
  // Exactly one link that is not an item link.
  expect(links(module).filter(l => !l.href.includes('/issues/'))).toHaveLength(1);
});

test('exactly 3 or 1 stuck: no count in the open link, and the headline is singular for one', () => {
  const three = moduleOf(render({ ...snapshot, items: [item('1', 8), item('2', 9), item('3', 10)] }));
  expect(links(three).filter(l => l.href === BOARD_URL)).toEqual([{ href: BOARD_URL, text: 'Open the board' }]);
  const one = moduleOf(render({ ...snapshot, items: [item('1', 8)] }));
  expect(one).toContain('<p class="module__headline">1 item stuck</p>');
  expect(text(one)).toContain('8 days waiting');
  expect(text(moduleOf(render({ ...snapshot, items: [item('1', 7)] })))).toContain('7 days waiting');
});

test('nothing stuck: Ok glyph and word, a clear headline, no list, still one open link', () => {
  for (const s of [{ ...snapshot, items: [] }, { ...snapshot, items: snapshot.items.map(i => ({ ...i, status_changed_at: null })) },
    { ...snapshot, items: [item('1', 6), item('2', 30, { status: 'Backlog' }), item('3', 30, { status: null }), item('4', 30, { state: 'CLOSED', status: 'Pronto' })] }]) {
    const html = render(s);
    const module = moduleOf(html);
    expect(module).toMatch(/<span class="status status--ok"><svg[^>]*data-shape="ok"[\s\S]*?<\/svg><span class="status__word">Ok<\/span>/);
    expect(module).toContain('<p class="module__headline">Nothing stuck</p>');
    expect(module).not.toContain('<ol');
    expect(links(module)).toEqual([{ href: BOARD_URL, text: 'Open the board' }]);
    intact(html);
  }
});

test('nodata: dashed glyph and word, the headline says the read failed, no number, other modules intact', () => {
  const model = buildOverview(snapshot, now);
  const html = renderOverviewPage({ ...model, stuckWork: { status: 'nodata' } }, { now });
  const module = moduleOf(html);
  expect(module).toMatch(/<span class="status status--nodata"><svg[^>]*aria-hidden="true"[^>]*data-shape="nodata"[\s\S]*?<\/svg><span class="status__word">No data<\/span>/);
  expect(text(module)).toContain('Board read failed, stuck work unknown');
  expect(text(module)).not.toMatch(/\d/);
  expect(module).not.toContain('<ol');
  expect(links(module)).toEqual([{ href: BOARD_URL, text: 'Open the board' }]);
  intact(html);
});

const req = (path: string) => new Request(`http://127.0.0.1${path}`);
test('the page still renders 200 with items lacking status_changed_at or with no items', async () => {
  // Empty board, explicit null, and the field left out of the JSON entirely.
  const omitted = snapshot.items.map(({ status_changed_at: _, ...rest }) => rest) as unknown as BoardItem[];
  for (const items of [[], snapshot.items.map(i => ({ ...i, status_changed_at: null })), omitted]) {
    const response = await createHandler(async () => structuredClone({ ...snapshot, items }), () => now)(req('/'));
    expect(response.status).toBe(200);
    const html = await response.text();
    intact(html);
    expect(moduleOf(html)).toContain('Nothing stuck');
  }
});

test('a failed read shows the module as nodata on the error page, never a stale number', async () => {
  let calls = 0;
  const handle = createHandler(async () => { if (++calls > 1) throw new Error('down'); return snapshot; }, () => now);
  expect(moduleOf(await (await handle(req('/'))).text())).toContain('3 items stuck');
  const failed = await handle(req('/?refresh=1'));
  expect(failed.status).toBe(502);
  const module = moduleOf(await failed.text());
  expect(module).toContain('data-shape="nodata"');
  expect(text(module)).toContain('Board read failed');
  expect(text(module)).not.toMatch(/\d/);
  // The next plain request does not serve the old count: it reads again.
  const after = await handle(req('/'));
  expect(calls).toBe(3);
  expect(after.status).toBe(502);
  expect(text(moduleOf(await after.text()))).not.toMatch(/\d/);
  // Once the read works again, the page is current again.
  let ok = 0;
  const recovering = createHandler(async () => { if (++ok === 2) throw new Error('down'); return snapshot; }, () => now);
  await recovering(req('/'));
  expect((await recovering(req('/?refresh=1'))).status).toBe(502);
  const recovered = await recovering(req('/'));
  expect(recovered.status).toBe(200);
  expect(ok).toBe(3);
  expect(moduleOf(await recovered.text())).toContain('3 items stuck');
});

test('exit links are plain links only, render only confirmed http(s) URLs, and none are listed today', () => {
  const footerOf = (html: string) => html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
  expect(links(footerOf(render()))).toEqual([{ href: BOARD_URL, text: 'Open the board' }]);
  const html = render(snapshot, { exits: [
    { label: 'Demerzel cockpit', url: 'https://example.test/cockpit' },
    { label: 'Bad', url: 'javascript:alert(1)' },
  ] });
  expect(links(footerOf(html))).toEqual([{ href: BOARD_URL, text: 'Open the board' }, { href: 'https://example.test/cockpit', text: 'Demerzel cockpit' }]);
  expect(html).not.toMatch(/<(iframe|embed|object|script|canvas)\b/);
});

test('the module has no controls that write and no script', () => {
  const module = moduleOf(render());
  expect(module).not.toMatch(/<(form|button|input|select|script)\b/);
});
