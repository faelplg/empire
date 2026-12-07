// U7: the read-only Demerzel status panel (issue #5, AC1 to AC5).
// Only fixtures and throwaway local scripts run here: no Demerzel, no herdr.
import { test, expect, afterAll } from 'bun:test';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  STATUS_ARGS, DEMERZEL_TIMEOUT_MS, demerzelConfig, readDemerzel, registryFor, spawnStatus, toProjectStatus, parseEnvelope,
  type DemerzelConfig, type DemerzelPanel, type Spawn, type RunResult,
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
function layout(name: string, { registry = true, git = true } = {}): DemerzelConfig {
  const base = join(root, name); const checkouts = join(base, 'checkouts'); const state = join(base, 'state', 'demerzel');
  const checkout = join(checkouts, 'faelplg', 'radiant');
  mkdirSync(checkout, { recursive: true });
  if (git) mkdirSync(join(checkout, '.git'));
  if (registry) {
    const key = `radiant-${createHash('sha256').update(checkout).digest('hex').slice(0, 12)}`;
    mkdirSync(join(state, 'projects', key, 'tasks'), { recursive: true });
  }
  return { stateRoot: state, checkoutsRoot: checkouts, bin: 'demerzel', timeoutMs: DEMERZEL_TIMEOUT_MS };
}
function recorder(result: RunResult = exited(1, STATUS)) {
  const calls: { argv: string[]; cwd: string; timeoutMs: number }[] = [];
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
  expect(calls).toEqual([{ argv: ['demerzel', 'status', '--all', '--json'], cwd: join(config.checkoutsRoot, 'faelplg', 'radiant'), timeoutMs: DEMERZEL_TIMEOUT_MS }]);
  expect(panel).toMatchObject({ kind: 'read', readAt: now.toISOString(), projects: [{ repository: 'faelplg/radiant', outcome: 'read' }] });
});

test('the configuration follows Demerzel: XDG_STATE_HOME when absolute, else ~/.local/state', () => {
  expect(demerzelConfig({ HOME: '/Users/x' })).toEqual({ stateRoot: '/Users/x/.local/state/demerzel', checkoutsRoot: '/Users/x/workspaces/github', bin: 'demerzel', timeoutMs: DEMERZEL_TIMEOUT_MS });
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

test('AC2: the real spawner reports a missing binary, bounds a hung command, and reads a valid one', async () => {
  const cwd = root;
  expect(await spawnStatus([join(root, 'no-such-demerzel'), ...STATUS_ARGS], { cwd, timeoutMs: 1000 })).toEqual({ kind: 'missing' });
  const hung = script('hung-demerzel', 'sleep 30');
  const started = Date.now();
  expect(await spawnStatus([hung, ...STATUS_ARGS], { cwd, timeoutMs: 200 })).toEqual({ kind: 'timeout' });
  expect(Date.now() - started).toBeLessThan(2000);
  const fixturePath = join(root, 'status.json'); writeFileSync(fixturePath, STATUS);
  const good = script('fixture-demerzel', `[ "$*" = "status --all --json" ] || exit 99\ncat '${fixturePath}'\nexit 1`);
  const result = await spawnStatus([good, ...STATUS_ARGS], { cwd, timeoutMs: 2000 });
  expect(result).toMatchObject({ kind: 'exited', code: 1 });
  expect(toProjectStatus('faelplg/radiant', result).outcome).toBe('read');
});

test('AC2: through the server, every Demerzel failure still serves the full overview with HTTP 200', async () => {
  const sources: [string, () => Promise<DemerzelPanel>][] = [
    ['no registry', async () => ({ kind: 'no-registry' })],
    ['throws', async () => { throw new Error('demerzel exploded'); }],
    ['never answers', () => new Promise<DemerzelPanel>(() => {})],
    ['missing command', async () => read(toProjectStatus('faelplg/radiant', { kind: 'missing' }))],
  ];
  for (const [name, source] of sources) {
    const handle = createHandler(async () => snapshot, () => now, { demerzel: source, demerzelDeadlineMs: 100 });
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

test('AC3: the U7 code has one spawn, of the status read only, and no file write or herdr call', () => {
  const source = readFileSync(new URL('../src/demerzel.ts', import.meta.url), 'utf8');
  const code = source.replace(/\/\/.*$/gm, '');
  expect(code.match(/Bun\.spawn\w*\(|child_process|\bexec(Sync|File)?\(|\bspawnSync\(/g)).toEqual(['Bun.spawn(']);
  expect(code).toContain('[config.bin, ...STATUS_ARGS]');
  expect(code).not.toMatch(/writeFile|appendFile|mkdir|rmSync|\brm\(|rename|unlink|openSync|copyFile|symlink|truncate|chmod/);
  expect(code).not.toMatch(/['"`](dispatch|resume|collect|close|wait|units)['"`]/);
  expect(code).not.toMatch(/herdr/i);
  // Outside the GitHub client (gh) and U7, no source file starts a process.
  for (const file of readdirSync(new URL('../src', import.meta.url), { recursive: true }).map(String).filter(f => f.endsWith('.ts'))) {
    if (['github/client.ts', 'demerzel.ts'].includes(file)) continue;
    expect(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), file).not.toMatch(/Bun\.spawn|child_process/);
  }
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
