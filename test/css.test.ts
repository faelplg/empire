// Static CSS contract (Cdo slice 1, criteria 4 to 7), read from the served stylesheet.
import { test, expect } from 'bun:test';
import { STYLESHEET } from '../src/ui/assets';
import { readTokens, token, contrast, rgb } from './support/color';

interface Rule { selectors: string[]; decls: Map<string, string>; media: string | null }
function parse(css: string): Rule[] {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const walk = (text: string, media: string | null) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i); if (open < 0) break;
      const prelude = text.slice(i, open).trim();
      let depth = 1; let j = open + 1;
      for (; j < text.length && depth; j++) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; }
      const body = text.slice(open + 1, j - 1);
      if (prelude.startsWith('@media')) walk(body, prelude);
      else {
        const decls = new Map<string, string>();
        for (const d of body.split(';')) { const k = d.indexOf(':'); if (k > 0) decls.set(d.slice(0, k).trim(), d.slice(k + 1).trim()); }
        rules.push({ selectors: prelude.split(',').map(s => s.trim()), decls, media });
      }
      i = j;
    }
  };
  walk(css, null);
  return rules;
}
const rules = parse(STYLESHEET);
const px = (value: string) => {
  const m = /^(-?[\d.]+)(px|rem|em)?$/.exec(value.trim()); if (!m) return NaN;
  return Number(m[1]) * (m[2] === 'rem' || m[2] === 'em' ? 16 : 1);
};
// The subject element of a selector: its last compound, minus classes and pseudo-classes.
const subject = (selector: string) => selector.split(/[\s>+~]+/).at(-1)!.replace(/[.:#[].*$/, '');
const INTERACTIVE = ['a', 'button', 'select', 'input', 'summary'];

test('every interactive element has min-height and min-width of at least 24px (WCAG 2.5.8)', () => {
  for (const tag of INTERACTIVE) {
    const own = rules.filter(r => r.selectors.includes(tag));
    for (const prop of ['min-height', 'min-width']) {
      const values = own.map(r => r.decls.get(prop)).filter((v): v is string => v !== undefined);
      expect(values.length, `${tag} ${prop}`).toBeGreaterThan(0);
      expect(px(values.at(-1)!), `${tag} ${prop}`).toBeGreaterThanOrEqual(24);
    }
    for (const r of rules.filter(r => r.selectors.some(s => subject(s) === tag))) {
      for (const prop of ['min-height', 'min-width', 'height', 'width', 'max-height', 'max-width']) {
        const v = r.decls.get(prop); if (v === undefined || !/^[\d.]+(px|rem|em)$/.test(v)) continue;
        expect(px(v), `${r.selectors.join(', ')} ${prop}`).toBeGreaterThanOrEqual(24);
      }
    }
  }
});

test(':focus-visible draws a 3px ring of a 3:1 token with a 2px offset; outline is never removed', () => {
  const focus = rules.filter(r => r.selectors.some(s => s.includes(':focus-visible')) && r.decls.has('outline'));
  expect(focus.length).toBeGreaterThan(0);
  const tokens = readTokens();
  for (const r of focus) {
    const outline = r.decls.get('outline')!;
    const width = /([\d.]+(?:px|rem|em))/.exec(outline)?.[1];
    expect(width && px(width)).toBeGreaterThanOrEqual(3);
    expect(outline).toMatch(/\bsolid\b/);
    const color = /var\((--[\w-]+)\)/.exec(outline)?.[1];
    expect(color).toBeDefined();
    for (const theme of ['light', 'dark'] as const) for (const surface of ['--ft-bg', '--ft-bg-raised', '--ft-bg-sunken']) {
      expect(contrast(rgb(token(tokens, color!, theme)), rgb(token(tokens, surface, theme)))).toBeGreaterThanOrEqual(3);
    }
    expect(px(r.decls.get('outline-offset') ?? '0')).toBeGreaterThanOrEqual(2);
  }
  for (const r of rules) for (const prop of ['outline', 'outline-style', 'outline-width']) {
    expect(r.decls.get(prop) ?? '', `${r.selectors.join(', ')} ${prop}`).not.toMatch(/^(none|0(px)?)\b/);
  }
});

test('no motion outside prefers-reduced-motion: no-preference (there is none at all)', () => {
  for (const r of rules) for (const [prop, value] of r.decls) {
    const motion = /^(animation|transition)(-|$)/.test(prop) || (prop === 'scroll-behavior' && value === 'smooth');
    if (motion) expect(r.media ?? '').toContain('prefers-reduced-motion: no-preference');
  }
  expect(STYLESHEET).not.toMatch(/@keyframes/);
});

test('fluid layout: no container wider than 320px, wrapping grid and flex, body never clips overflow', () => {
  for (const r of rules) for (const [prop, value] of r.decls) {
    if (!/^(width|min-width|flex|flex-basis|grid-template-columns)$/.test(prop)) continue;
    for (const m of value.matchAll(/([\d.]+)(px|rem|em)\b/g)) {
      expect(px(m[0]), `${r.selectors.join(', ')} ${prop}: ${value}`).toBeLessThanOrEqual(320);
    }
  }
  for (const r of rules.filter(r => r.selectors.some(s => s === 'body' || s === 'html'))) {
    for (const prop of ['overflow', 'overflow-x']) expect(r.decls.get(prop) ?? '').not.toMatch(/hidden|clip/);
  }
  const decl = (selector: string, prop: string) => rules.filter(r => r.selectors.includes(selector)).map(r => r.decls.get(prop)).filter(Boolean).at(-1);
  for (const selector of ['.layout', '.band__count', '.band__oldest', '.filters', '.intro']) {
    expect(decl(selector, 'display'), selector).toBe('flex');
    expect(decl(selector, 'flex-wrap'), selector).toBe('wrap');
  }
  for (const selector of ['.columns', '.milestones']) {
    expect(decl(selector, 'display')).toBe('grid');
    expect(decl(selector, 'grid-template-columns')).toMatch(/^repeat\(auto-fit, minmax\(min\(100%, [\d.]+rem\), 1fr\)\)$/);
  }
  // Flex items that may sit side by side can shrink below their content.
  for (const selector of ['.main', '.health', '.column']) expect(decl(selector, 'min-width')).toMatch(/^(0|\d+%)$/);
});

test('colors come only from custom properties; the layout stylesheet has no literal color', () => {
  const layout = STYLESHEET.slice(STYLESHEET.indexOf('/* Empire overview layout.'));
  expect(layout.length).toBeGreaterThan(100);
  expect(layout).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|light-dark\(/i);
  for (const r of parse(layout)) for (const [prop, value] of r.decls) {
    if (/(^|-)color$|^background$|^border(-\w+)?$/.test(prop) && !/^none$/.test(value)) {
      if (/^(color|background|background-color|border-color)$/.test(prop)) expect(value, `${r.selectors} ${prop}`).toMatch(/^var\(--/);
    }
  }
});

test('harness states (U7) take their color from the token their contrast is tested with', async () => {
  const { HARNESS_STATES, HARNESS_ORDER } = await import('../src/ui/states');
  const color = rules.filter(r => r.selectors.includes('.state--harness')).map(r => r.decls.get('color')).at(-1);
  for (const key of HARNESS_ORDER) expect(color).toBe(`var(${HARNESS_STATES[key].token})`);
});

test('the module nodata state (issue #3) takes its color from the token its contrast is tested with', async () => {
  const { NODATA } = await import('../src/ui/states');
  const color = rules.filter(r => r.selectors.includes('.state--nodata')).map(r => r.decls.get('color')).at(-1);
  expect(color).toBe(`var(${NODATA.token})`);
});
