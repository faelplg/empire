import { test, expect } from 'bun:test';
import * as schema from '../src/snapshot';
import fixture from '../fixtures/snapshot.json';
test('accepts complete offline snapshot', () => expect<unknown>(schema.parseSnapshot(fixture)).toEqual(fixture));
test('rejects incomplete snapshot and nested records', () => {
  for (const key of Object.keys(fixture)) { const s: any = structuredClone(fixture); delete s[key]; expect(() => schema.parseSnapshot(s)).toThrow(); }
  for (const section of ['items','statusUpdates','prs','ci'] as const) {
    // status_changed_at is the one item field that may be left out: absent means null (see below).
    for (const key of Object.keys(fixture[section][0]!).filter(k => k !== 'status_changed_at')) {
      const s: any = structuredClone(fixture); delete s[section][0][key]; expect(() => schema.parseSnapshot(s)).toThrow();
    }
  }
});
test('exports no mutation helpers', () => expect(Object.keys(schema).filter(k => /mutat|write|set|update|merge|comment|label/i.test(k))).toEqual([]));
test('validates recorded live reader output without contacting GitHub', async () => {
  const recorded = await Bun.file(new URL('../fixtures/recorded-snapshot.json',import.meta.url)).json();
  const snapshot = schema.parseSnapshot(recorded);
  expect(snapshot.items.length).toBeGreaterThan(0);
  expect(snapshot.ci.some(c => c.repository === 'faelplg/faelplg.github.io' && c.defaultBranch === 'master')).toBe(true);
  expect(snapshot.statusUpdates.length).toBeGreaterThan(0);
});
test('rejects completed CI with a null URL or default branch', () => {
  for (const field of ['url','defaultBranch'] as const) {
    const s = structuredClone(schema.parseSnapshot(fixture)); s.ci[0]!.status = 'completed'; s.ci[0]![field] = null;
    expect(() => schema.parseSnapshot(s)).toThrow('Incomplete CI');
  }
});

test('an item that omits status_changed_at reads as null', () => {
  const s = structuredClone(fixture) as { items: Record<string, unknown>[] };
  delete s.items[0]!.status_changed_at;
  expect(schema.parseSnapshot(s).items[0]!.status_changed_at).toBeNull();
});

test('prsUnread is optional: absent parses, a string list parses, anything else is refused', async () => {
  const { parseSnapshot } = await import('../src/snapshot');
  const base = (await import('../fixtures/snapshot.json')).default;
  expect(parseSnapshot(structuredClone(base)).prsUnread).toBeUndefined();
  expect(parseSnapshot({ ...structuredClone(base), prsUnread: ['faelplg/aikm'] }).prsUnread).toEqual(['faelplg/aikm']);
  for (const bad of [null, 'faelplg/aikm', [1]]) expect(() => parseSnapshot({ ...structuredClone(base), prsUnread: bad })).toThrow();
});
