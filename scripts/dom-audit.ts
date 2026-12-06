// Real-browser audit of the overview (Cdo slice 1, AC6 and AC7), with fixture data.
// Run with `bun run audit:dom`. Prints PASS or FAIL per check; exits 1 on any FAIL,
// 2 when Chrome is missing.
import { startServer } from '../src/server';
import { waitingOnRafael } from '../src/github/pr-reader';
import type { Snapshot } from '../src/snapshot';
import { launch, chromePath, recordedSnapshot, sampleSnapshot, type Page } from './browser';

chromePath();
let failures = 0;
function report(ok: boolean, label: string, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` - ${detail}` : ''}`);
}

const VIEWPORTS: [number, number][] = [[1440, 900], [1280, 720], [640, 800], [375, 812]];

const BAND = `(() => { const r = document.querySelector('header.band').getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: innerHeight, width: innerWidth, scrollY,
    text: document.querySelector('header.band').innerText }; })()`;

// Sibling blocks: visible element children of the same parent, outside inline SVG.
const OVERLAPS = `(() => {
  const name = el => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '');
  const found = [];
  for (const parent of [document.body, ...document.body.querySelectorAll('*')]) {
    if (parent.closest('svg')) continue;
    const kids = [...parent.children].filter(c => {
      const s = getComputedStyle(c); const r = c.getBoundingClientRect();
      return s.display !== 'none' && s.display !== 'contents' && !['absolute', 'fixed'].includes(s.position) && r.width > 0 && r.height > 0;
    });
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
      const a = kids[i].getBoundingClientRect(), b = kids[j].getBoundingClientRect();
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left), y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (x > 0.5 && y > 0.5) found.push(name(parent) + ' > ' + name(kids[i]) + ' / ' + name(kids[j]));
    }
  }
  return found;
})()`;

const FOCUSABLE = `a[href], button, select, input, summary, textarea, [tabindex]:not([tabindex="-1"])`;
const TARGETS = `(() => [...document.querySelectorAll('${FOCUSABLE}')].map(el => {
  const r = el.getBoundingClientRect(); return { name: el.tagName.toLowerCase() + ' "' + (el.innerText || el.name || '').trim().slice(0, 40) + '"', w: r.width, h: r.height };
}))()`;

const MARK = `(() => { const all = [...document.querySelectorAll('${FOCUSABLE}')];
  all.forEach((el, i) => el.setAttribute('data-audit', String(i))); document.activeElement?.blur(); window.scrollTo(0, 0); return all.length; })()`;
const ACTIVE = `(() => { const el = document.activeElement;
  if (!el || el === document.body || !el.hasAttribute('data-audit')) return null;
  const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { index: Number(el.getAttribute('data-audit')), label: el.tagName.toLowerCase() + ' "' + (el.innerText || el.name || '').trim().slice(0, 40) + '"',
    top: r.top + scrollY, bottom: r.bottom + scrollY, left: r.left + scrollX, right: r.right + scrollX,
    outline: parseFloat(s.outlineWidth), style: s.outlineStyle, covered: !(hit && (hit === el || el.contains(hit))) };
})()`;

interface Focus { index: number; label: string; top: number; bottom: number; left: number; right: number; outline: number; style: string; covered: boolean }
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
  const order = seen.slice(1).flatMap((b, i) => inReadingOrder(seen[i]!, b) ? [] : [`${seen[i]!.label} -> ${b.label}`]);
  const sequential = seen.every((f, i) => f.index === i);
  report(order.length === 0 && sequential, `${label} tab order matches visual reading order`, order.join('; ') || 'top to bottom, left to right per row, column by column');
  const weak = seen.filter(f => f.outline < 3 || f.style === 'none' || f.covered).map(f => `${f.label} outline ${f.outline}px ${f.style}${f.covered ? ' covered' : ''}`);
  report(weak.length === 0, `${label} every control shows a visible focus ring of at least 3px, not covered`, weak.join('; '));
}

async function audit(name: string, snapshot: Snapshot, sample: boolean) {
  const server = startServer({ port: 0, load: async () => snapshot, sample });
  const browser = await launch();
  const { page } = browser;
  const url = `http://127.0.0.1:${server.port}/`;
  const tag = `[${name}]`;
  try {
    // (f) The 10-second criterion: navigation start to the band being visible.
    await page.viewport(1440, 900);
    await page.goto('about:blank');
    await page.send('Page.navigate', { url });
    const started = Date.now(); let visible: { ms: number; text: string } | null = null;
    while (!visible && Date.now() - started < 15_000) {
      visible = await page.evaluate<{ ms: number; text: string } | null>(`(() => { const b = document.querySelector('header.band');
        if (!b || !b.innerText.trim()) return null; const r = b.getBoundingClientRect();
        return r.bottom <= innerHeight && r.height > 0 ? { ms: Math.round(performance.now()), text: b.innerText } : null; })()`).catch(() => null);
      if (!visible) await Bun.sleep(10);
    }
    await page.goto(url);
    const queue = waitingOnRafael(snapshot.prs);
    const expected = `Waiting on Rafael: ${queue.n} of ${queue.cap} PRs`;
    const oldest = queue.oldest?.title ?? 'Nothing waiting.';
    report(!!visible && visible.ms <= 10_000 && visible.text.includes(expected) && visible.text.includes(oldest),
      `${tag} 10-second criterion: band visible with "${expected}" and the oldest PR`, visible ? `${visible.ms} ms from navigation start` : 'band never visible');

    // (a) Band fully inside the viewport at 1440 by 900 without scrolling.
    const band = await page.evaluate<{ top: number; bottom: number; left: number; right: number; height: number; width: number; scrollY: number }>(BAND);
    report(band.top >= 0 && band.bottom <= band.height && band.left >= 0 && band.right <= band.width && band.scrollY === 0,
      `${tag} 1440x900 band fully visible without scrolling`, `band ${Math.round(band.top)}-${Math.round(band.bottom)} px of ${band.height}`);

    for (const [width, height] of VIEWPORTS) {
      await page.viewport(width, height); await page.goto(url);
      const size = await page.evaluate<{ scroll: number; inner: number }>(`({ scroll: document.documentElement.scrollWidth, inner: innerWidth })`);
      report(size.scroll <= size.inner, `${tag} ${width}x${height} no horizontal scroll`, `scrollWidth ${size.scroll}, innerWidth ${size.inner}`);
      const overlaps = await page.evaluate<string[]>(OVERLAPS);
      report(overlaps.length === 0, `${tag} ${width}x${height} no overlapping sibling blocks`, overlaps.slice(0, 5).join('; '));
      const small = (await page.evaluate<{ name: string; w: number; h: number }[]>(TARGETS)).filter(t => t.w < 24 || t.h < 24);
      report(small.length === 0, `${tag} ${width}x${height} every interactive target is at least 24x24 px`,
        small.map(t => `${t.name} ${t.w.toFixed(1)}x${t.h.toFixed(1)}`).join('; '));
    }

    for (const [width, height] of [[1440, 900], [375, 812]] as [number, number][]) {
      await page.viewport(width, height); await page.goto(url);
      await keyboard(page, `${tag} ${width}x${height}`);
    }

    // (e) No running animation, with and without reduced motion.
    await page.viewport(1440, 900);
    for (const value of ['reduce', 'no-preference']) {
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
      await page.goto(url);
      const count = await page.evaluate<number>('document.getAnimations().length');
      report(count === 0, `${tag} prefers-reduced-motion: ${value} has no running animation`, `${count} animations`);
    }
  } finally {
    await browser.close(); server.stop(true);
  }
}

await audit('recorded snapshot', recordedSnapshot(), false);
await audit('sample data', sampleSnapshot(), true);
console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
process.exit(failures ? 1 : 0);
