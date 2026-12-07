// U7: the read-only Demerzel status panel (docs/architecture-proposal.md section 11).
// Empire runs one command, `demerzel status --all --json`, and only in a checkout
// whose Demerzel registry exists. It never dispatches, resumes, collects, closes,
// waits, opens a pane or talks to herdr itself, and it never writes a file.
// Every failure (no registry, no binary, a refusal, a timeout, bad output)
// becomes data for the panel, never an error for the rest of the overview.
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';

// The only arguments Empire ever passes to Demerzel.
export const STATUS_ARGS = ['status', '--all', '--json'] as const;
// Short on purpose: a hung Demerzel must not stall the overview.
export const DEMERZEL_TIMEOUT_MS = 3_000;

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
  | { repository: string; outcome: 'missing-command' | 'timeout' | 'bad-output' | 'failed' };
export type DemerzelPanel =
  | { kind: 'no-registry' }
  | { kind: 'unavailable' }
  | { kind: 'read'; readAt: string; projects: ProjectStatus[] };

export type RunResult = { kind: 'exited'; code: number | null; stdout: string } | { kind: 'missing' } | { kind: 'timeout' } | { kind: 'failed' };
export type Spawn = (argv: string[], options: { cwd: string; timeoutMs: number }) => Promise<RunResult>;

export interface DemerzelConfig {
  // Demerzel's state root: $XDG_STATE_HOME/demerzel, else ~/.local/state/demerzel.
  stateRoot: string;
  // Board repositories are looked up as <checkoutsRoot>/<owner>/<name>.
  checkoutsRoot: string;
  bin: string;
  timeoutMs: number;
}

// Null without HOME: there is then no registry to look for.
export function demerzelConfig(env: Record<string, string | undefined> = process.env): DemerzelConfig | null {
  const home = env.HOME;
  const absolute = (value: string | undefined) => value && isAbsolute(value) ? value : null;
  const state = absolute(env.XDG_STATE_HOME) ?? (home ? join(home, '.local/state') : null);
  const checkouts = absolute(env.EMPIRE_CHECKOUTS_ROOT) ?? (home ? join(home, 'workspaces/github') : null);
  if (!state || !checkouts) return null;
  return { stateRoot: join(state, 'demerzel'), checkoutsRoot: checkouts, bin: env.EMPIRE_DEMERZEL_BIN || 'demerzel', timeoutMs: DEMERZEL_TIMEOUT_MS };
}

// Demerzel keys a project by its main checkout: projects/<name>-<first 12 hex of
// sha256 of the checkout's real path>. Only a main checkout (with a .git
// directory) is looked up, so no git command is needed. Reads only.
export function registryFor(checkout: string, stateRoot: string): { checkout: string; registry: string } | null {
  try {
    const real = realpathSync(checkout);
    if (!statSync(join(real, '.git')).isDirectory()) return null;
    const key = `${basename(real)}-${createHash('sha256').update(real).digest('hex').slice(0, 12)}`;
    const registry = join(stateRoot, 'projects', key);
    return existsSync(registry) ? { checkout: real, registry } : null;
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

// Reads the status of every board repository that has a Demerzel registry, in
// parallel, each bounded by the timeout. Never throws.
export async function readDemerzel(repositories: string[], config: DemerzelConfig | null, spawn: Spawn = spawnStatus,
  clock: () => Date = () => new Date()): Promise<DemerzelPanel> {
  try {
    if (!config) return { kind: 'no-registry' };
    const found = [...new Set(repositories)].toSorted().flatMap(repository => {
      if (!REPOSITORY.test(repository) || repository.split('/').some(part => part === '.' || part === '..')) return [];
      const hit = registryFor(join(config.checkoutsRoot, ...repository.split('/')), config.stateRoot);
      return hit ? [{ repository, checkout: hit.checkout }] : [];
    });
    if (!found.length) return { kind: 'no-registry' };
    const projects = await Promise.all(found.map(async ({ repository, checkout }) => {
      const result = await spawn([config.bin, ...STATUS_ARGS], { cwd: checkout, timeoutMs: config.timeoutMs }).catch((): RunResult => ({ kind: 'failed' }));
      return toProjectStatus(repository, result);
    }));
    return { kind: 'read', readAt: clock().toISOString(), projects };
  } catch {
    return { kind: 'unavailable' };
  }
}

// The one process Empire starts for Demerzel: no stdin, stderr dropped, killed
// at the timeout. A missing binary is reported, not thrown.
export const spawnStatus: Spawn = async (argv, { cwd, timeoutMs }) => {
  let child: ReturnType<typeof Bun.spawn<'ignore', 'pipe', 'ignore'>>;
  try {
    child = Bun.spawn(argv, { cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' });
  } catch (error) {
    return (error as { code?: string }).code === 'ENOENT' ? { kind: 'missing' } : { kind: 'failed' };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<RunResult>(resolve => {
    timer = setTimeout(() => { child.kill('SIGKILL'); resolve({ kind: 'timeout' }); }, timeoutMs);
  });
  const run = (async (): Promise<RunResult> => {
    const stdout = await new Response(child.stdout).text();
    return { kind: 'exited', code: await child.exited, stdout };
  })().catch((): RunResult => ({ kind: 'failed' }));
  try { return await Promise.race([run, timeout]); } finally { clearTimeout(timer); }
};

export type DemerzelSource = (repositories: string[]) => Promise<DemerzelPanel>;
export const liveDemerzel: DemerzelSource = repositories => readDemerzel(repositories, demerzelConfig());
