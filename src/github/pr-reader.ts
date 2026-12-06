import { graphql, ghRunner, pages, PAGE, type Connection, type Runner } from './client';
import type { PullRequest, RepositoryCI } from '../snapshot';
export const CAP = 3;
export const DRAFTS_COUNT_TOWARD_CAP: boolean = false;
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
export async function readPRsAndCI(repositories: string[], runner: Runner = ghRunner) {
  const prs: PullRequest[] = []; const ci: RepositoryCI[] = [];
  for (const repository of [...new Set(repositories)].sort()) {
    if (!/^(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}$)[\w.-]+$/.test(repository)) throw new Error('Invalid repository');
    const [owner, name] = repository.split('/') as [string, string];
    const open = await pages<RawPR>(async cursor => {
      const data = await graphql<{ repository: { pullRequests: Connection<RawPR> } }>(runner, `query($owner:String!,$name:String!,$cursor:String) {
        repository(owner:$owner,name:$name) { pullRequests(states:OPEN,first:100,after:$cursor) {
          ${PAGE} nodes { id number title url createdAt isDraft
            commits(last:1) { nodes { commit { statusCheckRollup { state } } } }
          }
        } }
      }`, { owner, name, cursor });
      return data.repository.pullRequests;
    });
    for (const pr of open) {
      const threads = await pages<{ isResolved: boolean }>(async cursor => {
        const data = await graphql<{ node: { reviewThreads: Connection<{ isResolved: boolean }> } }>(runner, `query($id:ID!,$cursor:String) {
          node(id:$id) { ... on PullRequest { reviewThreads(first:100,after:$cursor) { ${PAGE} nodes { isResolved } } } }
        }`, { id: pr.id, cursor });
        return data.node.reviewThreads;
      });
      prs.push({ repository, number: pr.number, title: pr.title, url: pr.url, createdAt: pr.createdAt,
        isDraft: pr.isDraft, openThreads: threads.filter(t => !t.isResolved).length,
        resolvedThreads: threads.filter(t => t.isResolved).length,
        checkState: pr.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null });
    }
    let defaultBranch: string | null = null;
    try {
      const meta = await runner(['api', '--method', 'GET', `/repos/${repository}`]) as { default_branch: string };
      if (!meta.default_branch) throw new Error('Missing default branch');
      defaultBranch = meta.default_branch;
      const runs = await runner(['api', '--method', 'GET', `/repos/${repository}/actions/runs?branch=${encodeURIComponent(defaultBranch)}&per_page=1`]) as {
        workflow_runs: { conclusion: string | null; status: string; html_url: string }[]
      };
      const run = runs.workflow_runs[0];
      ci.push(run ? { repository, defaultBranch, conclusion: run.conclusion, status: run.status, url: run.html_url }
        : { repository, defaultBranch, conclusion: null, status: 'unavailable', url: null });
    } catch {
      ci.push({ repository, defaultBranch, conclusion: null, status: 'unavailable', url: null });
    }
  }
  return { prs, ci };
}
