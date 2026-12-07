// Real-browser audit of the overview (issue #10 v0.1, AC1, AC2, AC3 order, AC6,
// AC7, AC9), with fixture data and the stress case. Run with `bun run audit:dom`.
// Prints PASS or FAIL per check; exits 1 on any FAIL, 2 when Chrome is missing.
import { startServer } from '../src/server';
import type { Snapshot } from '../src/snapshot';
import { STATUS_ORDER } from '../src/ui/states';
import { launch, chromePath, recordedSnapshot, sampleSnapshot, stressSnapshot, sampleDemerzel, type Page } from './browser';
import { findOverlaps, COLLECT_SIBLINGS, type SiblingGroup } from './overlap';

chromePath();
let failures = 0;
function report(ok: boolean, label: string, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` - ${detail}` : ''}`);
}

// AC9 widths, plus the grid breakpoints (640 and 1240) and a wide screen.
const VIEWPORTS: [number, number][] = [[1440, 900], [1280, 800], [1240, 800], [1239, 800], [640, 800], [375, 812], [320, 640]];
const HEIGHT_BUDGET = 1600;

const FOCUSABLE = `a[href], button, select, input, summary, textarea, [tabindex]:not([tabindex="-1"])`;
const TARGETS = `(() => [...document.querySelectorAll('${FOCUSABLE}')].filter(el => !el.classList.contains('skip')).map(el => {
  const r = el.getBoundingClientRect(); return { name: el.tagName.toLowerCase() + ' "' + (el.innerText || el.name || '').trim().slice(0, 40) + '"', w: r.width, h: r.height };
}))()`;

// AC1: the bottom of both answers and of every module's chip and headline.
const FIRST_VIEW = `(() => {
  const bottom = el => Math.round(el.getBoundingClientRect().bottom + scrollY);
  const answers = [...document.querySelectorAll('.answer')].map(a => ({ name: a.querySelector('.answer__question').innerText,
    bottom: Math.max(bottom(a.querySelector('.answer__sentence')), bottom(a.querySelector('.answer__status'))) }));
  const modules = [...document.querySelectorAll('.module')].map(m => ({ name: m.querySelector('.module__title').innerText,
    bottom: Math.max(bottom(m.querySelector('.module__top')), bottom(m.querySelector('.module__headline'))) }));
  return { answers, modules, height: innerHeight, scrollY, gridTop: Math.round(document.querySelector('.modules').getBoundingClientRect().top + scrollY) };
})()`;

// AC3: DOM order follows priority, and visual order (rows, then left to right) follows the DOM.
const ORDER = `(() => [...document.querySelectorAll('.module')].map(m => { const r = m.getBoundingClientRect();
  return { id: m.id, status: [...m.classList].find(c => c.startsWith('module--')).slice(8), top: Math.round(r.top), left: Math.round(r.left) }; }))()`;

const MARK = `(() => { const all = [...document.querySelectorAll('${FOCUSABLE}')];
  all.forEach((el, i) => el.setAttribute('data-audit', String(i))); document.activeElement?.blur(); window.scrollTo(0, 0); return all.length; })()`;
const ACTIVE = `(() => { const el = document.activeElement;
  if (!el || el === document.body || !el.hasAttribute('data-audit')) return null;
  const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { index: Number(el.getAttribute('data-audit')), label: el.tagName.toLowerCase() + ' "' + (el.innerText || el.name || '').trim().slice(0, 40) + '"',
    top: r.top + scrollY, bottom: r.bottom + scrollY, left: r.left + scrollX, right: r.right + scrollX, w: r.width, h: r.height,
    outline: parseFloat(s.outlineWidth), style: s.outlineStyle, covered: !(hit && (hit === el || el.contains(hit))) };
})()`;

// Status badge placement in the module header: on its own line under the title when
// the grid has more than one column, on the right of the title on the same row with one.
const BADGES = `(() => [...document.querySelectorAll('.module')].map(m => {
  const t = m.querySelector('.module__title').getBoundingClientRect();
  const c = m.querySelector('.module__top > .status').getBoundingClientRect();
  return { name: m.querySelector('.module__title').innerText, titleBottom: t.bottom, titleTop: t.top, titleRight: t.right,
    chipTop: c.top, chipBottom: c.bottom, chipLeft: c.left };
}))()`;
interface Badge { name: string; titleBottom: number; titleTop: number; titleRight: number; chipTop: number; chipBottom: number; chipLeft: number }

interface Focus { index: number; label: string; top: number; bottom: number; left: number; right: number; w: number; h: number; outline: number; style: string; covered: boolean }
// Column-aware reading order: the next control is on the same row and to the right,
// further down, or at the top of a column to the right of the previous control.
function inReadingOrder(a: Focus, b: Focus): boolean {
  const sameRow = b.top < a.bottom - 1 && b.bottom > a.top + 1;
  if (sameRow) return b.left >= a.left - 1;
  if (b.top >= a.top) return true;
  return b.left >= a.right - 1;
}

async function keyboard(page: Page, label: string) {
  const total = await page.evaluate<number>(MARK);
  const seen: Focus[] = [];
  for (let step = 0; step < total + 3; step++) {
    await page.key('Tab', 9);
    const focus = await page.evaluate<Focus | null>(ACTIVE);
    if (!focus || seen.some(f => f.index === focus.index)) break;
    seen.push(focus);
  }
  const missing = total - new Set(seen.map(f => f.index)).size;
  report(missing === 0 && total > 0, `${label} keyboard reaches every control`, `${seen.length} of ${total} reached by Tab`);
  report(seen[0]?.label.includes('Skip to the answers') ?? false, `${label} the skip link is the first tab stop and visible on focus`,
    seen[0] ? `${seen[0].label} at ${Math.round(seen[0].top)} px, ${seen[0].w.toFixed(0)}x${seen[0].h.toFixed(0)}` : 'no focus');
  // The skip link is positioned on purpose, so order is checked from the first control after it.
  const rest = seen.slice(1);
  const order = rest.slice(1).flatMap((b, i) => inReadingOrder(rest[i]!, b) ? [] : [`${rest[i]!.label} -> ${b.label}`]);
  const sequential = seen.every((f, i) => f.index === i);
  report(order.length === 0 && sequential, `${label} tab order matches visual reading order`, order.join('; ') || 'top to bottom, left to right per row, column by column');
  const weak = seen.filter(f => f.outline < 3 || f.style === 'none' || f.covered).map(f => `${f.label} outline ${f.outline}px ${f.style}${f.covered ? ' covered' : ''}`);
  report(weak.length === 0, `${label} every control shows a visible focus ring of at least 3px, not covered`, weak.join('; '));
  const small = seen.filter(f => f.w < 24 || f.h < 24).map(f => `${f.label} ${f.w.toFixed(1)}x${f.h.toFixed(1)}`);
  report(small.length === 0, `${label} every focused target is at least 24x24 px, the skip link included`, small.join('; '));
}

async function audit(name: string, snapshot: Snapshot, sample: boolean) {
  const server = startServer({ port: 0, load: async () => snapshot, sample, demerzel: sampleDemerzel });
  const browser = await launch();
  const { page } = browser;
  const url = `http://127.0.0.1:${server.port}/`;
  const tag = `[${name}]`;
  try {
    // AC1 and AC2 at 1280 by 800.
    await page.viewport(1280, 800); await page.goto(url);
    const first = await page.evaluate<{ answers: { name: string; bottom: number }[]; modules: { name: string; bottom: number }[]; height: number; scrollY: number; gridTop: number }>(FIRST_VIEW);
    const below = [...first.answers, ...first.modules].filter(n => n.bottom > first.height);
    report(first.answers.length === 2 && first.modules.length === 5 && below.length === 0 && first.scrollY === 0,
      `${tag} AC1 1280x800 both answers and every module chip and headline in the first viewport`,
      `${first.modules.length} modules; lowest ${Math.max(...[...first.answers, ...first.modules].map(n => n.bottom))} px of ${first.height}${below.length ? `; below: ${below.map(n => `${n.name} ${n.bottom}`).join(', ')}` : ''}`);
    const scroll = await page.evaluate<number>('document.documentElement.scrollHeight');
    report(scroll <= HEIGHT_BUDGET, `${tag} AC2 1280 scrollHeight at most ${HEIGHT_BUDGET} px`, `${scroll} px`);
    const order = await page.evaluate<{ id: string; status: string; top: number; left: number }[]>(ORDER);
    const ranks = order.map(m => STATUS_ORDER.indexOf(m.status as never));
    const visual = order.toSorted((a, b) => a.top - b.top || a.left - b.left).map(m => m.id);
    report(ranks.every((r, i) => i === 0 || r >= ranks[i - 1]!) && visual.join() === order.map(m => m.id).join(),
      `${tag} AC3 1280 DOM order = visual order = priority`, order.map(m => `${m.id}:${m.status}`).join(', '));
    const columns = new Set(order.map(m => m.top)).size === 1 && order.length === 5;
    report(columns, `${tag} 1280 module grid shows five columns in one row`, `${new Set(order.map(m => m.left)).size} columns`);

    // At 375 both answers sit above the module grid.
    await page.viewport(375, 812); await page.goto(url);
    const narrow = await page.evaluate<{ answers: { name: string; bottom: number }[]; gridTop: number }>(FIRST_VIEW);
    report(narrow.answers.every(a => a.bottom <= narrow.gridTop), `${tag} AC1 375 both answers above the module grid`,
      `answers end at ${Math.max(...narrow.answers.map(a => a.bottom))} px, grid starts at ${narrow.gridTop} px`);

    for (const [width, height] of VIEWPORTS) {
      await page.viewport(width, height); await page.goto(url);
      const size = await page.evaluate<{ scroll: number; inner: number; cols: number }>(`({ scroll: document.documentElement.scrollWidth, inner: innerWidth,
        cols: getComputedStyle(document.querySelector('.modules')).gridTemplateColumns.split(' ').length })`);
      report(size.scroll <= size.inner, `${tag} AC9 ${width}x${height} no horizontal scroll`, `scrollWidth ${size.scroll}, innerWidth ${size.inner}`);
      const expected = width >= 1240 ? 5 : width >= 640 ? 3 : 1;
      report(size.cols === expected, `${tag} ${width}x${height} module grid has ${expected} column(s)`, `${size.cols}`);
      const badges = await page.evaluate<Badge[]>(BADGES);
      const stacked = expected > 1;
      const wrong = badges.filter(b => stacked ? b.chipTop < b.titleBottom - 0.5
        : !(b.chipLeft >= b.titleRight - 0.5 && b.chipTop < b.titleBottom && b.chipBottom > b.titleTop));
      report(badges.length > 0 && wrong.length === 0,
        `${tag} ${width}x${height} module status badge ${stacked ? 'on its own line under the title' : 'right of the title on the same row'}`,
        wrong.map(b => `${b.name}: title ${Math.round(b.titleTop)}-${Math.round(b.titleBottom)} right ${Math.round(b.titleRight)}, chip top ${Math.round(b.chipTop)} left ${Math.round(b.chipLeft)}`).join('; ') || `${badges.length} cards`);
      const overlaps = findOverlaps(await page.evaluate<SiblingGroup[]>(COLLECT_SIBLINGS));
      report(overlaps.length === 0, `${tag} ${width}x${height} no overlapping sibling blocks, positioned included`, overlaps.slice(0, 5).join('; '));
      const small = (await page.evaluate<{ name: string; w: number; h: number }[]>(TARGETS)).filter(t => t.w < 24 || t.h < 24);
      report(small.length === 0, `${tag} AC7 ${width}x${height} every interactive target is at least 24x24 px`,
        small.map(t => `${t.name} ${t.w.toFixed(1)}x${t.h.toFixed(1)}`).join('; '));
    }

    for (const [width, height] of [[1280, 800], [375, 812]] as [number, number][]) {
      await page.viewport(width, height); await page.goto(url);
      await keyboard(page, `${tag} AC6 ${width}x${height}`);
    }

    // No running animation, with and without reduced motion.
    await page.viewport(1280, 800);
    for (const value of ['reduce', 'no-preference']) {
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
      await page.goto(url);
      const count = await page.evaluate<number>('document.getAnimations().length');
      report(count === 0, `${tag} prefers-reduced-motion: ${value} has no running animation`, `${count} animations`);
    }
    await page.send('Emulation.setEmulatedMedia', { features: [] });
  } finally {
    await browser.close(); server.stop(true);
  }
}

await audit('recorded snapshot', recordedSnapshot(), false);
await audit('sample data', sampleSnapshot(), true);
await audit('stress: 6 milestones, 10 repos, 9 stuck, 3 PRs', stressSnapshot(), true);
console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
process.exit(failures ? 1 : 0);
