// Module status vocabulary (issue #10, section 3). Five keys, each with one word
// and one unique glyph shape, so meaning never depends on color (WCAG 1.4.1).
// Color is reinforcement only, from existing tokens in tokens.css.
// Temporary inside Empire, see docs/adr/0001-temporary-overview-components.md.
export type StatusKey = 'attention' | 'blocked' | 'risk' | 'nodata' | 'ok';
export interface Status { key: StatusKey; word: string; shape: string; token: string }

// Priority order of the page: DOM order = visual order = tab order follows it.
export const STATUS_ORDER: StatusKey[] = ['attention', 'blocked', 'risk', 'nodata', 'ok'];

// Shapes are drawn in a 16 by 16 box with currentColor.
const SHAPES: Record<StatusKey, string> = {
  attention: '<path d="M8 1 15 8 8 15 1 8z" fill="currentColor"/>',
  blocked: '<rect x="2" y="2" width="12" height="12" fill="currentColor"/>',
  risk: '<path d="M8 1.5 15 14.5H1z" fill="currentColor"/>',
  nodata: '<circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.5 2"/>',
  ok: '<path d="M2 8.5 6 12.5 14 3.5" fill="none" stroke="currentColor" stroke-width="2.5"/>',
};

const status = (key: StatusKey, word: string, token: string): Status => ({ key, word, shape: SHAPES[key], token });
export const STATUSES: Record<StatusKey, Status> = {
  attention: status('attention', 'Needs you', '--empire-state-waiting'),
  blocked: status('blocked', 'Blocked', '--empire-state-stuck'),
  risk: status('risk', 'At risk', '--empire-state-risk'),
  nodata: status('nodata', 'No data', '--ft-fg-muted'),
  ok: status('ok', 'Ok', '--empire-state-done'),
};

export const rank = (key: StatusKey) => STATUS_ORDER.indexOf(key);
// The worst of a list of statuses; an empty list is ok.
export function worst(keys: StatusKey[]): StatusKey {
  return keys.reduce<StatusKey>((a, b) => rank(b) < rank(a) ? b : a, 'ok');
}

export function statusGlyph(key: StatusKey): string {
  return `<svg class="glyph" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" data-shape="${key}">${SHAPES[key]}</svg>`;
}

// Harness states from `demerzel status`, in Demerzel's own words. Shown as text in
// a Demerzel item's meta line; the item's status chip carries the glyph.
export const HARNESS_WORDS = {
  working: 'Working', blocked: 'Blocked', idle: 'Idle', unknown: 'Unknown', lost: 'Lost',
  launching: 'Launching', interrupted: 'Interrupted', 'launch-failed': 'Launch failed',
} as const;
