// Meaning is never color alone (WCAG 1.4.1; issue #10 AC8): five module statuses,
// each a unique glyph plus a fixed word from the section 3 table.
import { test, expect } from 'bun:test';
import { STATUSES, STATUS_ORDER, HARNESS_ORDER, HARNESS_SHAPES, HARNESS_WORDS, HARNESS_TOKEN, statusGlyph, worst } from '../src/ui/states';
import { canonicalGeometry } from './support/geometry';
import { statusChip } from '../src/ui/render';
import { readTokens, token, rgb, toLinear, fromLinear, contrast, type RGB, type Theme } from './support/color';

const tokens = readTokens();
const SURFACES = ['--ft-bg', '--ft-bg-raised', '--ft-bg-sunken'];

test('five statuses with the fixed words, glyphs and priority order of section 3', () => {
  expect(STATUS_ORDER).toEqual(['attention', 'blocked', 'risk', 'nodata', 'ok']);
  expect(STATUS_ORDER.map(k => STATUSES[k].word)).toEqual(['Needs you', 'Blocked', 'At risk', 'No data', 'Ok']);
  expect(new Set(STATUS_ORDER.map(k => canonicalGeometry(STATUSES[k].shape))).size).toBe(5);
  // Diamond, square, triangle, dashed circle, check.
  expect(STATUSES.attention.shape).toContain('M8 1 15 8 8 15 1 8z');
  expect(STATUSES.blocked.shape).toContain('<rect');
  expect(STATUSES.risk.shape).toContain('M8 1.5 15 14.5H1z');
  expect(STATUSES.nodata.shape).toMatch(/<circle[^>]*stroke-dasharray/);
  expect(STATUSES.ok.shape).toContain('M2 8.5 6 12.5 14 3.5');
});

test('the worst status follows the priority order; an empty list is ok', () => {
  expect(worst([])).toBe('ok');
  expect(worst(['ok', 'nodata', 'risk'])).toBe('risk');
  expect(worst(['blocked', 'attention'])).toBe('attention');
});

test('geometry comparison ignores whitespace, attribute order, number format and color', () => {
  const risk = STATUSES.risk.shape;
  expect(canonicalGeometry(`<path  fill="#FFD166"
    d="M 8,1.50 15,14.5 H 1 Z" />`)).toBe(canonicalGeometry(risk));
  expect(canonicalGeometry('<path d="M8 1.5 15 14H1z" fill="currentColor"/>')).not.toBe(canonicalGeometry(risk));
  expect(canonicalGeometry('<path d="M8 1.5 15 14.5H1z" fill="none" stroke="currentColor"/>')).not.toBe(canonicalGeometry(risk));
});

test('color is never the only signal: every chip shows a visible word next to a hidden glyph', () => {
  for (const key of STATUS_ORDER) {
    expect(statusGlyph(key)).toContain('aria-hidden="true"');
    expect(statusGlyph(key)).toContain(`data-shape="${key}"`);
    const chip = statusChip(key);
    expect(chip).toContain(`<span class="status__word">${STATUSES[key].word}</span>`);
    expect(chip).not.toMatch(/visually-hidden|sr-only/);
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

test('under grey, protanopia and deuteranopia the 5 statuses stay distinct by glyph and word, and glyphs stay visible', () => {
  const report: string[] = [];
  for (const theme of ['light', 'dark'] as Theme[]) for (const [name, matrix] of Object.entries(MATRICES)) {
    const simulated = STATUS_ORDER.map(key => ({ key, shape: STATUSES[key].shape, word: STATUSES[key].word,
      color: simulate(rgb(token(tokens, STATUSES[key].token, theme)), matrix) }));
    // Identity comes from geometry plus word, which no color simulation changes.
    expect(new Set(simulated.map(s => `${canonicalGeometry(s.shape)}|${s.word}`)).size).toBe(5);
    // Each simulated glyph still reaches 3:1 on every surface, so the shape can be seen.
    for (const s of simulated) for (const surface of SURFACES) {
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
  console.log(`Status colors under simulation, minimum pairwise CIE76 distance: ${report.join('; ')}`);
});

// Harness states of Demerzel tasks (issue #10 section 3): word plus glyph, and never
// a status glyph reused with another meaning.
test('eight harness states, each with a unique word and glyph; Blocked shares the Blocked status square, the rest are unlike every status glyph', () => {
  expect(HARNESS_ORDER.map(k => HARNESS_WORDS[k])).toEqual(['Working', 'Blocked', 'Idle', 'Unknown', 'Lost', 'Launching', 'Interrupted', 'Launch failed']);
  const shapes = HARNESS_ORDER.map(k => canonicalGeometry(HARNESS_SHAPES[k]));
  expect(new Set(shapes).size).toBe(8);
  expect(canonicalGeometry(HARNESS_SHAPES.blocked)).toBe(canonicalGeometry(STATUSES.blocked.shape));
  const taken = new Set(STATUS_ORDER.map(k => canonicalGeometry(STATUSES[k].shape)));
  for (const [i, shape] of shapes.entries()) if (HARNESS_ORDER[i] !== 'blocked') expect(taken.has(shape), HARNESS_ORDER[i]).toBe(false);
});

test('under grey, protanopia and deuteranopia harness glyphs stay visible at 3:1 on every surface', () => {
  for (const theme of ['light', 'dark'] as Theme[]) for (const matrix of Object.values(MATRICES)) {
    const color = simulate(rgb(token(tokens, HARNESS_TOKEN, theme)), matrix);
    for (const surface of SURFACES) expect(contrast(color, simulate(rgb(token(tokens, surface, theme)), matrix))).toBeGreaterThanOrEqual(3);
  }
});
