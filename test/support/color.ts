// Shared color helpers for the contrast and glyph contracts. tokens.css is the
// single source of truth: every value is read from it, never duplicated here.
import { readFileSync } from 'node:fs';

export type Theme = 'light' | 'dark';
export type RGB = [number, number, number];

export function readTokens(path = new URL('../../src/ui/tokens.css', import.meta.url)): Map<string, string> {
  const css = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const tokens = new Map<string, string>();
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) tokens.set(m[1]!, m[2]!.trim());
  return tokens;
}

function split(args: string): [string, string] {
  let depth = 0;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '(') depth++; else if (args[i] === ')') depth--;
    else if (args[i] === ',' && depth === 0) return [args.slice(0, i).trim(), args.slice(i + 1).trim()];
  }
  throw new Error(`light-dark() needs two values: ${args}`);
}

export function resolve(tokens: Map<string, string>, value: string, theme: Theme, seen: string[] = []): string {
  value = value.trim();
  const ld = /^light-dark\(([\s\S]*)\)$/.exec(value);
  if (ld) return resolve(tokens, split(ld[1]!)[theme === 'light' ? 0 : 1], theme, seen);
  const ref = /^var\((--[\w-]+)\)$/.exec(value);
  if (ref) {
    const name = ref[1]!;
    if (seen.includes(name)) throw new Error(`Token cycle: ${[...seen, name].join(' -> ')}`);
    const next = tokens.get(name);
    if (next === undefined) throw new Error(`Missing token ${name}`);
    return resolve(tokens, next, theme, [...seen, name]);
  }
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`Not an opaque hex color: ${value}`);
  return value.toUpperCase();
}

export function token(tokens: Map<string, string>, name: string, theme: Theme): string {
  if (!tokens.has(name)) throw new Error(`Missing token ${name}`);
  return resolve(tokens, `var(${name})`, theme);
}

export const rgb = (hex: string): RGB => {
  const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255];
};
export const toLinear = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export const fromLinear = (c: number) => {
  c = Math.min(1, Math.max(0, c));
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
};
export const luminance = ([r, g, b]: RGB) => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
export function contrast(a: RGB, b: RGB): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
