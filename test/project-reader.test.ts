import { test, expect } from 'bun:test';
import { readProject, graphql } from '../src/github/project-reader';
import fixture from '../fixtures/project.json';
import snapshot from '../fixtures/snapshot.json';
test('reads all Project pages, source timestamps, links and distinct repositories', async () => {
  let items = 0, updates = 0;
  const result = await readProject(async args => {
    const query = args.find(a => a.startsWith('query='))!;
    expect(args.slice(0,2)).toEqual(['api','graphql']);
    if (query.includes('node(id:')) return { data: { node: { links: { pullRequests: fixture.links } } } };
    if (query.includes('statusUpdates(first:')) return { data: { user: { projectV2: { statusUpdates: fixture.updatePages[updates++] } } } };
    return { data: { user: { projectV2: { items: fixture.itemPages[items++] } } } };
  });
  expect<unknown>(result.items).toEqual(snapshot.items);
  expect<unknown>(result.statusUpdates).toEqual(snapshot.statusUpdates);
  expect(result.repositories).toEqual(['faelplg/radiant']); expect(items).toBe(2); expect(updates).toBe(2);
});
test('refuses mutation before invoking runner', async () => {
  let calls = 0;
  for (const query of ['mutation { dangerous }', '# read\n mutation Change { dangerous }', 'query { viewer { login } } mutation { dangerous }']) {
    await expect(graphql(async () => { calls++; return {data:{}}; }, query)).rejects.toThrow();
  }
  expect(calls).toBe(0);
});
test('GraphQL errors fail the read', async () => {
  await expect(graphql(async () => ({errors:[{message:'failed'}]}), 'query { viewer { login } }')).rejects.toThrow();
});
