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

// Harness states from `demerzel status` (U7), in Demerzel's own words. Each Demerzel
// task shows its state as a word plus one of these glyphs (issue #10, section 3).
// They are agent states, not module statuses: body text color only, and shapes
// unlike the five status glyphs.
export type HarnessKey = 'working' | 'blocked' | 'idle' | 'unknown' | 'lost' | 'launching' | 'interrupted' | 'launch-failed';
export const HARNESS_ORDER: HarnessKey[] = ['working', 'blocked', 'idle', 'unknown', 'lost', 'launching', 'interrupted', 'launch-failed'];
export const HARNESS_TOKEN = '--ft-fg';
export const HARNESS_WORDS: Record<HarnessKey, string> = {
  working: 'Working', blocked: 'Blocked', idle: 'Idle', unknown: 'Unknown', lost: 'Lost',
  launching: 'Launching', interrupted: 'Interrupted', 'launch-failed': 'Launch failed',
};
export const HARNESS_SHAPES: Record<HarnessKey, string> = {
  working: '<path d="M4 2 14 8 4 14z" fill="currentColor"/>',
  blocked: '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M4.5 8h7" fill="none" stroke="currentColor" stroke-width="2"/>',
  idle: '<path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" fill="currentColor"/>',
  unknown: '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="2" fill="currentColor"/>',
  lost: '<rect x="2.75" y="2.75" width="10.5" height="10.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 13 13 3" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  launching: '<path d="M3 2h10L3 14h10z" fill="currentColor"/>',
  interrupted: '<path d="M8 2a6 6 0 1 0 6 6" fill="none" stroke="currentColor" stroke-width="2"/>',
  'launch-failed': '<path d="M5.5 1.5h5l4 4v5l-4 4h-5l-4-4v-5z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 4.5v4.5M8 10.5v1.5" fill="none" stroke="currentColor" stroke-width="1.75"/>',
};
export function harnessGlyph(key: HarnessKey): string {
  return `<svg class="glyph" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" data-shape="harness-${key}">${HARNESS_SHAPES[key]}</svg>`;
}
