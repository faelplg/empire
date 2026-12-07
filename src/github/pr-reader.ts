import { graphql, ghRunner, withDeadline, pages, PAGE, type Connection, type Runner } from './client';
import type { PullRequest, RepositoryCI } from '../snapshot';
export const CAP = 3;
export const DRAFTS_COUNT_TOWARD_CAP: boolean = true;
export function waitingOnRafael(prs: PullRequest[]) {
  const counted = prs.filter(p => DRAFTS_COUNT_TOWARD_CAP || !p.isDraft)
    .toSorted((a,b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.url.localeCompare(b.url));
  return { n: counted.length, cap: CAP, draftCount: prs.filter(p => p.isDraft).length,
    prs: prs.toSorted((a,b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)), oldest: counted[0] ?? null };
}
interface RawPR {
  id: string; number: number; title: string; url: string; createdAt: string; isDraft: boolean;
  commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] };
}
export const READ_CONCURRENCY = 4;
async function mapRepositories<T>(repositories: string[], read: (repository: string) => Promise<T>): Promise<T[]> {
  const results: T[] = new Array(repositories.length);
  let next = 0;
  await Promise.all(Array.from({length:Math.min(READ_CONCURRENCY,repositories.length)},async () => {
    while (next < repositories.length) {
      const index = next++;
      results[index] = await read(repositories[index]!);
    }
  }));
  return results;
}
// Bound subprocess reads too, since PR thread reads overlap within each repository.
export function boundedRunner(runner: Runner): Runner {
  const read = withDeadline(runner);
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (args, signal) => {
    await new Promise<void>((resolve, reject) => {
      const cancel = () => {
        const index = waiting.indexOf(grant);
        if (index >= 0) waiting.splice(index, 1);
        reject(signal?.reason ?? new Error('GitHub read aborted'));
      };
      const grant = () => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      };
      if (signal?.aborted) { cancel(); return; }
      if (active < READ_CONCURRENCY) { active++; resolve(); return; }
      waiting.push(grant);
      signal?.addEventListener('abort', cancel, { once: true });
    });
    try {
      signal?.throwIfAborted();
      return await read(args, signal);
    }
    finally {
      const next = waiting.shift();
      if (next) next(); // Transfer this slot to the next read.
      else active--;
    }
  };
}
export async function readPRsAndCI(repositories: string[], runner: Runner = ghRunner) {
  const sorted = [...new Set(repositories)].sort();
  for (const repository of sorted) {
    if (!/^(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}$)[\w.-]+$/.test(repository)) throw new Error('Invalid repository');
  }
  const read = boundedRunner(runner);
  const results = await mapRepositories(sorted,async repository => {
    const ci: RepositoryCI[] = [];
    const [owner, name] = repository.split('/') as [string, string];
    let prs: PullRequest[];
    try {
      const open = await pages<RawPR>(async cursor => {
        const data = await graphql<{ repository: { pullRequests: Connection<RawPR> } }>(read, `query($owner:String!,$name:String!,$cursor:String) {
          repository(owner:$owner,name:$name) { pullRequests(states:OPEN,first:100,after:$cursor) {
            ${PAGE} nodes { id number title url createdAt isDraft
              commits(last:1) { nodes { commit { statusCheckRollup { state } } } }
            }
          } }
        }`, { owner, name, cursor });
        return data.repository.pullRequests;
      });
      prs = await Promise.all(open.map(async pr => {
        const threads = await pages<{ isResolved: boolean }>(async cursor => {
          const data = await graphql<{ node: { reviewThreads: Connection<{ isResolved: boolean }> } }>(read, `query($id:ID!,$cursor:String) {
            node(id:$id) { ... on PullRequest { reviewThreads(first:100,after:$cursor) { ${PAGE} nodes { isResolved } } } }
          }`, { id: pr.id, cursor });
          return data.node.reviewThreads;
        });
        return { repository, number: pr.number, title: pr.title, url: pr.url, createdAt: pr.createdAt,
          isDraft: pr.isDraft, openThreads: threads.filter(t => !t.isResolved).length,
          resolvedThreads: threads.filter(t => t.isResolved).length,
          checkState: pr.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null };
      }));
    } catch {
      // Said explicitly in prsUnread: an unavailable CI row alone does not mean the PRs were not read.
      return { prs: [], prsUnread: true, ci: [{ repository, defaultBranch: null, conclusion: null, status: 'unavailable', url: null }] };
    }
    let defaultBranch: string | null = null;
    try {
      const meta = await read(['api', '--method', 'GET', `/repos/${repository}`]) as { default_branch: string };
      if (!meta.default_branch) throw new Error('Missing default branch');
      defaultBranch = meta.default_branch;
      const runs = await read(['api', '--method', 'GET', `/repos/${repository}/actions/runs?branch=${encodeURIComponent(defaultBranch)}&per_page=1`]) as {
        workflow_runs: { conclusion: string | null; status: string; html_url: string }[]
      };
      const run = runs.workflow_runs[0];
      ci.push(run ? { repository, defaultBranch, conclusion: run.conclusion, status: run.status, url: run.html_url }
        : { repository, defaultBranch, conclusion: null, status: 'unavailable', url: null });
    } catch {
      ci.push({ repository, defaultBranch, conclusion: null, status: 'unavailable', url: null });
    }
    return { prs, prsUnread: false, ci };
  });
  return { prs: results.flatMap(result => result.prs), ci: results.flatMap(result => result.ci),
    prsUnread: sorted.filter((_, index) => results[index]!.prsUnread) };
}
