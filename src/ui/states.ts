// The seven delivery states. Each has one word and one unique glyph shape, so
// meaning never depends on color (WCAG 1.4.1). Color comes only from the
// --empire-state-* custom properties in tokens.css.
export type StateKey = 'progress' | 'review' | 'waiting' | 'stuck' | 'risk' | 'ci-red' | 'done';
export interface DeliveryState { key: StateKey; word: string; shape: string; token: string }

// Shapes are drawn in a 16 by 16 box with currentColor.
const SHAPES: Record<StateKey, string> = {
  progress: '<circle cx="8" cy="8" r="6.5" fill="currentColor"/>',
  review: '<circle cx="8" cy="8" r="5.75" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 1.5a6.5 6.5 0 0 0 0 13z" fill="currentColor"/>',
  waiting: '<path d="M8 1 15 8 8 15 1 8z" fill="currentColor"/>',
  stuck: '<rect x="2" y="2" width="12" height="12" fill="currentColor"/>',
  risk: '<path d="M8 1.5 15 14.5H1z" fill="currentColor"/>',
  'ci-red': '<path d="M3 3 13 13M13 3 3 13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square"/>',
  done: '<path d="M2 8.5 6 12.5 14 3.5" fill="none" stroke="currentColor" stroke-width="2.5"/>',
};

export const STATES: Record<StateKey, DeliveryState> = {
  progress: { key: 'progress', word: 'In progress', shape: SHAPES.progress, token: '--empire-state-progress' },
  review: { key: 'review', word: 'In review', shape: SHAPES.review, token: '--empire-state-review' },
  waiting: { key: 'waiting', word: 'Waiting on Rafael', shape: SHAPES.waiting, token: '--empire-state-waiting' },
  stuck: { key: 'stuck', word: 'Stuck', shape: SHAPES.stuck, token: '--empire-state-stuck' },
  risk: { key: 'risk', word: 'At risk', shape: SHAPES.risk, token: '--empire-state-risk' },
  'ci-red': { key: 'ci-red', word: 'CI red', shape: SHAPES['ci-red'], token: '--empire-state-ci-red' },
  done: { key: 'done', word: 'Done', shape: SHAPES.done, token: '--empire-state-done' },
};

export const STATE_ORDER: StateKey[] = ['progress', 'review', 'waiting', 'stuck', 'risk', 'ci-red', 'done'];

export function glyph(key: StateKey): string {
  return `<svg class="glyph" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" data-shape="${key}">${SHAPES[key]}</svg>`;
}

// Neutral queue marker for rows with no delivery state (Next, Backlog, No status).
// It is not an eighth state: a thin dashed ring, distinct in shape from the 7 glyphs.
export const QUEUE_MARKER_SHAPE = '<circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.25" stroke-dasharray="2.5 2"/>';
export function queueMarker(): string {
  return `<svg class="glyph" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" data-shape="queue">${QUEUE_MARKER_SHAPE}</svg>`;
}

// Failed runs. action_required is left out on purpose: the run waits for a manual
// approval and has not failed. skipped, stale and neutral are not failures either.
const CI_RED = new Set(['failure', 'timed_out', 'cancelled', 'startup_failure']);
export function ciState(conclusion: string | null): StateKey | null {
  if (conclusion === 'success') return 'done';
  return conclusion && CI_RED.has(conclusion) ? 'ci-red' : null;
}
