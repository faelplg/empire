import { graphql, ghRunner, pages, PAGE, type Runner, type Connection } from './client';
import type { BoardItem, ProjectStatusUpdate } from '../snapshot';
export { graphql } from './client';
interface RawItem {
  id: string;
  links: { pullRequests: Connection<{ url: string }> } | null;
  status: { name: string; updatedAt: string } | null;
  frente: { name: string } | null; target: { date: string } | null;
  content: { title: string; number: number; url: string; state: BoardItem['state']; repository: { nameWithOwner: string };
    milestone: BoardItem['milestone']; issueType?: { name: string } | null } | null;
}
export async function readProject(runner: Runner = ghRunner) {
  const raw = await pages<RawItem>(async cursor => {
    const data = await graphql<{ user: { projectV2: { items: Connection<RawItem> } } }>(runner, `query($cursor:String) {
      user(login:"faelplg") { projectV2(number:1) { items(first:100,after:$cursor) { ${PAGE} nodes {
        id status:fieldValueByName(name:"Status") { ... on ProjectV2ItemFieldSingleSelectValue { name updatedAt } }
        frente:fieldValueByName(name:"Frente") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
        target:fieldValueByName(name:"Target") { ... on ProjectV2ItemFieldDateValue { date } }
        links:fieldValueByName(name:"Linked pull requests") {
          ... on ProjectV2ItemFieldPullRequestValue { pullRequests(first:100) { ${PAGE} nodes { url } } }
        }
        content { ... on Issue { title number url state repository { nameWithOwner } milestone { title dueOn } issueType { name } }
          ... on PullRequest { title number url state repository { nameWithOwner } milestone { title dueOn } } }
      } } } }
    }`, { cursor });
    return data.user.projectV2.items;
  });
  const items: BoardItem[] = [];
  for (const item of raw) {
    if (!item.content?.repository) continue; // Draft notes and redacted content are not repository content.
    const linkedPRs = await pages<{ url: string }>(async cursor => {
      if (cursor === null) return item.links?.pullRequests ?? { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };
      const data = await graphql<{ node: { links: { pullRequests: Connection<{ url: string }> } | null } }>(runner, `query($id:ID!,$cursor:String) {
        node(id:$id) { ... on ProjectV2Item { links:fieldValueByName(name:"Linked pull requests") {
          ... on ProjectV2ItemFieldPullRequestValue { pullRequests(first:100,after:$cursor) { ${PAGE} nodes { url } } }
        } } }
      }`, { id: item.id, cursor });
      return data.node.links?.pullRequests ?? { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };
    });
    const c = item.content;
    items.push({ id: item.id, title: c.title, number: c.number, url: c.url, state: c.state,
      repository: c.repository.nameWithOwner, status: item.status?.name ?? null,
      status_changed_at: item.status?.updatedAt ?? null, frente: item.frente?.name ?? null,
      target: item.target?.date ?? null, nativeType: c.issueType?.name ?? null,
      milestone: c.milestone, linkedPRs: linkedPRs.map(p => p.url) });
  }
  const statusUpdates = await pages<ProjectStatusUpdate>(async cursor => {
    const data = await graphql<{ user: { projectV2: { statusUpdates: Connection<ProjectStatusUpdate> } } }>(runner, `query($cursor:String) {
      user(login:"faelplg") { projectV2(number:1) { statusUpdates(first:100,after:$cursor) {
        ${PAGE} nodes { status body createdAt startDate targetDate }
      } } }
    }`, { cursor });
    return data.user.projectV2.statusUpdates;
  });
  return { items, statusUpdates, repositories: [...new Set(items.map(i => i.repository))].sort() };
}
