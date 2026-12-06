// Pure overlap detection over sibling bounding boxes, shared by the DOM audit
// and its self-test (test/overlap.test.ts). Positioned (absolute, fixed,
// sticky) blocks are included; intentional overlaps must be listed explicitly.
export interface Box { name: string; left: number; top: number; right: number; bottom: number; position: string }
export interface SiblingGroup { parent: string; boxes: Box[] }
export interface AllowedOverlap { parent: string; a: string; b: string; reason: string }

// The overview has no intentional overlap today. Add an entry, with a reason, to allow one.
export const ALLOWED_OVERLAPS: AllowedOverlap[] = [];

const TOLERANCE = 0.5;
export function findOverlaps(groups: SiblingGroup[], allowed: AllowedOverlap[] = ALLOWED_OVERLAPS): string[] {
  const isAllowed = (parent: string, a: string, b: string) => allowed.some(o =>
    o.parent === parent && ((o.a === a && o.b === b) || (o.a === b && o.b === a)));
  const found: string[] = [];
  for (const { parent, boxes } of groups) {
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!, b = boxes[j]!;
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (x > TOLERANCE && y > TOLERANCE && !isAllowed(parent, a.name, b.name)) {
        found.push(`${parent} > ${a.name} (${a.position}) / ${b.name} (${b.position})`);
      }
    }
  }
  return found;
}

// Runs in the page: every visible element child of each parent, outside inline SVG.
export const COLLECT_SIBLINGS = `(() => {
  const name = el => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '');
  const groups = [];
  for (const parent of [document.body, ...document.body.querySelectorAll('*')]) {
    if (parent.closest('svg')) continue;
    const boxes = [...parent.children].flatMap(c => {
      const s = getComputedStyle(c); const r = c.getBoundingClientRect();
      if (s.display === 'none' || s.display === 'contents' || s.visibility === 'hidden' || r.width <= 0 || r.height <= 0) return [];
      return [{ name: name(c), left: r.left, top: r.top, right: r.right, bottom: r.bottom, position: s.position }];
    });
    if (boxes.length > 1) groups.push({ parent: name(parent), boxes });
  }
  return groups;
})()`;
