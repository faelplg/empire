import { test, expect } from 'bun:test';
import { readProject, graphql } from '../src/github/project-reader';
import fixture from '../fixtures/project.json';
import snapshot from '../fixtures/snapshot.json';
test('reads all Project pages, source timestamps, links and distinct repositories', async () => {
  let items = 0, updates = 0;
  const cursors: string[] = [];
  const result = await readProject(async args => {
    const query = args.find(a => a.startsWith('query='))!;
    cursors.push(args.find(a => a.startsWith('cursor=')) ?? 'first');
    expect(args.slice(0,2)).toEqual(['api','graphql']);
    if (query.includes('node(id:')) return { data: { node: { links: { pullRequests: fixture.links } } } };
    if (query.includes('statusUpdates(first:')) return { data: { user: { projectV2: { statusUpdates: fixture.updatePages[updates++] } } } };
    return { data: { user: { projectV2: { items: fixture.itemPages[items++] } } } };
  });
  expect<unknown>(result.items).toEqual(snapshot.items);
  expect<unknown>(result.statusUpdates).toEqual(snapshot.statusUpdates);
  expect(result.repositories).toEqual(['faelplg/radiant']); expect(items).toBe(2); expect(updates).toBe(2);
  expect(cursors).toContain('cursor=second'); expect(cursors).toContain('cursor=older');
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
test('linked pull requests paginate independently', async () => {
  let extraPages = 0;
  const end = {hasNextPage:false,endCursor:null};
  const inline = {nodes:[{url:'https://github.com/faelplg/radiant/pull/96'}],pageInfo:{hasNextPage:true,endCursor:'links2'}};
  const result = await readProject(async args => {
    const query = args.find(a => a.startsWith('query='))!;
    if (query.includes('node(id:')) {
      extraPages++; expect(args).toContain('cursor=links2');
      return {data:{node:{links:{pullRequests:{nodes:[{url:'https://github.com/faelplg/radiant/pull/97'}],pageInfo:end}}}}};
    }
    if (query.includes('statusUpdates(first:')) return {data:{user:{projectV2:{statusUpdates:{nodes:[],pageInfo:end}}}}};
    expect(query).toContain('pullRequests(first:100)');
    return {data:{user:{projectV2:{items:{nodes:[{...fixture.itemPages[0]!.nodes[0]!,links:{pullRequests:inline}}],pageInfo:end}}}}};
  });
  expect(result.items[0]?.linkedPRs).toEqual(['https://github.com/faelplg/radiant/pull/96','https://github.com/faelplg/radiant/pull/97']);
  expect(extraPages).toBe(1);
});
test('250 items without extra link pages use only four runner calls', async () => {
  let calls = 0;
  const all = Array.from({length:250},(_,i) => ({...fixture.itemPages[0]!.nodes[0]!,id:String(i)}));
  const result = await readProject(async args => {
    calls++; if (calls > 4) throw new Error('Unexpected per-item call');
    const query = args.find(a => a.startsWith('query='))!;
    if (query.includes('statusUpdates(first:')) return {data:{user:{projectV2:{statusUpdates:{nodes:[],pageInfo:{hasNextPage:false,endCursor:null}}}}}};
    expect(query).not.toContain('node(id:'); expect(query).toContain('pullRequests(first:100)');
    const cursor = args.find(a => a.startsWith('cursor='))?.slice(7);
    const offset = cursor ? Number(cursor) : 0;
    const next = offset+100 < all.length ? String(offset+100) : null;
    return {data:{user:{projectV2:{items:{nodes:all.slice(offset,offset+100),pageInfo:{hasNextPage:next!==null,endCursor:next}}}}}};
  });
  expect(result.items).toHaveLength(250); expect(calls).toBe(4);
});
test('ignores draft notes and redacted content without losing repository-backed items', async () => {
  const end = {hasNextPage:false,endCursor:null};
  const item = fixture.itemPages[0]!.nodes[0]!;
  const result = await readProject(async args => {
    const query = args.find(a => a.startsWith('query='))!;
    if (query.includes('node(id:')) return {data:{node:{links:null}}};
    if (query.includes('statusUpdates(first:')) return {data:{user:{projectV2:{statusUpdates:{nodes:[],pageInfo:end}}}}};
    return {data:{user:{projectV2:{items:{nodes:[{id:'draft',content:{}},{id:'redacted',content:null},item,
      {...item,id:'other',content:{...item.content,repository:{nameWithOwner:'faelplg/new-lab-repo'}}}],pageInfo:end}}}}};
  });
  expect(result.repositories).toEqual(['faelplg/new-lab-repo','faelplg/radiant']);
  expect(result.items).toHaveLength(2);
});
test('rejects reserved and invalid variable names before calling runner', async () => {
  let calls = 0;
  for (const key of ['query','operationName','variables','extensions','bad-name','1name','x=value']) {
    await expect(graphql(async () => { calls++; return {data:{}}; }, 'query { viewer { login } }', {[key]:'mutation { x }'})).rejects.toThrow();
  }
  expect(calls).toBe(0);
});
test('rejects mutation after a carriage-return comment', async () => {
  let calls = 0;
  await expect(graphql(async () => { calls++; return {data:{}}; }, '#\rmutation { x }')).rejects.toThrow();
  expect(calls).toBe(0);
});
test('rejects mutation after an escaped block-string delimiter', async () => {
  let calls = 0;
  const document = String.raw`fragment F on Query { a(x: """\""" """) } mutation { x } # """`;
  await expect(graphql(async () => { calls++; return {data:{}}; }, document)).rejects.toThrow();
  expect(calls).toBe(0);
});
test('rejects subscription before calling runner', async () => {
  let calls = 0;
  await expect(graphql(async () => { calls++; return {data:{}}; }, 'subscription { x }')).rejects.toThrow();
  expect(calls).toBe(0);
});
test('accepts query variables and ignores operation words inside strings and comments', async () => {
  let calls = 0;
  await graphql(async args => { calls++; expect(args).toContain('_name1=example'); return {data:{ok:true}}; },
    'query($_name1:String) { a(x:"mutation", y:"""subscription""") } # mutation\r\n', {_name1:'example'});
  expect(calls).toBe(1);
});
