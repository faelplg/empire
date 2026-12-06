import { test, expect, spyOn } from 'bun:test';
import { withinTestBudget } from './support/time-budget';
import { ghRunner, graphql, withDeadline } from '../src/github/client';

test('GraphQL rejects a runner that never resolves within the per-call deadline', async () => {
  const started = performance.now();
  await expect(withinTestBudget(graphql(() => new Promise(() => {}), 'query { viewer { login } }', {}, 75)))
    .rejects.toThrow('GitHub read timed out');
  expect(performance.now() - started).toBeLessThan(500);
}, 1000);

test('runner deadline preserves successful results and upstream failures', async () => {
  expect(await withDeadline(async () => ({ok:true}), 75)([])).toEqual({ok:true});
  await expect(withDeadline(async () => { throw new Error('upstream failed'); }, 75)([]))
    .rejects.toThrow('upstream failed');
});

test('gh deadline kills and reaps the spawned process', async () => {
  // Replace gh with a real local process that keeps its output pipes open.
  const child = Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'], {stdout:'pipe',stderr:'pipe'});
  const spawn = spyOn(Bun, 'spawn').mockReturnValue(child as any);
  try {
    await expect(withDeadline(ghRunner, 75)(['api','graphql'])).rejects.toThrow('GitHub read timed out');
    await withinTestBudget(child.exited);
    expect(child.signalCode).toBe('SIGKILL');
  } finally {
    spawn.mockRestore();
    child.kill('SIGKILL');
    await withinTestBudget(child.exited);
  }
}, 1000);
