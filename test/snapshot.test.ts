import { test, expect } from 'bun:test';
import * as schema from '../src/snapshot';
import fixture from '../fixtures/snapshot.json';
test('accepts complete recorded snapshot', () => expect<unknown>(schema.parseSnapshot(fixture)).toEqual(fixture));
test('rejects incomplete snapshot and nested records', () => {
  for (const key of Object.keys(fixture)) { const s: any = structuredClone(fixture); delete s[key]; expect(() => schema.parseSnapshot(s)).toThrow(); }
  for (const section of ['items','statusUpdates','prs','ci'] as const) {
    for (const key of Object.keys(fixture[section][0]!)) {
      const s: any = structuredClone(fixture); delete s[section][0][key]; expect(() => schema.parseSnapshot(s)).toThrow();
    }
  }
});
test('exports no mutation helpers', () => expect(Object.keys(schema).filter(k => /mutat|write|set|update|merge|comment|label/i.test(k))).toEqual([]));
