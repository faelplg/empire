export type Runner = (args: string[], signal?: AbortSignal) => Promise<unknown>;
export const READ_DEADLINE_MS = 30_000;
export function withDeadline(runner: Runner, ms = READ_DEADLINE_MS): Runner {
  return async (args, signal) => {
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason ?? new Error('GitHub read aborted'));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    let rejectAborted: (() => void) | undefined;
    const cancelled = new Promise<never>((_, reject) => {
      rejectAborted = () => reject(controller.signal.reason);
      controller.signal.addEventListener('abort', rejectAborted, { once: true });
    });
    const timer = setTimeout(() => controller.abort(new Error('GitHub read timed out')), ms);
    try {
      controller.signal.throwIfAborted();
      return await Promise.race([runner(args, controller.signal), cancelled]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      controller.signal.removeEventListener('abort', rejectAborted!);
    }
  };
}
export const ghRunner: Runner = withDeadline(async (args, signal) => {
  const child = Bun.spawn(['gh', ...args], { stdout: 'pipe', stderr: 'pipe' });
  const kill = () => { child.kill('SIGKILL'); };
  signal?.addEventListener('abort', kill, { once: true });
  if (signal?.aborted) kill();
  try {
    const [output, , exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (exit !== 0) throw new Error('GitHub read failed');
    return JSON.parse(output);
  } finally { signal?.removeEventListener('abort', kill); }
});
export async function graphql<T>(runner: Runner, document: string, variables: Record<string, string | null> = {}, deadlineMs = READ_DEADLINE_MS): Promise<T> {
  for (const key of Object.keys(variables)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || ['query','operationName','variables','extensions'].includes(key)) {
      throw new Error('Invalid or reserved GraphQL variable name');
    }
  }
  // Ignore strings and comments; only query operations may reach gh.
  const tokens = document.replace(/"""(?:\\"""|[\s\S])*?"""|"(?:\\.|[^"\\])*"|#[^\r\n]*/g, ' ');
  if (/\b(?:mutation|subscription)\b/i.test(tokens)) throw new Error('Only GraphQL queries are allowed');
  const args = ['api', 'graphql', '-f', `query=${document}`];
  for (const [key, value] of Object.entries(variables)) if (value !== null) args.push('-f', `${key}=${value}`);
  const response = await withDeadline(runner, deadlineMs)(args) as { data?: T; errors?: unknown[] };
  if (response.errors?.length || !response.data) throw new Error('GraphQL read failed');
  return response.data;
}
export interface Connection<T> { nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } }
export async function pages<T>(read: (cursor: string | null) => Promise<Connection<T>>): Promise<T[]> {
  const result: T[] = []; let cursor: string | null = null; const seen = new Set<string>();
  while (true) {
    const page = await read(cursor); result.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return result;
    const next = page.pageInfo.endCursor;
    if (!next || seen.has(next)) throw new Error('Invalid pagination cursor');
    seen.add(next); cursor = next;
  }
}
export const PAGE = 'pageInfo { hasNextPage endCursor }';
