// A stress snapshot shaped like the real board (issue #10, AC1 and AC2): 6 milestones
// at risk, 10 repositories, 9 stuck items and 3 PRs. Page height must stay bounded by
// the module cap, not by the amount of data.
import { parseSnapshot, type Snapshot, type BoardItem } from '../../src/snapshot';

const DAY = 86_400_000;
const REPOS = ['aikm', 'architecture-systems', 'demerzel', 'design-systems', 'dotfiles', 'empire', 'faelplg.github.io', 'omr-ingestor', 'quota-pill', 'radiant'];

export function stressSnapshot(now = new Date()): Snapshot {
  const day = (offset: number) => new Date(now.getTime() + offset * DAY).toISOString().slice(0, 10);
  const items: BoardItem[] = [];
  // 6 milestones due within the 7-day horizon (one already overdue), 3 items each.
  for (let m = 0; m < 6; m++) for (let k = 0; k < 3; k++) {
    const n = m * 3 + k + 1; const repository = `faelplg/${REPOS[m]}`;
    items.push({ id: `s${n}`, title: `A board item with a long enough title to wrap twice in a narrow card ${n}`, repository, number: n,
      url: `https://github.com/${repository}/issues/${n}`, state: 'OPEN',
      // The first 9 items are stuck: no Status change for 8 to 16 days.
      status: n <= 9 ? 'Em andamento' : 'Próximo',
      status_changed_at: new Date(now.getTime() - (n <= 9 ? 7 + n : 2) * DAY).toISOString(),
      frente: 'fael.tech', target: null, nativeType: 'Feature',
      milestone: { title: `${REPOS[m]} v${m + 1}.0`, dueOn: `${day(m === 0 ? -2 : m + 1)}T00:00:00Z` }, linkedPRs: [] });
  }
  const prs = [1, 2, 3].map(n => ({ repository: `faelplg/${REPOS[n]}`, number: 40 + n,
    title: `A pull request whose title is long enough to wrap in a narrow module card ${n}`,
    url: `https://github.com/faelplg/${REPOS[n]}/pull/${40 + n}`, createdAt: new Date(now.getTime() - (n + 2) * DAY).toISOString(),
    isDraft: n === 3, openThreads: n, resolvedThreads: 1, checkState: n === 2 ? 'FAILURE' : 'SUCCESS' }));
  // Two red runs and one unreadable repository, so CI has problem items to list.
  const ci = REPOS.map((name, i) => i === 5
    ? { repository: `faelplg/${name}`, defaultBranch: null, conclusion: null, status: 'unavailable', url: null }
    : { repository: `faelplg/${name}`, defaultBranch: name === 'faelplg.github.io' ? 'master' : 'main',
      conclusion: i === 1 || i === 7 ? 'failure' : 'success', status: 'completed', url: `https://github.com/faelplg/${name}/actions/runs/${i + 1}` });
  const statusUpdates = [{ status: 'AT_RISK' as const, body: 'Stress case.', createdAt: new Date(now.getTime() - 3 * DAY).toISOString(),
    startDate: null, targetDate: null }];
  return parseSnapshot({ readAt: now.toISOString(), items, statusUpdates, prs, ci });
}
