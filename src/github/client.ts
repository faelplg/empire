export type Runner = (args: string[]) => Promise<unknown>;
export const ghRunner: Runner = async args => {
  const child = Bun.spawn(['gh', ...args], { stdout: 'pipe', stderr: 'pipe' });
  const [output, , exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  if (exit !== 0) throw new Error('GitHub read failed');
  return JSON.parse(output);
};
export async function graphql<T>(runner: Runner, document: string, variables: Record<string, string | null> = {}): Promise<T> {
  // Ignore strings and comments so only operation tokens control the refusal.
  const tokens = document.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|#[^\n]*/g, ' ');
  if (/\bmutation\b/i.test(tokens)) throw new Error('GraphQL mutations are refused');
  const args = ['api', 'graphql', '-f', `query=${document}`];
  for (const [key, value] of Object.entries(variables)) if (value !== null) args.push('-f', `${key}=${value}`);
  const response = await runner(args) as { data?: T; errors?: unknown[] };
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
