// Meaning is never color alone (WCAG 1.4.1, Cdo slice 1 criterion 3).
import { test, expect } from 'bun:test';
import { STATES, STATE_ORDER, HARNESS_STATES, HARNESS_ORDER, NODATA, NODATA_SHAPE, glyph, harnessGlyph, queueMarker, nodataGlyph } from '../src/ui/states';
import { canonicalGeometry } from './support/geometry';
import { renderOverviewPage, stateBadge, harnessBadge } from '../src/ui/render';
import { buildOverview } from '../src/overview';
import { parseSnapshot } from '../src/snapshot';
import { readTokens, token, rgb, toLinear, fromLinear, contrast, type RGB, type Theme } from './support/color';
import raw from '../fixtures/snapshot.json';

const tokens = readTokens();
const html = renderOverviewPage(buildOverview(parseSnapshot(raw), new Date('2026-12-05T18:00:00Z')));
const legend = html.slice(html.indexOf('<ul class="legend">'), html.indexOf('</ul>', html.indexOf('<ul class="legend">')));
const rendered = [...legend.matchAll(/<span class="state state--([\w-]+)"><svg[^>]*>([\s\S]*?)<\/svg><span class="state__word">([^<]+)<\/span>/g)]
  .map(m => ({ key: m[1]!, shape: m[2]!, word: m[3]! }));

test('seven states, each with a unique word and a unique glyph geometry', () => {
  expect(rendered.map(r => r.key)).toEqual(STATE_ORDER);
  expect(new Set(rendered.map(r => r.word)).size).toBe(7);
  expect(new Set(rendered.map(r => canonicalGeometry(r.shape))).size).toBe(7);
  expect(rendered.map(r => r.word)).toEqual(['In progress', 'In review', 'Waiting on Rafael', 'Stuck', 'At risk', 'CI red', 'Done']);
});

test('the neutral queue marker differs in geometry from all 7 state glyphs', () => {
  const marker = canonicalGeometry(queueMarker());
  for (const r of rendered) expect(canonicalGeometry(r.shape)).not.toBe(marker);
});

test('geometry comparison ignores whitespace, attribute order, number format and color', () => {
  const risk = rendered.find(r => r.key === 'risk')!.shape;
  const copy = `<path  fill="#FFD166"
    d="M 8,1.50 15,14.5 H 1 Z" />`;
  expect(canonicalGeometry(copy)).toBe(canonicalGeometry(risk));
  const review = rendered.find(r => r.key === 'review')!.shape;
  const reordered = `<path fill="red" d="M8 1.5a6.5 6.5 0 0 0 0 13z"/>
    <circle stroke-width="1.5" r="5.75" stroke="#8AB4FF" cy="8" fill="none" cx="8.000"/>`;
  expect(canonicalGeometry(reordered)).toBe(canonicalGeometry(review));
  // A real change in geometry or in fill versus outline is still different.
  expect(canonicalGeometry('<path d="M8 1.5 15 14H1z" fill="currentColor"/>')).not.toBe(canonicalGeometry(risk));
  expect(canonicalGeometry('<path d="M8 1.5 15 14.5H1z" fill="none" stroke="currentColor"/>')).not.toBe(canonicalGeometry(risk));
});

test('color is never the only signal: every badge shows a visible word next to a hidden glyph', () => {
  for (const key of STATE_ORDER) {
    const badge = stateBadge(key);
    expect(glyph(key)).toContain('aria-hidden="true"');
    expect(badge).toContain(`<span class="state__word">${STATES[key].word}</span>`);
    expect(badge).not.toMatch(/visually-hidden|sr-only/);
  }
});

// Vienot, Brettel and Mollon (1999) dichromat projections in linear RGB.
const MATRICES: Record<string, number[][]> = {
  protanopia: [[0.11238, 0.88762, 0], [0.11238, 0.88762, 0], [0.00401, -0.00401, 1]],
  deuteranopia: [[0.29275, 0.70725, 0], [0.29275, 0.70725, 0], [-0.02234, 0.02234, 1]],
  grey: [[0.2126, 0.7152, 0.0722], [0.2126, 0.7152, 0.0722], [0.2126, 0.7152, 0.0722]],
};
function simulate(color: RGB, matrix: number[][]): RGB {
  const lin = color.map(toLinear);
  return matrix.map(row => fromLinear(row[0]! * lin[0]! + row[1]! * lin[1]! + row[2]! * lin[2]!)) as RGB;
}
function lab([r, g, b]: RGB): RGB {
  const [R, G, B] = [r, g, b].map(toLinear) as RGB;
  const f = (t: number) => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), y = f(0.2126 * R + 0.7152 * G + 0.0722 * B),
    z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const deltaE = (a: RGB, b: RGB) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]!));

test('under grey, protanopia and deuteranopia the 7 states stay distinct by glyph and word, and glyphs stay visible', () => {
  const report: string[] = [];
  for (const theme of ['light', 'dark'] as Theme[]) for (const [name, matrix] of Object.entries(MATRICES)) {
    const simulated = rendered.map(r => ({ ...r, color: simulate(rgb(token(tokens, STATES[r.key as keyof typeof STATES].token, theme)), matrix) }));
    // Identity comes from geometry plus word, which no color simulation changes.
    expect(new Set(simulated.map(s => `${canonicalGeometry(s.shape)}|${s.word}`)).size).toBe(7);
    // Each simulated glyph still reaches 3:1 on every surface, so the shape can be seen.
    for (const s of simulated) for (const surface of ['--ft-bg', '--ft-bg-raised', '--ft-bg-sunken']) {
      expect(contrast(s.color, simulate(rgb(token(tokens, surface, theme)), matrix))).toBeGreaterThanOrEqual(3);
    }
    let min = Infinity; let pair = '';
    for (let i = 0; i < simulated.length; i++) for (let j = i + 1; j < simulated.length; j++) {
      const d = deltaE(simulated[i]!.color, simulated[j]!.color);
      if (d < min) { min = d; pair = `${simulated[i]!.key}/${simulated[j]!.key}`; }
    }
    report.push(`${theme} ${name}: min deltaE ${min.toFixed(1)} (${pair})`);
  }
  // Informational: color alone may collapse under simulation; glyph and word do not.
  console.log(`State colors under simulation, minimum pairwise CIE76 distance: ${report.join('; ')}`);
});

// Harness states from Demerzel (U7, Cdo slice 4): word plus glyph, and never a
// delivery glyph or the queue marker reused with another meaning.
test('eight harness states, each with a unique word and a glyph unlike every delivery glyph and the queue marker', () => {
  const harness = HARNESS_ORDER.map(k => ({ key: k, word: HARNESS_STATES[k].word, shape: canonicalGeometry(HARNESS_STATES[k].shape) }));
  expect(harness.map(h => h.word)).toEqual(['Working', 'Blocked', 'Idle', 'Unknown', 'Lost', 'Launching', 'Interrupted', 'Launch failed']);
  expect(new Set(harness.map(h => h.word)).size).toBe(8);
  expect(new Set(harness.map(h => h.shape)).size).toBe(8);
  const taken = new Set([...rendered.map(r => canonicalGeometry(r.shape)), canonicalGeometry(queueMarker())]);
  for (const h of harness) expect(taken.has(h.shape), h.key).toBe(false);
  const deliveryWords = new Set(STATE_ORDER.map(k => STATES[k].word));
  for (const h of harness) expect(deliveryWords.has(h.word), h.key).toBe(false);
  for (const key of HARNESS_ORDER) {
    expect(harnessGlyph(key)).toContain('aria-hidden="true"');
    expect(harnessBadge(key)).toContain(`<span class="state__word">${HARNESS_STATES[key].word}</span>`);
  }
});

test('under grey, protanopia and deuteranopia harness glyphs stay visible at 3:1 on every surface', () => {
  for (const theme of ['light', 'dark'] as Theme[]) for (const matrix of Object.values(MATRICES)) for (const key of HARNESS_ORDER) {
    const color = simulate(rgb(token(tokens, HARNESS_STATES[key].token, theme)), matrix);
    for (const surface of ['--ft-bg', '--ft-bg-raised', '--ft-bg-sunken']) {
      expect(contrast(color, simulate(rgb(token(tokens, surface, theme)), matrix))).toBeGreaterThanOrEqual(3);
    }
  }
});

// Module nodata (issue #3): a dashed ring, but its own shape and word, never a
// delivery or harness glyph or the queue marker with another meaning.
test('the nodata glyph and word are unique among delivery, harness and queue glyphs', () => {
  const shape = canonicalGeometry(nodataGlyph());
  expect(canonicalGeometry(NODATA_SHAPE)).toBe(shape);
  const taken = [...STATE_ORDER.map(k => STATES[k].shape), ...HARNESS_ORDER.map(k => HARNESS_STATES[k].shape), queueMarker()].map(canonicalGeometry);
  expect(taken).not.toContain(shape);
  expect(NODATA_SHAPE).toContain('stroke-dasharray');
  const words = [...STATE_ORDER.map(k => STATES[k].word), ...HARNESS_ORDER.map(k => HARNESS_STATES[k].word), 'Next', 'Backlog', 'No status', 'OK'];
  expect(words).not.toContain(NODATA.word);
  expect(nodataGlyph()).toContain('aria-hidden="true"');
});

test('under grey, protanopia and deuteranopia the nodata glyph stays visible at 3:1 on every surface', () => {
  for (const theme of ['light', 'dark'] as Theme[]) for (const matrix of Object.values(MATRICES)) {
    const color = simulate(rgb(token(tokens, NODATA.token, theme)), matrix);
    for (const surface of ['--ft-bg', '--ft-bg-raised', '--ft-bg-sunken']) {
      expect(contrast(color, simulate(rgb(token(tokens, surface, theme)), matrix))).toBeGreaterThanOrEqual(3);
    }
  }
});
