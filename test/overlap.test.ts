// Self-test of the DOM audit's overlap detection, without a browser.
import { test, expect } from 'bun:test';
import { findOverlaps, ALLOWED_OVERLAPS, type Box } from '../scripts/overlap';

const box = (name: string, left: number, top: number, width: number, height: number, position = 'static'): Box =>
  ({ name, left, top, right: left + width, bottom: top + height, position });

test('flags two overlapping static siblings', () => {
  expect(findOverlaps([{ parent: 'ul.rows', boxes: [box('li.row', 0, 0, 100, 50), box('li.row', 0, 40, 100, 50)] }]))
    .toEqual(['ul.rows > li.row (static) / li.row (static)']);
});

test('flags positioned siblings: absolute, fixed and sticky blocks are not exempt', () => {
  for (const position of ['absolute', 'fixed', 'sticky']) {
    const found = findOverlaps([{ parent: 'body', boxes: [box('header.band', 0, 0, 1280, 80, position), box('div.page', 0, 60, 1280, 900)] }]);
    expect(found).toEqual([`body > header.band (${position}) / div.page (static)`]);
  }
});

test('touching or sub-pixel contact is not an overlap, and groups are independent', () => {
  expect(findOverlaps([
    { parent: 'div.a', boxes: [box('p.x', 0, 0, 100, 20), box('p.y', 0, 20, 100, 20), box('p.z', 100, 0, 50, 20)] },
    { parent: 'div.b', boxes: [box('p.x', 0, 0, 100, 20), box('p.y', 0, 19.6, 100, 20)] },
  ])).toEqual([]);
});

test('only an explicitly allowlisted pair may overlap, in either order and only under its parent', () => {
  const boxes = [box('span.badge', 0, 0, 40, 20, 'absolute'), box('a.card', 0, 0, 200, 100)];
  const allowed = [{ parent: 'li.card', a: 'a.card', b: 'span.badge', reason: 'badge pinned on the card corner' }];
  expect(findOverlaps([{ parent: 'li.card', boxes }], allowed)).toEqual([]);
  expect(findOverlaps([{ parent: 'li.other', boxes }], allowed)).toHaveLength(1);
  expect(findOverlaps([{ parent: 'li.card', boxes }])).toHaveLength(1);
  expect(ALLOWED_OVERLAPS).toEqual([]);
});
