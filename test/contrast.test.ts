// The contrast script in CI (Cdo slice 1, criteria 1 and 2): every ratio is
// computed from src/ui/tokens.css, in the light and the dark theme.
import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { readTokens, token, contrast, rgb, type Theme } from './support/color';
import { STATUSES, STATUS_ORDER } from '../src/ui/states';

const tokens = readTokens();
const THEMES: Theme[] = ['light', 'dark'];
// Every surface Empire paints: page canvas, band, cards and fields, health panel.
const SURFACES = ['--ft-bg', '--ft-bg-raised', '--ft-bg-sunken'];
// Module status glyph colors (issue #10) are held to the text ratio, above the 3:1 they need.
const STATUS_TOKENS = [...new Set(STATUS_ORDER.map(k => STATUSES[k].token))];
const TEXT = [...new Set([...STATUS_TOKENS, '--ft-fg', '--ft-fg-muted', '--ft-accent'])];
const NON_TEXT = ['--ft-line-control', '--empire-focus-ring'];

function ratios(foreground: string[], minimum: number) {
  const failures: string[] = []; const lowest: string[] = [];
  for (const theme of THEMES) for (const fg of foreground) {
    let min = Infinity;
    for (const bg of SURFACES) {
      const ratio = contrast(rgb(token(tokens, fg, theme)), rgb(token(tokens, bg, theme)));
      min = Math.min(min, ratio);
      if (ratio < minimum) failures.push(`${theme} ${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${minimum}:1`);
    }
    lowest.push(`${theme} ${fg} ${min.toFixed(2)}`);
  }
  console.log(`lowest ratio per color across ${SURFACES.join(', ')} (needs ${minimum}:1): ${lowest.join('; ')}`);
  return failures;
}

test('state text and glyph colors, body text and links reach 4.5:1 on every surface in both themes', () => {
  expect(ratios(TEXT, 4.5)).toEqual([]);
});

test('control borders, the focus ring and textless glyphs reach 3:1 on every surface in both themes', () => {
  // Textless glyphs use the same state tokens, so they are held to 3:1 as well.
  expect(ratios([...NON_TEXT, ...STATUS_TOKENS], 3)).toEqual([]);
});

test('a missing or non-color token fails the check', () => {
  for (const name of [...TEXT, ...NON_TEXT, ...SURFACES]) expect(tokens.has(name)).toBe(true);
  const broken = new Map(tokens); broken.delete('--ft-night-900');
  expect(() => token(broken, '--ft-bg-raised', 'dark')).toThrow('Missing token --ft-night-900');
  expect(() => token(tokens, '--empire-state-nope', 'light')).toThrow('Missing token');
});

test('delivery-state tokens live in the labelled temporary block with light-dark() values', () => {
  const css = readFileSync(new URL('../src/ui/tokens.css', import.meta.url), 'utf8');
  const marker = '/* TEMPORARY: replace with fael.tech delivery-state tokens, see AC10 and faelplg/design-systems#103 */';
  expect(css).toContain(marker);
  const temporary = css.slice(css.indexOf(marker));
  const delivery = [...css.matchAll(/(--empire-state-[\w-]+):/g)].map(m => m[1]!);
  expect(delivery).toHaveLength(7);
  for (const name of delivery) expect(temporary).toMatch(new RegExp(`${name}: light-dark\\(`));
  // Every status token is an existing token: the five statuses add no color.
  for (const name of STATUS_TOKENS) expect(name.startsWith('--empire-state-') ? delivery : ['--ft-fg-muted']).toContain(name);
  expect(css.slice(0, css.indexOf(marker))).not.toContain('--empire-state-');
  expect(css).toMatch(/design-systems.*\n.*669c64f138bcc929f54e81b6da937efd8ead3a78/);
});
