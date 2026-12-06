// Meaning is never color alone (WCAG 1.4.1, Cdo slice 1 criterion 3).
import { test, expect } from 'bun:test';
import { STATES, STATE_ORDER, glyph } from '../src/ui/states';
import { renderOverviewPage, stateBadge } from '../src/ui/render';
import { buildOverview } from '../src/overview';
import { parseSnapshot } from '../src/snapshot';
import { readTokens, token, rgb, toLinear, fromLinear, contrast, type RGB, type Theme } from './support/color';
import raw from '../fixtures/snapshot.json';

const tokens = readTokens();
const html = renderOverviewPage(buildOverview(parseSnapshot(raw), new Date('2026-12-05T18:00:00Z')));
const legend = html.slice(html.indexOf('<ul class="legend">'), html.indexOf('</ul>', html.indexOf('<ul class="legend">')));
const rendered = [...legend.matchAll(/<span class="state state--([\w-]+)"><svg[^>]*>([\s\S]*?)<\/svg><span class="state__word">([^<]+)<\/span>/g)]
  .map(m => ({ key: m[1]!, shape: m[2]!, word: m[3]! }));

test('seven states, each with a unique word and a unique rendered glyph shape', () => {
  expect(rendered.map(r => r.key)).toEqual(STATE_ORDER);
  expect(new Set(rendered.map(r => r.word)).size).toBe(7);
  expect(new Set(rendered.map(r => r.shape)).size).toBe(7);
  // Geometry, not color: shapes carry no color of their own.
  for (const r of rendered) expect(r.shape).not.toMatch(/#[0-9a-f]{3,6}|rgb\(/i);
  expect(rendered.map(r => r.word)).toEqual(['In progress', 'In review', 'Waiting on Rafael', 'Stuck', 'At risk', 'CI red on main', 'Done']);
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
    // Identity comes from shape plus word, which no color simulation changes.
    expect(new Set(simulated.map(s => `${s.shape}|${s.word}`)).size).toBe(7);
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
