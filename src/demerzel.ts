// U7: the read-only Demerzel status panel (docs/architecture-proposal.md section 11).
// Empire runs one command, `demerzel status --all --json`, and only in a checkout
// whose Demerzel registry exists. It never dispatches, resumes, collects, closes,
// waits, opens a pane or talks to herdr itself, and it never writes a file.
// Every failure (no registry, no binary, a refusal, a timeout, bad output)
// becomes data for the panel, never an error for the rest of the overview.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

// The only arguments Empire ever passes to Demerzel.
export const STATUS_ARGS = ['status', '--all', '--json'] as const;
// Short on purpose: a hung Demerzel must not stall the overview.
// Each status command gets at most this long.
export const DEMERZEL_TIMEOUT_MS = 3_000;
// The longest the overview waits for the whole Demerzel read, cleanup included.
export const DEMERZEL_DEADLINE_MS = 4_000;
// Reserved at the end of the deadline to stop and reap commands after an abort.
export const DEMERZEL_GRACE_MS = 500;
// The whole read's own budget across projects: the deadline minus the grace, so
// it ends on its own before the server has to abort it.
export const DEMERZEL_BUDGET_MS = DEMERZEL_DEADLINE_MS - DEMERZEL_GRACE_MS;
// The most stdout Empire reads from one command. A status envelope is a few
// kilobytes per task; anything past this is not read, and the command is stopped.
export const MAX_STATUS_BYTES = 1_000_000;
// How many status commands run at once.
export const MAX_CONCURRENT_READS = 4;

// Demerzel's own vocabulary (demerzel src/core/types.ts).
const LIFECYCLES = ['recorded', 'launching', 'launch-failed', 'launched', 'collected', 'closed'] as const;
const AGENTS = ['working', 'blocked', 'idle', 'unknown', 'lost'] as const;
export type Lifecycle = typeof LIFECYCLES[number];
export type AgentState = typeof AGENTS[number];
// What the panel shows for an open task: the agent state when Demerzel observed
// one, otherwise the lifecycle that explains why there is none.
export type HarnessState = AgentState | 'launching' | 'interrupted' | 'launch-failed';

export interface DemerzelTask {
  id: string; harness: string; lifecycle: Lifecycle; agent: AgentState | null;
  report: 'present' | 'absent' | null; interrupted: boolean; state: HarnessState; attention: boolean;
}
export type ProjectStatus =
  | { repository: string; outcome: 'read'; tasks: DemerzelTask[]; closed: number }
  | { repository: string; outcome: 'refused'; refusal: string }
  | { repository: string; outcome: 'missing-command' | 'timeout' | 'too-large' | 'bad-output' | 'failed' };
export type DemerzelPanel =
  | { kind: 'no-registry' }
  | { kind: 'unavailable' }
  | { kind: 'read'; readAt: string; projects: ProjectStatus[] };

export type RunResult = { kind: 'exited'; code: number | null; stdout: string } | { kind: 'missing' } | { kind: 'timeout' } | { kind: 'too-large' } | { kind: 'failed' };
// signal: when aborted, the command is stopped (or never started) as on a timeout.
export type Spawn = (argv: string[], options: { cwd: string; timeoutMs: number; maxBytes: number; signal?: AbortSignal }) => Promise<RunResult>;

export interface DemerzelConfig {
  // Demerzel's state root: $XDG_STATE_HOME/demerzel, else ~/.local/state/demerzel.
  stateRoot: string;
  // Board repositories are looked up as <checkoutsRoot>/<owner>/<name>.
  checkoutsRoot: string;
  bin: string;
  // Per command.
  timeoutMs: number;
  // For the whole read across projects.
  budgetMs: number;
  maxBytes: number;
}

// Null without HOME: there is then no registry to look for.
export function demerzelConfig(env: Record<string, string | undefined> = process.env): DemerzelConfig | null {
  const home = env.HOME;
  const absolute = (value: string | undefined) => value && isAbsolute(value) ? value : null;
  const state = absolute(env.XDG_STATE_HOME) ?? (home ? join(home, '.local/state') : null);
  const checkouts = absolute(env.EMPIRE_CHECKOUTS_ROOT) ?? (home ? join(home, 'workspaces/github') : null);
  if (!state || !checkouts) return null;
  return { stateRoot: join(state, 'demerzel'), checkoutsRoot: checkouts, bin: env.EMPIRE_DEMERZEL_BIN || 'demerzel',
    timeoutMs: DEMERZEL_TIMEOUT_MS, budgetMs: DEMERZEL_BUDGET_MS, maxBytes: MAX_STATUS_BYTES };
}

// The main checkout behind a checkout, as Demerzel resolves it (demerzel
// src/core/project.ts): the parent of the real git common dir, which must be
// named .git. A main checkout has a .git directory; a linked worktree has a .git
// file naming its gitdir, whose commondir file leads to the main .git. Read from
// those files, so no git command is run. Anything else (a submodule, no .git) is
// not a project, as for Demerzel.
export function mainCheckout(checkout: string): string | null {
  try {
    const top = realpathSync(checkout);
    const dotGit = join(top, '.git');
    const stat = statSync(dotGit);
    let common: string;
    if (stat.isDirectory()) common = dotGit;
    else if (stat.isFile() && stat.size <= 4096) {
      const gitdir = /^gitdir:[ \t]*(.+?)[ \t]*$/m.exec(readFileSync(dotGit, 'utf8'))?.[1];
      if (!gitdir) return null;
      const dir = resolve(top, gitdir);
      const commondir = join(dir, 'commondir');
      common = existsSync(commondir) ? resolve(dir, readFileSync(commondir, 'utf8').trim()) : dir;
    } else return null;
    const real = realpathSync(common);
    return basename(real) === '.git' ? dirname(real) : null;
  } catch {
    return null;
  }
}

// Demerzel keys a project by its main checkout: projects/<name>-<first 12 hex of
// sha256 of the main checkout's real path>. The status read runs in the given
// checkout, main or linked worktree, which Demerzel maps to the same project.
export function registryFor(checkout: string, stateRoot: string): { checkout: string; registry: string } | null {
  try {
    const main = mainCheckout(checkout);
    if (!main) return null;
    const key = `${basename(main)}-${createHash('sha256').update(main).digest('hex').slice(0, 12)}`;
    const registry = join(stateRoot, 'projects', key);
    return existsSync(registry) ? { checkout: realpathSync(checkout), registry } : null;
  } catch {
    return null;
  }
}

// Mirrors Demerzel's own attention rule (demerzel src/core/commands/status.ts).
function needsAttention(t: Pick<DemerzelTask, 'lifecycle' | 'agent' | 'report' | 'interrupted'>): boolean {
  if (t.interrupted || t.lifecycle === 'launch-failed') return true;
  if (t.agent === 'blocked' || t.agent === 'unknown' || t.agent === 'lost') return true;
  return t.agent === 'idle' && t.report === 'absent';
}
function harnessState(t: Pick<DemerzelTask, 'lifecycle' | 'agent' | 'interrupted'>): HarnessState {
  if (t.interrupted) return 'interrupted';
  if (t.lifecycle === 'launch-failed') return 'launch-failed';
  if (t.lifecycle === 'recorded' || t.lifecycle === 'launching') return 'launching';
  return t.agent ?? 'unknown';
}

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const oneOf = <T extends string>(values: readonly T[], v: unknown): v is T => values.includes(v as T);

// Null when the envelope is not the shape Demerzel documents.
export function parseEnvelope(stdout: string): { ok: true; tasks: DemerzelTask[] } | { ok: false; refusal: string } | null {
  let value: unknown;
  try { value = JSON.parse(stdout); } catch { return null; }
  if (!isObject(value) || value.command !== 'status' || !Array.isArray(value.tasks)) return null;
  if (value.ok === false) {
    const refusal = value.refusal;
    return isObject(refusal) && typeof refusal.code === 'string' && /^[a-z][a-z-]{0,63}$/.test(refusal.code) ? { ok: false, refusal: refusal.code } : null;
  }
  if (value.ok !== true || value.refusal !== null) return null;
  const tasks: DemerzelTask[] = [];
  for (const raw of value.tasks) {
    if (!isObject(raw) || typeof raw.id !== 'string' || typeof raw.harness !== 'string' || typeof raw.interrupted !== 'boolean') return null;
    if (!oneOf(LIFECYCLES, raw.lifecycle)) return null;
    if (raw.agent !== null && !oneOf(AGENTS, raw.agent)) return null;
    if (raw.report !== null && raw.report !== 'present' && raw.report !== 'absent') return null;
    const base = { id: raw.id, harness: raw.harness, lifecycle: raw.lifecycle, agent: raw.agent as AgentState | null,
      report: raw.report as DemerzelTask['report'], interrupted: raw.interrupted };
    tasks.push({ ...base, state: harnessState(base), attention: needsAttention(base) });
  }
  return { ok: true, tasks };
}

export function toProjectStatus(repository: string, result: RunResult): ProjectStatus {
  if (result.kind !== 'exited') return { repository, outcome: result.kind === 'missing' ? 'missing-command' : result.kind };
  // Exit 0: nothing needs attention; 1: something does; 2: a refusal. Anything else failed.
  if (result.code !== 0 && result.code !== 1 && result.code !== 2) return { repository, outcome: 'failed' };
  const envelope = parseEnvelope(result.stdout);
  if (!envelope || envelope.ok !== (result.code !== 2)) return { repository, outcome: 'bad-output' };
  if (!envelope.ok) return { repository, outcome: 'refused', refusal: envelope.refusal };
  const open = envelope.tasks.filter(t => t.lifecycle !== 'closed')
    .toSorted((a, b) => Number(b.attention) - Number(a.attention) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { repository, outcome: 'read', tasks: open, closed: envelope.tasks.length - open.length };
}

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

// Reads the status of every board repository that has a Demerzel registry, at
// most MAX_CONCURRENT_READS at a time. Each command is bounded by timeoutMs and
// by what is left of budgetMs, the budget for the whole read: a project whose
// turn comes after the budget is reported as a timeout without starting
// anything. An aborted signal does the same at once: running commands are
// stopped and reaped, and no new one starts. Never throws.
export async function readDemerzel(repositories: string[], config: DemerzelConfig | null, spawn: Spawn = spawnStatus,
  clock: () => Date = () => new Date(), signal?: AbortSignal): Promise<DemerzelPanel> {
  try {
    if (!config) return { kind: 'no-registry' };
    const found = [...new Set(repositories)].toSorted().flatMap(repository => {
      if (!REPOSITORY.test(repository) || repository.split('/').some(part => part === '.' || part === '..')) return [];
      const hit = registryFor(join(config.checkoutsRoot, ...repository.split('/')), config.stateRoot);
      return hit ? [{ repository, checkout: hit.checkout }] : [];
    });
    if (!found.length) return { kind: 'no-registry' };
    const deadline = Date.now() + config.budgetMs;
    const projects: ProjectStatus[] = new Array(found.length);
    let next = 0;
    const worker = async () => {
      while (next < found.length) {
        const index = next++; const { repository, checkout } = found[index]!;
        const left = deadline - Date.now();
        const result: RunResult = left <= 0 || signal?.aborted ? { kind: 'timeout' }
          : await spawn([config.bin, ...STATUS_ARGS], { cwd: checkout, timeoutMs: Math.min(config.timeoutMs, left), maxBytes: config.maxBytes, signal })
            .catch((): RunResult => ({ kind: 'failed' }));
        projects[index] = toProjectStatus(repository, result);
      }
    };
    await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_READS, found.length) }, worker));
    return { kind: 'read', readAt: clock().toISOString(), projects };
  } catch {
    return { kind: 'unavailable' };
  }
}

type Output = { stdout: string } | 'too-large' | 'failed';
// Reads stdout up to maxBytes, stopping at the first byte past the limit.
async function readLimited(reader: ReadableStreamDefaultReader<Uint8Array>, maxBytes: number): Promise<Output> {
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) return 'too-large';
      chunks.push(value);
    }
  } catch {
    return 'failed';
  }
  return { stdout: new TextDecoder().decode(Buffer.concat(chunks)) };
}

// The one process Empire starts for Demerzel: no stdin, stderr dropped, in its own
// process group. Unless it exits on its own with complete output within the
// timeout and the byte limit, the whole group is killed, the output read is
// cancelled and the child is reaped before this returns. An aborted signal ends it
// the same way as the timeout. A missing binary is reported, not thrown.
export const spawnStatus: Spawn = async (argv, { cwd, timeoutMs, maxBytes, signal }) => {
  // The abort listener is in place before the child exists, so an abort at any
  // point from here on ends the run through the same cleanup as the timeout.
  let endEarly: (result: RunResult) => void = () => {};
  const early = new Promise<RunResult>(resolve => { endEarly = resolve; });
  const onAbort = () => endEarly({ kind: 'timeout' });
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) { signal.removeEventListener('abort', onAbort); return { kind: 'timeout' }; }
  let child: ReturnType<typeof Bun.spawn<'ignore', 'pipe', 'ignore'>>;
  try {
    child = Bun.spawn(argv, { cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', detached: true });
  } catch (error) {
    signal?.removeEventListener('abort', onAbort);
    return (error as { code?: string }).code === 'ENOENT' ? { kind: 'missing' } : { kind: 'failed' };
  }
  const reader = child.stdout.getReader();
  // Checked again now that the child exists: an abort during the spawn is not lost.
  if (signal?.aborted) onAbort();
  const timer = setTimeout(() => endEarly({ kind: 'timeout' }), timeoutMs);
  const timeout = early;
  const run = (async (): Promise<RunResult> => {
    const output = await readLimited(reader, maxBytes);
    if (typeof output === 'string') return { kind: output };
    return { kind: 'exited', code: await child.exited, stdout: output.stdout };
  })();
  let result: RunResult = { kind: 'failed' };
  try {
    result = await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
    if (result.kind !== 'exited') await stop(child, reader);
  }
  return result;
};

async function stop(child: { pid: number; exited: Promise<number>; kill: (signal?: number | NodeJS.Signals) => void },
  reader: ReadableStreamDefaultReader<Uint8Array>) {
  try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
  await reader.cancel().catch(() => {});
  await child.exited.catch(() => {});
}

// The server aborts the signal when the read is past its deadline.
export type DemerzelSource = (repositories: string[], signal: AbortSignal) => Promise<DemerzelPanel>;
export const liveDemerzel: DemerzelSource = (repositories, signal) => readDemerzel(repositories, demerzelConfig(), spawnStatus, undefined, signal);
