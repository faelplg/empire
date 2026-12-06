// Canonical glyph geometry: two SVG fragments are the same shape when their
// elements and geometric attributes match after normalization. Paint color is
// ignored (any color or currentColor becomes "paint"); fill or stroke "none"
// is kept, because it changes the silhouette.
const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const round = (n: string) => String(Math.round(Number(n) * 100) / 100);

function normalizeValue(name: string, value: string): string {
  if (name === 'fill' || name === 'stroke') return value.trim() === 'none' ? 'none' : 'paint';
  // Split commands from numbers, round numbers, treat commas as spaces; closepath z equals Z.
  const tokens = value.match(/[a-df-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  return tokens.map(t => NUMBER.test(t) ? round(t) : t === 'z' ? 'Z' : t).join(' ');
}

const IGNORED = new Set(['class', 'id', 'style', 'data-shape', 'aria-hidden', 'focusable', 'color']);
export function canonicalGeometry(svg: string): string {
  const inner = svg.replace(/^\s*<svg[^>]*>|<\/svg>\s*$/g, '');
  const elements = [...inner.matchAll(/<([a-z][\w-]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/gi)].map(m => {
    const attrs = [...m[2]!.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
      .map(a => [a[1]!.toLowerCase(), a[2] ?? a[3] ?? ''] as const)
      .filter(([name]) => !IGNORED.has(name))
      .map(([name, value]) => `${name}=${normalizeValue(name, value)}`)
      .sort();
    return `${m[1]!.toLowerCase()}(${attrs.join(';')})`;
  });
  if (!elements.length) throw new Error('Glyph has no shape elements');
  return elements.sort().join('|');
}
