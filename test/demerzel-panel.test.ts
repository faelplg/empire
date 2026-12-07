// U7: the read-only Demerzel status panel (issue #5, AC1 to AC5).
// Only fixtures and throwaway local scripts run here: no Demerzel, no herdr.
import { test, expect, afterAll, spyOn } from 'bun:test';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  STATUS_ARGS, DEMERZEL_TIMEOUT_MS, DEMERZEL_BUDGET_MS, DEMERZEL_DEADLINE_MS, DEMERZEL_GRACE_MS, MAX_STATUS_BYTES, MAX_CONCURRENT_READS, demerzelConfig, readDemerzel, registryFor, mainCheckout, spawnStatus, toProjectStatus, parseEnvelope,
  type DemerzelConfig, type DemerzelPanel, type DemerzelSource, type Spawn, type RunResult,
} from '../src/demerzel';
import { buildOverview } from '../src/overview';
import { parseSnapshot } from '../src/snapshot';
import { renderOverviewPage, demerzelBlock, harnessBadge } from '../src/ui/render';
import { HARNESS_ORDER, HARNESS_STATES } from '../src/ui/states';
import { createHandler } from '../src/server';
import raw from '../fixtures/snapshot.json';
import statusFixture from '../fixtures/demerzel-status.json';
import refusalFixture from '../fixtures/demerzel-refusal.json';

const snapshot = parseSnapshot(structuredClone(raw));
const now = new Date('2026-12-05T18:00:00Z');
const STATUS = JSON.stringify(statusFixture);
const REFUSAL = JSON.stringify(refusalFixture);
const text = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
const page = (panel: DemerzelPanel | null) => renderOverviewPage(buildOverview(snapshot, now, panel), { now });
const healthOf = (html: string) => html.slice(html.indexOf('<aside class="health"'), html.indexOf('</aside>'));
const blockOf = (html: string) => {
  const health = healthOf(html); const start = health.indexOf('<h3>Demerzel tasks</h3>');
  return start < 0 ? '' : health.slice(start, health.indexOf('<h3>Bots</h3>'));
};
const read = (...projects: ReturnType<typeof toProjectStatus>[]): DemerzelPanel => ({ kind: 'read', readAt: now.toISOString(), projects });
const exited = (code: number, stdout: string): RunResult => ({ kind: 'exited', code, stdout });

// A throwaway Mac layout: checkouts under <root>/checkouts, Demerzel state under <root>/state.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'empire-demerzel-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));
function layout(name: string, { registry = true, git = true, repos = ['radiant'] } = {}): DemerzelConfig {
  const base = join(root, name); const checkouts = join(base, 'checkouts'); const state = join(base, 'state', 'demerzel');
  for (const repo of repos) {
    const checkout = join(checkouts, 'faelplg', repo);
    mkdirSync(checkout, { recursive: true });
    if (git) mkdirSync(join(checkout, '.git'));
    if (registry) {
      const key = `${repo}-${createHash('sha256').update(checkout).digest('hex').slice(0, 12)}`;
      mkdirSync(join(state, 'projects', key, 'tasks'), { recursive: true });
    }
  }
  return { stateRoot: state, checkoutsRoot: checkouts, bin: 'demerzel', timeoutMs: DEMERZEL_TIMEOUT_MS, budgetMs: DEMERZEL_BUDGET_MS, maxBytes: MAX_STATUS_BYTES };
}
function recorder(result: RunResult = exited(1, STATUS)) {
  const calls: { argv: string[]; cwd: string; timeoutMs: number; maxBytes: number }[] = [];
  const spawn: Spawn = async (argv, options) => { calls.push({ argv, ...options }); return result; };
  return { calls, spawn };
}
function script(name: string, body: string): string {
  const path = join(root, name); writeFileSync(path, `#!/bin/sh\n${body}\n`); chmodSync(path, 0o755); return path;
}

// AC1: a fixture of the envelope shows tasks and harness attention states, word plus glyph.

test('AC1: the fixture envelope shows open tasks with a harness state word and glyph, attention first', () => {
  const status = toProjectStatus('faelplg/radiant', exited(1, STATUS));
  expect(status.outcome).toBe('read');
  if (status.outcome !== 'read') return;
  expect(status.closed).toBe(1);
  expect(status.tasks.map(t => [t.id, t.state, t.attention])).toEqual([
    ['TC-0007.2', 'blocked', true], ['TC-0007.4', 'idle', true], ['TC-0007.5', 'lost', true], ['TC-0007.6', 'unknown', true],
    ['TC-0007.8', 'interrupted', true], ['TC-0007.9', 'launch-failed', true],
    ['TC-0007.1', 'working', false], ['TC-0007.3', 'idle', false], ['TC-0007.7', 'launching', false],
  ]);
  const block = blockOf(page(read(status)));
  expect(text(block)).toContain('radiant 9 open tasks, 6 need attention, 1 closed');
  expect(text(block)).toMatch(/read at 15:00 from demerzel status/);
  const rows = [...block.matchAll(/<li class="demerzel__row"><span class="demerzel__meta"><span class="demerzel__task">([^<]+)<\/span>([\s\S]*?)<\/li>/g)];
  expect(rows.map(r => r[1])).toEqual(status.tasks.map(t => t.id));
  for (const [, id, row] of rows) {
    const task = status.tasks.find(t => t.id === id)!;
    // Word plus glyph: a visible word and a hidden, state-specific shape.
    expect(row).toContain(`data-shape="harness-${task.state}"`);
    expect(row).toContain(`<span class="state__word">${HARNESS_STATES[task.state].word}</span>`);
    expect(row).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(row!.includes('needs attention')).toBe(task.attention);
  }
  expect(text(block)).toContain('TC-0007.3 codex Idle report ready');
  expect(text(block)).toContain('TC-0007.4 codex Idle no report needs attention');
  expect(text(block)).toContain('TC-0007.2 claude-code Blocked needs attention');
  // Closed tasks are counted, not listed.
  expect(block).not.toContain('TC-0006.1');
});

test('AC1: readDemerzel finds the registry the way Demerzel keys it and reads that checkout', async () => {
  const config = layout('found');
  const { calls, spawn } = recorder();
  const panel = await readDemerzel(['faelplg/radiant', 'faelplg/empire', 'faelplg/radiant'], config, spawn, () => now);
  expect(calls).toEqual([{ argv: ['demerzel', 'status', '--all', '--json'], cwd: join(config.checkoutsRoot, 'faelplg', 'radiant'),
    timeoutMs: expect.any(Number), maxBytes: MAX_STATUS_BYTES }]);
  // Each command gets what is left of the whole read's budget, never more than the timeout.
  expect(calls[0]!.timeoutMs).toBeLessThanOrEqual(DEMERZEL_TIMEOUT_MS);
  expect(calls[0]!.timeoutMs).toBeGreaterThan(DEMERZEL_TIMEOUT_MS - 1000);
  expect(panel).toMatchObject({ kind: 'read', readAt: now.toISOString(), projects: [{ repository: 'faelplg/radiant', outcome: 'read' }] });
});

// Test-only git, never in src: builds a real main checkout and linked worktree.
function git(cwd: string, ...args: string[]): string {
  const run = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`);
  return run.stdout.toString().trim();
}

test('a linked worktree resolves to its main checkout exactly as git (and so Demerzel) does', async () => {
  const base = join(root, 'worktrees'); const checkouts = join(base, 'checkouts'); const state = join(base, 'state', 'demerzel');
  const main = join(base, 'main', 'radiant'); mkdirSync(main, { recursive: true });
  git(main, 'init', '-q'); git(main, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'init');
  // The board checkout at <root>/<owner>/<name> is a linked worktree of the main checkout.
  const linked = join(checkouts, 'faelplg', 'radiant'); mkdirSync(join(checkouts, 'faelplg'), { recursive: true });
  git(main, 'worktree', 'add', '-q', linked, '-b', 'side');
  const common = git(linked, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  expect(mainCheckout(linked)).toBe(join(realpathSync(common), '..'));
  expect(mainCheckout(linked)).toBe(realpathSync(main));
  expect(mainCheckout(main)).toBe(realpathSync(main));
  // A worktree written with a relative gitdir resolves the same way.
  const relative = join(base, 'relative'); mkdirSync(relative);
  writeFileSync(join(relative, '.git'), `gitdir: ../main/radiant/.git/worktrees/radiant\n`);
  expect(mainCheckout(relative)).toBe(realpathSync(main));
  // A submodule-style gitdir (no commondir, not named .git) is not a project, as for Demerzel.
  const submodule = join(base, 'submodule'); mkdirSync(join(base, 'modules', 'x'), { recursive: true }); mkdirSync(submodule);
  writeFileSync(join(submodule, '.git'), `gitdir: ${join(base, 'modules', 'x')}\n`);
  expect(mainCheckout(submodule)).toBeNull();
  // The registry is the main checkout's; the status read runs in the linked worktree.
  const real = realpathSync(main);
  mkdirSync(join(state, 'projects', `radiant-${createHash('sha256').update(real).digest('hex').slice(0, 12)}`), { recursive: true });
  expect(registryFor(linked, state)?.checkout).toBe(realpathSync(linked));
  const { calls, spawn } = recorder();
  const panel = await readDemerzel(['faelplg/radiant'], { stateRoot: state, checkoutsRoot: checkouts, bin: 'demerzel', timeoutMs: DEMERZEL_TIMEOUT_MS, budgetMs: DEMERZEL_BUDGET_MS, maxBytes: MAX_STATUS_BYTES }, spawn);
  expect(panel.kind).toBe('read');
  expect(calls.map(c => c.cwd)).toEqual([realpathSync(linked)]);
});

test('the configuration follows Demerzel: XDG_STATE_HOME when absolute, else ~/.local/state', () => {
  expect(demerzelConfig({ HOME: '/Users/x' })).toEqual({ stateRoot: '/Users/x/.local/state/demerzel', checkoutsRoot: '/Users/x/workspaces/github', bin: 'demerzel', timeoutMs: DEMERZEL_TIMEOUT_MS, budgetMs: DEMERZEL_BUDGET_MS, maxBytes: MAX_STATUS_BYTES });
  expect(demerzelConfig({ HOME: '/Users/x', XDG_STATE_HOME: '/s', EMPIRE_CHECKOUTS_ROOT: '/c', EMPIRE_DEMERZEL_BIN: '/opt/demerzel' }))
    .toMatchObject({ stateRoot: '/s/demerzel', checkoutsRoot: '/c', bin: '/opt/demerzel' });
  expect(demerzelConfig({ HOME: '/Users/x', XDG_STATE_HOME: 'relative' })?.stateRoot).toBe('/Users/x/.local/state/demerzel');
  expect(demerzelConfig({})).toBeNull();
});

// AC2: no registry, a missing or refused command, a timeout or bad output never break the overview.

test('AC2: with no registry nothing is spawned and the block explains the absence', async () => {
  for (const config of [layout('no-registry', { registry: false }), layout('not-main-checkout', { git: false }), null]) {
    const { calls, spawn } = recorder();
    const panel = await readDemerzel(['faelplg/radiant', 'faelplg/missing', '../escape/x', 'not a repo'], config, spawn);
    expect(panel).toEqual({ kind: 'no-registry' });
    expect(calls).toEqual([]);
  }
  expect(registryFor(join(root, 'nowhere'), join(root, 'state'))).toBeNull();
  const html = page({ kind: 'no-registry' });
  expect(text(blockOf(html))).toContain("No Demerzel registry for the board's repositories on this Mac, so no task is shown.");
  // The rest of the overview is intact.
  for (const part of ['Waiting on Rafael: 2 of 3 PRs', 'Milestones at risk', 'Now', 'Next', 'Later', 'CI on the default branch', 'Bot routines']) expect(text(html)).toContain(part);
});

test('AC2: without a Demerzel read the block is absent and the rest renders', () => {
  const html = page(null);
  expect(html).not.toContain('Demerzel');
  expect(text(healthOf(html))).toContain('CI on the default branch');
});

test('AC2: a missing command, a refusal, a timeout, bad output and a crash each say why in text', () => {
  const cases: [RunResult, string][] = [
    [{ kind: 'missing' }, 'radiant not read: the demerzel command was not found on this Mac.'],
    [exited(2, REFUSAL), 'radiant not read: Demerzel refused the status read (backend-unavailable).'],
    [{ kind: 'timeout' }, 'radiant not read: Demerzel did not answer in time.'],
    [{ kind: 'too-large' }, 'radiant not read: Demerzel answered with more output than Empire reads.'],
    [exited(0, 'not json'), 'radiant not read: Demerzel answered with output Empire could not read.'],
    [exited(1, REFUSAL), 'radiant not read: Demerzel answered with output Empire could not read.'],
    [exited(2, STATUS), 'radiant not read: Demerzel answered with output Empire could not read.'],
    [exited(0, STATUS.replace('"working"', '"dancing"')), 'radiant not read: Demerzel answered with output Empire could not read.'],
    [exited(0, JSON.stringify({ ...statusFixture, command: 'dispatch' })), 'radiant not read: Demerzel answered with output Empire could not read.'],
    [exited(137, ''), 'radiant not read: the demerzel status command failed.'],
    [{ kind: 'failed' }, 'radiant not read: the demerzel status command failed.'],
  ];
  for (const [result, message] of cases) {
    const block = blockOf(page(read(toProjectStatus('faelplg/radiant', result))));
    expect(text(block)).toContain(message);
    expect(block).not.toContain('class="state ');
  }
  // A refusal code that is not a plain code is not echoed into the page.
  expect(parseEnvelope(JSON.stringify({ ...refusalFixture, refusal: { code: '<script>' } }))).toBeNull();
  expect(text(demerzelBlock({ kind: 'unavailable' }))).toContain('Demerzel status could not be read, so no task is shown.');
});

// A process is gone once signal 0 can no longer reach it.
function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
async function gone(pids: number[]): Promise<boolean> {
  for (let i = 0; i < 50 && pids.some(alive); i++) await Bun.sleep(10);
  return !pids.some(alive);
}
const pidsIn = (path: string) => readFileSync(path, 'utf8').trim().split(/\s+/).map(Number);
const limits = (timeoutMs: number, maxBytes = MAX_STATUS_BYTES) => ({ cwd: root, timeoutMs, maxBytes });

test('AC2: the real spawner reports a missing binary and reads a valid command in full', async () => {
  expect(await spawnStatus([join(root, 'no-such-demerzel'), ...STATUS_ARGS], limits(1000))).toEqual({ kind: 'missing' });
  const fixturePath = join(root, 'status.json'); writeFileSync(fixturePath, STATUS);
  const good = script('fixture-demerzel', `[ "$*" = "status --all --json" ] || exit 99\ncat '${fixturePath}'\nexit 1`);
  const result = await spawnStatus([good, ...STATUS_ARGS], limits(2000));
  expect(result).toEqual({ kind: 'exited', code: 1, stdout: STATUS });
  expect(toProjectStatus('faelplg/radiant', result).outcome).toBe('read');
  // Output exactly at the limit is still read.
  expect(await spawnStatus([good, ...STATUS_ARGS], limits(2000, Buffer.byteLength(STATUS)))).toMatchObject({ kind: 'exited', code: 1 });
});

test('AC2: on a timeout the command, its children and its output read are stopped and reaped', async () => {
  // The timeout leaves sh ample time to write its PIDs even on a loaded machine.
  // The command hands its stdout to a child and waits: killing only the command would leave the pipe open.
  const pids = join(root, 'hung.pids');
  const hung = script('hung-demerzel', `sleep 30 &\necho "$$ $!" > '${pids}'\nwait`);
  let started = Date.now();
  expect(await spawnStatus([hung, ...STATUS_ARGS], limits(1500))).toEqual({ kind: 'timeout' });
  expect(Date.now() - started).toBeLessThan(3000);
  expect(await gone(pidsIn(pids))).toBe(true);
  // The command closes stdout early and then hangs: the timeout still covers its exit.
  const closedPids = join(root, 'closed.pids');
  const closed = script('closed-demerzel', `echo "$$" > '${closedPids}'\nexec >&-\nsleep 30`);
  started = Date.now();
  expect(await spawnStatus([closed, ...STATUS_ARGS], limits(1500))).toEqual({ kind: 'timeout' });
  expect(Date.now() - started).toBeLessThan(3000);
  expect(await gone(pidsIn(closedPids))).toBe(true);
});

test('AC2: output past the byte limit stops the read at once and kills and reaps the command', async () => {
  const pids = join(root, 'noisy.pids');
  const noisy = script('noisy-demerzel', `echo "$$" > '${pids}'\nexec yes '{"ok":true}'`);
  const started = Date.now();
  expect(await spawnStatus([noisy, ...STATUS_ARGS], limits(5000, 64_000))).toEqual({ kind: 'too-large' });
  expect(Date.now() - started).toBeLessThan(2000);
  expect(await gone(pidsIn(pids))).toBe(true);
  // A large envelope that completes is refused the same way, never parsed.
  const big = join(root, 'big.json'); writeFileSync(big, JSON.stringify({ ...statusFixture, tasks: Array(400).fill(statusFixture.tasks[0]) }));
  const finished = script('big-demerzel', `cat '${big}'\nexit 0`);
  expect(await spawnStatus([finished, ...STATUS_ARGS], limits(5000, 64_000))).toEqual({ kind: 'too-large' });
});

test('AC2: oversized output through the overview handler still serves the full page with HTTP 200', async () => {
  const config = layout('oversized');
  const noisy = script('endless-demerzel', `exec yes '{"ok":true,"command":"status","tasks":['`);
  // The board lists radiant among its repositories, as the live snapshot does.
  const board = { ...snapshot, ci: [...snapshot.ci, { ...snapshot.ci[0]!, repository: 'faelplg/radiant' }] };
  const handle = createHandler(async () => board, () => now, { demerzel: repositories => readDemerzel(repositories, { ...config, bin: noisy }) });
  const started = Date.now();
  const response = await handle(new Request('http://127.0.0.1/'));
  expect(response.status).toBe(200);
  expect(Date.now() - started).toBeLessThan(DEMERZEL_TIMEOUT_MS);
  const html = await response.text();
  expect(text(blockOf(html))).toContain('radiant not read: Demerzel answered with more output than Empire reads.');
  for (const part of ['Waiting on Rafael: 2 of 3 PRs', 'Milestones at risk', 'Current wave', 'CI on the default branch', 'Bot routines']) expect(text(html)).toContain(part);
});

test('the per-command timeout and the whole-read budget are separate, and fit inside the server deadline', () => {
  expect(DEMERZEL_TIMEOUT_MS).toBe(3_000);
  expect(DEMERZEL_DEADLINE_MS).toBe(4_000);
  expect(DEMERZEL_GRACE_MS).toBe(500);
  expect(DEMERZEL_BUDGET_MS).toBe(DEMERZEL_DEADLINE_MS - DEMERZEL_GRACE_MS);
  expect(DEMERZEL_BUDGET_MS).toBeGreaterThan(DEMERZEL_TIMEOUT_MS);
});

test('AC2: at most four commands run at once, and later batches of healthy commands are not cut at the per-command timeout', async () => {
  const repos = Array.from({ length: 9 }, (_, i) => `repo${i}`);
  // Each command answers in 150 ms, under its 200 ms timeout; three batches take
  // about 450 ms, more than one timeout but inside the whole-read budget.
  const config = { ...layout('many', { repos }), timeoutMs: 200, budgetMs: 2000 };
  let running = 0; let peak = 0; const given: number[] = [];
  const spawn: Spawn = async (_argv, { timeoutMs }) => {
    given.push(timeoutMs); running++; peak = Math.max(peak, running);
    await Bun.sleep(150); running--; return exited(0, STATUS);
  };
  const panel = await readDemerzel(repos.map(r => `faelplg/${r}`), config, spawn);
  expect(MAX_CONCURRENT_READS).toBe(4);
  expect(peak).toBe(4);
  expect(given.length).toBe(9);
  for (const timeoutMs of given) expect(timeoutMs).toBe(200);
  expect(panel.kind === 'read' && panel.projects.map(p => p.outcome)).toEqual(Array(9).fill('read'));
});

test('AC2: the whole-read budget bounds the read: projects after it time out without starting a process', async () => {
  const repos = Array.from({ length: 9 }, (_, i) => `slow${i}`);
  const config = { ...layout('budget', { repos }), timeoutMs: 1000, budgetMs: 200 };
  const given: number[] = [];
  // Each fake command hangs until just past the timeout it was given.
  const spawn: Spawn = async (_argv, { timeoutMs }) => { given.push(timeoutMs); await Bun.sleep(timeoutMs + 5); return { kind: 'timeout' }; };
  const started = Date.now();
  const panel = await readDemerzel(repos.map(r => `faelplg/${r}`), config, spawn);
  // The first four get only what is left of the budget; the other five start nothing.
  expect(given.length).toBe(4);
  for (const timeoutMs of given) expect(timeoutMs).toBeLessThanOrEqual(200);
  expect(Date.now() - started).toBeLessThan(800);
  expect(panel.kind === 'read' && panel.projects.map(p => p.outcome)).toEqual(Array(9).fill('timeout'));
});

test('AC2: through the server, every Demerzel failure still serves the full overview with HTTP 200', async () => {
  const sources: [string, () => Promise<DemerzelPanel>][] = [
    ['no registry', async () => ({ kind: 'no-registry' })],
    ['throws', async () => { throw new Error('demerzel exploded'); }],
    ['never answers', () => new Promise<DemerzelPanel>(() => {})],
    ['missing command', async () => read(toProjectStatus('faelplg/radiant', { kind: 'missing' }))],
  ];
  for (const [name, source] of sources) {
    const handle = createHandler(async () => snapshot, () => now, { demerzel: source, demerzelDeadlineMs: 150, demerzelGraceMs: 50 });
    const started = Date.now();
    const response = await handle(new Request('http://127.0.0.1/'));
    expect(response.status, name).toBe(200);
    expect(Date.now() - started, name).toBeLessThan(2000);
    const html = await response.text();
    for (const part of ['Waiting on Rafael: 2 of 3 PRs', 'Milestones at risk', 'Current wave', 'CI on the default branch']) expect(text(html), name).toContain(part);
    expect(html).toContain('<h3>Demerzel tasks</h3>');
    expect(html).not.toContain('demerzel exploded');
    const projections = await (await handle(new Request('http://127.0.0.1/api/projections'))).json() as { demerzel: DemerzelPanel; waitingOnRafael: { n: number } };
    expect(projections.waitingOnRafael.n).toBe(2);
    expect(projections.demerzel.kind).toMatch(/^(no-registry|unavailable|read)$/);
  }
});

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await Bun.sleep(10);
  return check();
}

test('AC2: aborting the signal stops a running command, reaps its process group, and starts none after', async () => {
  const pids = join(root, 'aborted.pids');
  const hung = script('abortable-demerzel', `sleep 30 &\necho "$$ $!" > '${pids}'\nwait`);
  const controller = new AbortController();
  const run = spawnStatus([hung, ...STATUS_ARGS], { ...limits(10_000), signal: controller.signal });
  expect(await until(() => existsSync(pids) && pidsIn(pids).length === 2)).toBe(true);
  const started = Date.now();
  controller.abort();
  expect(await run).toEqual({ kind: 'timeout' });
  expect(Date.now() - started).toBeLessThan(2000);
  expect(await gone(pidsIn(pids))).toBe(true);
  // Already aborted: nothing is started at all.
  const marker = join(root, 'never-started');
  const marking = script('marking-demerzel', `touch '${marker}'`);
  expect(await spawnStatus([marking, ...STATUS_ARGS], { ...limits(1000), signal: controller.signal })).toEqual({ kind: 'timeout' });
  await Bun.sleep(100);
  expect(existsSync(marker)).toBe(false);
});

test('AC2: an aborted readDemerzel stops its running commands and starts no queued one', async () => {
  const repos = Array.from({ length: 9 }, (_, i) => `queued${i}`);
  const config = layout('aborted-read', { repos });
  const controller = new AbortController(); const signals: (AbortSignal | undefined)[] = [];
  const spawn: Spawn = (_argv, { signal }) => new Promise(resolve => {
    signals.push(signal);
    signal?.addEventListener('abort', () => resolve({ kind: 'timeout' }), { once: true });
  });
  const read = readDemerzel(repos.map(r => `faelplg/${r}`), config, spawn, () => now, controller.signal);
  expect(await until(() => signals.length === 4)).toBe(true);
  controller.abort();
  const panel = await read;
  expect(signals.length).toBe(4);
  for (const signal of signals) expect(signal).toBe(controller.signal);
  expect(panel.kind === 'read' && panel.projects.map(p => p.outcome)).toEqual(Array(9).fill('timeout'));
});

test('AC2: past the server deadline the read is aborted and its commands are reaped before the page returns', async () => {
  const config = layout('server-abort');
  const pids = join(root, 'server-abort.pids');
  const hung = script('server-hung-demerzel', `sleep 30 &\necho "$$ $!" > '${pids}'\nwait`);
  const board = { ...snapshot, ci: [...snapshot.ci, { ...snapshot.ci[0]!, repository: 'faelplg/radiant' }] };
  let settled = false; let aborted = false;
  const source: DemerzelSource = (repositories, signal) => {
    signal.addEventListener('abort', () => { aborted = true; }, { once: true });
    return readDemerzel(repositories, { ...config, bin: hung, timeoutMs: 30_000 }, spawnStatus, () => now, signal).finally(() => { settled = true; });
  };
  const handle = createHandler(async () => board, () => now, { demerzel: source, demerzelDeadlineMs: 1500, demerzelGraceMs: 500 });
  const started = Date.now();
  const response = await handle(new Request('http://127.0.0.1/'));
  expect(response.status).toBe(200);
  expect(Date.now() - started).toBeLessThan(3000);
  expect(text(blockOf(await response.text()))).toContain('Demerzel status could not be read, so no task is shown.');
  // The abandoned read was stopped, not left running: it settled before the page returned.
  expect(aborted).toBe(true);
  expect(settled).toBe(true);
  expect(await gone(pidsIn(pids))).toBe(true);
});

test('AC2: an abort during the spawn itself is not lost: the command is stopped and reaped at once', async () => {
  const pids = join(root, 'race.pids');
  const hung = script('race-demerzel', `sleep 30 &\necho "$$ $!" > '${pids}'\nwait`);
  const controller = new AbortController();
  const real = Bun.spawn;
  // The abort lands while the child is being started, after the first aborted check.
  const spy = spyOn(Bun, 'spawn').mockImplementation(((...args: Parameters<typeof Bun.spawn>) => {
    const child = real(...args); controller.abort(); return child;
  }) as typeof Bun.spawn);
  try {
    const started = Date.now();
    expect(await spawnStatus([hung, ...STATUS_ARGS], { ...limits(10_000), signal: controller.signal })).toEqual({ kind: 'timeout' });
    expect(Date.now() - started).toBeLessThan(2000);
  } finally { spy.mockRestore(); }
  // Killed before or after the script wrote its PIDs: either way nothing is left.
  if (existsSync(pids)) expect(await gone(pidsIn(pids))).toBe(true);
  // An abort while the listener is being registered is caught by the check after it.
  const late = new AbortController();
  const add = late.signal.addEventListener.bind(late.signal);
  late.signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => { add(...args); late.abort(); }) as AbortSignal['addEventListener'];
  const marker = join(root, 'late-marker');
  expect(await spawnStatus([script('late-demerzel', `touch '${marker}'\nsleep 30`), ...STATUS_ARGS], { ...limits(10_000), signal: late.signal })).toEqual({ kind: 'timeout' });
  await Bun.sleep(100);
  expect(existsSync(marker)).toBe(false);
});

test('AC2: the documented 4 s bound holds with the grace inside it, even for a source that ignores its abort', async () => {
  let abortedAfter = -1; const started = Date.now();
  const deaf: DemerzelSource = (_repositories, signal) => {
    signal.addEventListener('abort', () => { abortedAfter = Date.now() - started; }, { once: true });
    return new Promise<DemerzelPanel>(() => {});
  };
  const handle = createHandler(async () => snapshot, () => now, { demerzel: deaf });
  const response = await handle(new Request('http://127.0.0.1/'));
  const elapsed = Date.now() - started;
  expect(response.status).toBe(200);
  // Aborted when only the grace is left, and the page returns by the deadline.
  expect(abortedAfter).toBeGreaterThanOrEqual(DEMERZEL_DEADLINE_MS - DEMERZEL_GRACE_MS - 20);
  expect(abortedAfter).toBeLessThan(DEMERZEL_DEADLINE_MS - DEMERZEL_GRACE_MS + 200);
  expect(elapsed).toBeGreaterThanOrEqual(DEMERZEL_DEADLINE_MS - 20);
  expect(elapsed).toBeLessThan(DEMERZEL_DEADLINE_MS + 200);
}, 10_000);

test('AC2: a read that ignores its abort blocks new reads until it ends, so reads never pile up', async () => {
  let calls = 0; let signal: AbortSignal | undefined; let finish: (panel: DemerzelPanel) => void = () => {};
  const stuck: DemerzelSource = (_repositories, s) => { calls++; signal = s; return new Promise(resolve => { finish = resolve; }); };
  const handle = createHandler(async () => snapshot, () => now, { demerzel: stuck, demerzelDeadlineMs: 200, demerzelGraceMs: 100 });
  const started = Date.now();
  expect((await handle(new Request('http://127.0.0.1/'))).status).toBe(200);
  expect(Date.now() - started).toBeLessThan(1000);
  expect(calls).toBe(1);
  expect(signal?.aborted).toBe(true);
  // Refreshes while it still runs do not start another read.
  for (let i = 0; i < 3; i++) {
    const page = await (await handle(new Request('http://127.0.0.1/?refresh=1'))).text();
    expect(text(blockOf(page))).toContain('Demerzel status could not be read');
  }
  expect(calls).toBe(1);
  // Once it ends, the next refresh reads again.
  finish({ kind: 'no-registry' });
  await Bun.sleep(0);
  const after = await (await handle(new Request('http://127.0.0.1/?refresh=1'))).text();
  expect(calls).toBe(2);
  expect(text(blockOf(after))).toContain('Demerzel status could not be read');
});

test('AC2: a Demerzel read failure never fails the snapshot, and refresh reads Demerzel again', async () => {
  let calls = 0;
  const handle = createHandler(async () => snapshot, () => now, { demerzel: async () => { calls++; throw new Error('no'); } });
  expect((await handle(new Request('http://127.0.0.1/api/snapshot'))).status).toBe(200);
  expect((await handle(new Request('http://127.0.0.1/'))).status).toBe(200);
  expect(calls).toBe(1);
  expect((await handle(new Request('http://127.0.0.1/?refresh=1'))).status).toBe(200);
  expect(calls).toBe(2);
});

// AC3: nothing here dispatches, writes to a harness or opens a pane.

test('AC3: every process a U7 helper starts is exactly `demerzel status --all --json`', async () => {
  const { calls, spawn } = recorder();
  const config = layout('ac3');
  await readDemerzel(['faelplg/radiant'], config, spawn);
  await readDemerzel(['faelplg/radiant'], { ...config, bin: '/opt/bin/demerzel' }, spawn);
  expect(STATUS_ARGS).toEqual(['status', '--all', '--json']);
  expect(calls.length).toBe(2);
  for (const call of calls) expect(call.argv.slice(1)).toEqual(['status', '--all', '--json']);
});

// Allowlist of what src/demerzel.ts may touch outside plain computation. Anything
// else (Bun.write, Bun.file(...).writer(), a node:fs write, fetch, another spawn,
// a dynamic import) is a violation, so a new side effect fails this test.
const ALLOWED_IMPORTS: Record<string, string[]> = {
  'node:crypto': ['createHash'], 'node:fs': ['existsSync', 'readFileSync', 'realpathSync', 'statSync'],
  'node:path': ['basename', 'dirname', 'isAbsolute', 'join', 'resolve'],
};
function sideEffectViolations(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const found: string[] = [];
  const imports = [...code.matchAll(/^\s*import\b[^;]*;?/gm)].map(m => m[0].trim());
  for (const statement of imports) {
    const named = /^import\s+(type\s+)?\{([^}]*)\}\s+from\s+'([^']+)';?$/.exec(statement);
    if (!named) { found.push(`import form: ${statement}`); continue; }
    if (named[1]) continue;
    const allowed = ALLOWED_IMPORTS[named[3]!];
    for (const name of named[2]!.split(',').map(n => n.trim()).filter(Boolean)) {
      if (!allowed?.includes(name.replace(/^type\s+/, ''))) found.push(`import ${name} from ${named[3]}`);
    }
  }
  const checks: [RegExp, string][] = [
    [/\bBun\b(?!\.spawn\b)/g, 'Bun API other than Bun.spawn'],
    [/\bprocess\b(?!\.env\b|\.kill\(-child\.pid,)/g, 'process API other than env and the group kill'],
    [/\b(require|fetch|eval|globalThis|XMLHttpRequest|WebSocket|Worker|Deno|navigator)\b/g, 'forbidden global'],
    [/\bimport\s*\(/g, 'dynamic import'],
    [/\bnew\s+Function\b/g, 'new Function'],
    [/\.(write|writer|writeFile\w*|append\w*|mkdir\w*|rm\w*|unlink\w*|rename\w*|copy\w*|symlink\w*|truncate\w*|chmod\w*)\s*\(/g, 'write call'],
    [/['"`](dispatch|resume|collect|close|wait|units)['"`]/g, 'another Demerzel command'],
    [/herdr/gi, 'herdr'],
  ];
  for (const [pattern, label] of checks) for (const m of code.matchAll(pattern)) found.push(`${label}: ${m[0]}`);
  const spawns = code.match(/Bun\.spawn\s*\(/g) ?? [];
  if (spawns.length !== 1) found.push(`${spawns.length} Bun.spawn calls`);
  if (!code.includes('[config.bin, ...STATUS_ARGS]')) found.push('status argv missing');
  return found;
}
const U7_SOURCE = readFileSync(new URL('../src/demerzel.ts', import.meta.url), 'utf8');

test('AC3: the U7 code only uses allowlisted side effects: one spawn of the status read, reads and a group kill', () => {
  expect(sideEffectViolations(U7_SOURCE)).toEqual([]);
  // Outside the GitHub client (gh) and U7, no source file starts a process.
  for (const file of readdirSync(new URL('../src', import.meta.url), { recursive: true }).map(String).filter(f => f.endsWith('.ts'))) {
    if (['github/client.ts', 'demerzel.ts'].includes(file)) continue;
    expect(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), file).not.toMatch(/Bun\.spawn|child_process/);
  }
});

test('AC3: the guard fails when a forbidden write, spawn or network call is injected', () => {
  const injected = [
    "await Bun.write('/tmp/x', 'y');",
    "Bun.file('/tmp/x').writer().write('y');",
    "const B = Bun; await B.write('/tmp/x', 'y');",
    "Bun['write']('/tmp/x', 'y');",
    "import { writeFileSync } from 'node:fs';",
    "import { existsSync, appendFileSync } from 'node:fs';",
    "import fs from 'node:fs';",
    "import * as cp from 'node:child_process';",
    "const fs = require('node:fs');",
    "const fs = await import('node:fs');",
    "await fetch('http://127.0.0.1:1');",
    "process.stdout.write('x');",
    "globalThis.Bun.write('x', 'y');",
    "Bun.spawn(['demerzel', 'dispatch', 'U1']);",
    "Bun.spawn(['herdr', 'pane', 'send']);",
    "Bun.$`demerzel close U1`;",
  ];
  for (const line of injected) expect(sideEffectViolations(`${U7_SOURCE}\n${line}\n`).length, line).toBeGreaterThan(0);
});

test('AC3: the Demerzel block has no control: no link, form, button, field or script', () => {
  const panels: DemerzelPanel[] = [read(toProjectStatus('faelplg/radiant', exited(1, STATUS)), toProjectStatus('faelplg/aikm', exited(2, REFUSAL))),
    { kind: 'no-registry' }, { kind: 'unavailable' }];
  for (const panel of panels) {
    const block = blockOf(page(panel));
    expect(block.length).toBeGreaterThan(0);
    expect(block).not.toMatch(/<(a|form|button|input|select|textarea|details|summary|script)\b|href=|action=|tabindex|onclick/i);
  }
});

// AC4: unverified non-Demerzel rows keep the text badge.

test('AC4: bot routines and unconfirmed CI rows keep "source not confirmed"; Demerzel rows carry no such badge', () => {
  const html = page(read(toProjectStatus('faelplg/radiant', exited(1, STATUS))));
  const health = healthOf(html);
  expect(health).toMatch(/Bot routines<\/span> <span class="badge">source not confirmed<\/span>/);
  expect(health).toMatch(/empire<\/span> <span class="health__branch">main<\/span><\/span> <span class="state state--none"><span class="state__word">unavailable<\/span><\/span> <span class="badge">source not confirmed<\/span>/);
  expect(blockOf(html)).not.toContain('source not confirmed');
});

// AC5: harness states meet the slice 4 and section 6 criteria (see also glyphs, contrast and css tests).

test('AC5: each harness state badge is a visible word plus a hidden glyph, never color alone', () => {
  for (const key of HARNESS_ORDER) {
    const badge = harnessBadge(key);
    expect(badge).toContain(`<span class="state__word">${HARNESS_STATES[key].word}</span>`);
    expect(badge).toMatch(/<svg[^>]*aria-hidden="true"[^>]*focusable="false"/);
    expect(badge).not.toMatch(/visually-hidden|sr-only/);
    expect(badge).toContain('class="state state--harness"');
  }
});
