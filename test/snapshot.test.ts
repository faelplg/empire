import { test, expect } from 'bun:test';
import * as schema from '../src/snapshot';
import fixture from '../fixtures/snapshot.json';
test('accepts complete offline snapshot', () => expect<unknown>(schema.parseSnapshot(fixture)).toEqual(fixture));
test('rejects incomplete snapshot and nested records', () => {
  for (const key of Object.keys(fixture)) { const s: any = structuredClone(fixture); delete s[key]; expect(() => schema.parseSnapshot(s)).toThrow(); }
  for (const section of ['items','statusUpdates','prs','ci'] as const) {
    for (const key of Object.keys(fixture[section][0]!)) {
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
