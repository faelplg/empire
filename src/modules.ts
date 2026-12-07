// The module contract (issue #10, section 3): the unit that makes Empire grow with
// new monitors. A module is data; src/ui/render.ts draws every module the same way.
//   title     1 to 3 words
//   status    exactly one of the five keys in src/ui/states.ts, the worst of its items
//   headline  one number or one sentence
//   items     at most MODULE_CAP, worst first, each a link and one meta line
//   open      exactly one open-in-source link, with the uncut count when items were dropped
//   read      the time of the last successful read, or null when the read failed
// A failed read is status nodata and a headline that says so, never a stale number.
import type { buildOverview } from './overview';
import { formatReadAt } from './overview';
import type { DemerzelPanel, DemerzelTask, ProjectStatus } from './demerzel';
import { deadlineTime, STUCK_DAYS } from './projections';
import { rank, worst, type StatusKey, type HarnessKey } from './ui/states';

export type Overview = ReturnType<typeof buildOverview>;
export const MODULE_CAP = 3;
// state: a Demerzel task's own harness state, shown as its word and glyph in place of the status chip.
export interface ModuleItem { label: string; url: string | null; meta: string; status: StatusKey; state?: HarnessKey }
export interface Module {
  id: string; title: string; status: StatusKey; headline: string; sub: string | null;
  items: ModuleItem[]; open: { url: string; label: string }; read: string | null;
  // The answer strip's sentence and supporting line when this module answers a question.
  answer?: string; answerLine?: string;
}

const DAY = 86_400_000;
const shortName = (repository: string) => repository.split('/').at(-1) ?? repository;
export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

// Human dates only ("Dec 11"), never raw ISO. A deadline is a calendar date someone
// picked, so its date part is kept as written; an event time is its Brasilia day.
const MONTH_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const BRASILIA_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
export function humanDate(value: string): string {
  return MONTH_DAY.format(Date.parse(`${value.slice(0, 10)}T12:00:00Z`));
}
export function humanDay(timestamp: string): string {
  const time = Date.parse(timestamp);
  return humanDate(Number.isFinite(time) ? BRASILIA_DAY.format(time) : timestamp);
}

// Every source link is derived from the board URL the snapshot already has; no
// saved board view is invented (issue #10, blocked-by b).
export function ownerOf(board: string): string | null {
  return /^https:\/\/github\.com\/(?:users|orgs)\/([^/]+)\/projects\/\d+/.exec(board)?.[1] ?? null;
}
function openLink(url: string, total: number, shown: number, where: string, plain: string) {
  return { url, label: total > shown ? `Open all ${total} ${where}` : plain };
}
function cap(items: ModuleItem[]): ModuleItem[] {
  return items.map((item, index) => ({ item, index }))
    .toSorted((a, b) => rank(a.item.status) - rank(b.item.status) || a.index - b.index)
    .slice(0, MODULE_CAP).map(({ item }) => item);
}
function failed(id: string, title: string, headline: string, open: Module['open']): Module {
  return { id, title, status: 'nodata', headline, sub: 'Empire shows no number it could not read.', items: [], open, read: null };
}

function waiting(model: Overview, now: Date): Module {
  const { n, cap: limit, draftCount, prs, oldest } = model.waitingOnRafael;
  // Scoped to the repositories the snapshot reads (the board's), never every repository of the owner.
  const repos = [...new Set(model.health.map(h => h.repository))];
  const url = repos.length ? `https://github.com/pulls?q=${encodeURIComponent(['is:open is:pr', ...repos.map(r => `repo:${r}`)].join(' '))}` : model.source;
  // Any repository's PRs unread: the count would be too small, so show no number.
  if (model.prsUnread.length) return failed('waiting', 'Waiting on Rafael', 'PR read failed', { url, label: 'Open PRs on GitHub' });
  const items = prs.map(pr => {
    const age = Math.max(0, Math.floor((now.getTime() - Date.parse(pr.createdAt)) / DAY));
    const checks = pr.checkState ? `checks ${pr.checkState.toLowerCase()}` : 'checks unavailable';
    const meta = [`${plural(age, 'day')} waiting`, ...(pr.isDraft ? ['draft'] : []), plural(pr.openThreads, 'open thread'), checks];
    return { label: `${shortName(pr.repository)}#${pr.number} ${pr.title}`, url: pr.url, meta: meta.join(' · '), status: 'attention' as const };
  });
  const over = n > limit ? `Over the cap by ${n - limit}.` : '';
  const drafts = draftCount ? `Including ${plural(draftCount, 'draft')}.` : '';
  return { id: 'waiting', title: 'Waiting on Rafael', status: worst(items.map(i => i.status)), headline: `${n} of ${limit} PRs`,
    sub: [drafts, over].filter(Boolean).join(' ') || (n ? 'Pull requests that need your review or merge.' : 'Nothing waiting.'),
    items: cap(items), open: openLink(url, items.length, MODULE_CAP, 'PRs on GitHub', 'Open PRs on GitHub'), read: model.readAt,
    answer: n ? `${plural(n, 'PR')} waiting on you` : 'Nothing waiting on you',
    answerLine: oldest ? `Oldest: ${shortName(oldest.repository)}#${oldest.number}, ${plural(Math.max(0, Math.floor((now.getTime() - Date.parse(oldest.createdAt)) / DAY)), 'day')} waiting.` : undefined };
}

// Stuck work is the issue #3 module, same rule: no Status change for STUCK_DAYS days or more.
const BOARD_WORDS: Record<string, string> = { 'Em andamento': 'In progress', 'Em review': 'In review', 'Próximo': 'Next' };
function stuck(model: Overview): Module {
  const open = { url: model.source, label: 'Open the board' };
  if (model.stuckWork.status === 'nodata') return failed('stuck', 'Stuck work', 'Board read failed, stuck work unknown', open);
  const items = model.stuckWork.items.map(({ item, days }) => ({ label: item.title, url: item.url, status: 'blocked' as const,
    meta: `${shortName(item.repository)}#${item.number} · ${plural(days, 'day')} waiting · ${BOARD_WORDS[item.status ?? ''] ?? item.status}` }));
  return { id: 'stuck', title: 'Stuck work', status: worst(items.map(i => i.status)),
    headline: items.length ? plural(items.length, 'item stuck', 'items stuck') : 'Nothing stuck',
    sub: `No Status change for ${STUCK_DAYS} days or more, oldest first.`,
    items: cap(items), open: openLink(model.source, items.length, MODULE_CAP, 'on the board', 'Open the board'), read: model.readAt };
}

// Delivery risk: milestones due within the horizon or overdue, plus the project's
// own AT_RISK or OFF_TRACK update as one line in the module, not a page band.
const PROJECT_RISK: Record<string, string> = { AT_RISK: 'At risk', OFF_TRACK: 'Off track' };
function delivery(model: Overview, now: Date): Module {
  const milestones = model.milestonesAtRisk;
  const items = milestones.map(m => {
    const late = m.targetDate !== null && deadlineTime(m.targetDate) < now.getTime();
    const date = m.targetDate ? `${late ? 'overdue, was due' : 'due'} ${humanDate(m.targetDate)}` : 'no date';
    // A milestone links to its repository's milestones; a dated item without one links to the item.
    const url = m.items[0]?.milestone ? `https://github.com/${m.repository}/milestones` : m.items[0]?.url ?? null;
    return { label: m.title, url, status: 'risk' as const, late, date: m.targetDate,
      meta: `${shortName(m.repository)} · ${date} · ${plural(m.items.length, 'open item')}` };
  });
  const latest = model.latestProjectStatus;
  const word = latest ? PROJECT_RISK[latest.status] : undefined;
  const project = latest && word ? `Project status: ${word}, last update ${humanDay(latest.createdAt)}.` : null;
  const lateCount = items.filter(i => i.late).length;
  const last = items.map(i => i.date).filter((d): d is string => d !== null).toSorted((a, b) => deadlineTime(b) - deadlineTime(a))[0];
  const headline = !items.length ? (project ? `Project ${word!.toLowerCase()}` : 'No milestone at risk')
    : lateCount === items.length ? `${plural(items.length, 'milestone')} overdue`
    : lateCount ? `${plural(items.length, 'milestone')} at risk, ${lateCount} overdue`
    : `${plural(items.length, 'milestone')} due by ${humanDate(last!)}`;
  const status = project ? 'risk' : worst(items.map(i => i.status));
  return { id: 'risk', title: 'Delivery risk', status, headline, sub: project ?? (items.length ? null : 'Nothing due within 7 days.'),
    items: cap(items.map(({ label, url, meta, status }) => ({ label, url, meta, status }))),
    open: openLink(model.source, items.length, MODULE_CAP, 'on the board', 'Open the board'), read: model.readAt };
}

// CI health: problem repositories first; an all-green board collapses to "All N passing".
// Only a completed run with a non-failing conclusion counts as passing.
const CI_RED = new Set(['failure', 'timed_out', 'cancelled', 'startup_failure']);
export function ciStatus(ci: { status: string; conclusion: string | null }): StatusKey {
  if (ci.status === 'unavailable') return 'nodata';
  if (ci.conclusion && CI_RED.has(ci.conclusion)) return 'blocked';
  // Queued, in progress, or completed without a conclusion: no result yet, so not passing.
  if (ci.status !== 'completed' || ci.conclusion === null) return 'nodata';
  // A run waiting on a manual approval needs a person, it has not failed.
  if (ci.conclusion === 'action_required') return 'attention';
  return 'ok';
}
function ci(model: Overview): Module {
  const owner = ownerOf(model.source);
  const url = owner ? `https://github.com/${owner}?tab=repositories` : model.source;
  const repos = model.health.map(h => {
    const status = ciStatus(h);
    const branch = h.defaultBranch ?? 'default branch';
    const running = h.status !== 'unavailable' && status === 'nodata';
    const what = h.status === 'unavailable' ? 'not read' : running ? (h.status === 'completed' ? 'no result' : `${h.status.replaceAll('_', ' ')}, no result yet`)
      : status === 'blocked' ? 'CI red'
      : (h.conclusion ?? h.status).replaceAll('_', ' ').replace(/^success$/, 'passing');
    // A repository whose run could not be read still links to its Actions page.
    return { label: shortName(h.repository), url: h.source ?? `https://github.com/${h.repository}/actions`, status, running, meta: `${what} on ${branch}` };
  });
  const total = repos.length;
  const open = openLink(url, 0, 0, '', 'Open repositories on GitHub');
  if (!total) return failed('ci', 'CI health', 'CI read failed', open);
  const count = (s: StatusKey) => repos.filter(r => r.status === s).length;
  const running = repos.filter(r => r.running).length;
  const unread = count('nodata') - running;
  // Nothing readable: no number anywhere, but the repositories still link to their Actions pages.
  if (unread === total) return { ...failed('ci', 'CI health', 'CI read failed', open), items: cap(repos.map(({ running: _, ...item }) => item)) };
  const problems = repos.filter(r => r.status !== 'ok').map(({ running: _, ...item }) => item);
  const headline = count('blocked') ? `${count('blocked')} of ${total} repos failing`
    : count('attention') ? `${count('attention')} of ${total} runs need approval`
    : running && unread ? `${count('ok')} of ${total} passing`
    : running ? `${running} of ${total} runs without a result`
    : unread ? `${total - unread} of ${total} repos readable`
    : `All ${total} passing`;
  return { id: 'ci', title: 'CI health', status: worst(problems.map(r => r.status)), headline, sub: 'Latest run on each default branch.',
    items: cap(problems), open: openLink(url, problems.length, MODULE_CAP, 'on GitHub', 'Open repositories on GitHub'), read: model.readAt };
}

// Demerzel status (issue #5): tasks that need attention, worst first. The card is
// omitted when there is no source (no Demerzel read asked for, or no registry).
const NOT_READ: Record<Exclude<ProjectStatus['outcome'], 'read'>, string> = {
  refused: 'Demerzel refused the status read', 'missing-command': 'demerzel command not found',
  timeout: 'Demerzel did not answer in time', 'too-large': 'output too large to read',
  'bad-output': 'output Empire could not read', failed: 'status command failed',
};
function demerzel(panel: DemerzelPanel | null, owner: string | null): Module | null {
  if (!panel || panel.kind === 'no-registry') return null;
  const open = { url: `https://github.com/${owner ?? 'faelplg'}/demerzel`, label: 'Open Demerzel on GitHub' };
  if (panel.kind === 'unavailable') return failed('demerzel', 'Demerzel status', 'Status read failed', open);
  const read = panel.projects.filter((p): p is Extract<ProjectStatus, { outcome: 'read' }> => p.outcome === 'read');
  const unread = panel.projects.filter((p): p is Exclude<ProjectStatus, { outcome: 'read' }> => p.outcome !== 'read');
  const tasks = read.flatMap(p => p.tasks.map(t => ({ ...t, repository: p.repository })));
  const attention = tasks.filter(t => t.attention);
  const task = (t: DemerzelTask & { repository: string }): ModuleItem => ({ label: t.id, url: null, status: 'attention', state: t.state,
    meta: `${shortName(t.repository)} · ${t.harness} · needs attention` });
  const items = [...attention.map(task),
    ...unread.map(p => ({ label: shortName(p.repository), url: null, status: 'nodata' as const,
      meta: `not read: ${NOT_READ[p.outcome]}${p.outcome === 'refused' ? ` (${p.refusal})` : ''}` }))];
  // Any project unread: the headline says the read failed, in full or in part, and shows no task count.
  const partial = read.length > 0 && unread.length > 0;
  const headline = !read.length ? 'Status read failed' : partial ? 'Status read partly failed' : attention.length ? `${attention.length} of ${plural(tasks.length, 'task')} need attention`
    : tasks.length ? `All ${plural(tasks.length, 'task')} ok` : 'No open tasks';
  const sub = unread.length ? `${unread.length} of ${plural(panel.projects.length, 'project')} not read.` : 'Open tasks across the board’s repositories.';
  // A partial read keeps Needs you when a task that was read needs attention (that is
  // known, and not a number); otherwise the worst item, No data.
  return { id: 'demerzel', title: 'Demerzel status', status: worst(items.map(i => i.status)), headline, sub,
    ...(partial && attention.length ? { answer: 'Demerzel tasks need attention', answerLine: `Demerzel status read partly failed: ${sub.replace(/\.$/, '')}.` } : {}),
    items: cap(items), open: { ...open, label: items.length > MODULE_CAP ? `Open Demerzel, ${items.length} in all` : open.label },
    read: read.length ? formatReadAt(new Date(panel.readAt)) : null };
}

// A builder that throws is a failed read for that module only.
function guard(id: string, title: string, open: Module['open'], build: () => Module): Module {
  try { return build(); } catch { return failed(id, title, `${title} read failed`, open); }
}

// Registration order breaks ties in the priority sort (issue #10, section 3):
// Waiting on Rafael, Demerzel status, Delivery risk, Stuck work, CI health.
export const REGISTRATION_ORDER = ['waiting', 'demerzel', 'risk', 'stuck', 'ci'] as const;
export function buildModules(model: Overview, now: Date): Module[] {
  const board = { url: model.source, label: 'Open the board' };
  const owner = ownerOf(model.source);
  let demerzelModule: Module | null;
  try { demerzelModule = demerzel(model.demerzel, owner); }
  catch { demerzelModule = failed('demerzel', 'Demerzel status', 'Status read failed', board); }
  const modules = [
    guard('waiting', 'Waiting on Rafael', board, () => waiting(model, now)),
    // Omitted when Demerzel has no source.
    ...(demerzelModule ? [demerzelModule] : []),
    guard('risk', 'Delivery risk', board, () => delivery(model, now)),
    guard('stuck', 'Stuck work', board, () => stuck(model)),
    guard('ci', 'CI health', board, () => ci(model)),
  ];
  return sortModules(modules);
}
export function sortModules(modules: Module[]): Module[] {
  return modules.map((m, i) => ({ m, i })).toSorted((a, b) => rank(a.m.status) - rank(b.m.status) || a.i - b.i).map(({ m }) => m);
}

// The four board modules when the board itself could not be read (error page).
export function failedModules(board: string): Module[] {
  const open = { url: board, label: 'Open the board' };
  return [failed('waiting', 'Waiting on Rafael', 'PR read failed', open), failed('risk', 'Delivery risk', 'Board read failed', open),
    failed('stuck', 'Stuck work', 'Board read failed, stuck work unknown', open), failed('ci', 'CI health', 'CI read failed', open)];
}

// The answer strip: two questions, each answered by a sentence, a status and one line.
export interface Answer { question: string; sentence: string; status: StatusKey; line: string; target: string }
export function buildAnswers(modules: Module[]): [Answer, Answer] {
  const byId = (id: string) => modules.find(m => m.id === id);
  const needs = modules.filter(m => m.status === 'attention');
  const waitingModule = byId('waiting');
  let first: Answer;
  if (needs.length) {
    const top = needs[0]!;
    const others = needs.slice(1).map(m => `${m.title}: ${m.headline}`);
    first = { question: 'What needs you now?', sentence: top.answer ?? top.headline, status: 'attention', target: top.id,
      line: [top.answerLine ?? (top.items[0] ? `First: ${top.items[0].label}.` : ''), others.length ? `Also: ${others.join('; ')}.` : ''].filter(Boolean).join(' ') };
  } else if (waitingModule?.status === 'nodata' || byId('demerzel')?.status === 'nodata') {
    // A source of what needs you could not be read, so "nothing" cannot be claimed.
    const demerzelModule = byId('demerzel');
    const failedReads = [...(waitingModule?.status === 'nodata' ? ['PR'] : []), ...(demerzelModule?.status === 'nodata' ? ['Demerzel'] : [])];
    const whole = demerzelModule?.status !== 'nodata' || demerzelModule.headline === 'Status read failed';
    first = { question: 'What needs you now?', status: 'nodata', target: waitingModule?.status === 'nodata' ? 'waiting' : 'demerzel',
      sentence: `Unknown, the ${failedReads.join(' and ')} read${failedReads.length > 1 ? 's' : ''} ${whole ? '' : 'partly '}failed`,
      line: waitingModule?.status === 'nodata' ? 'Empire shows no number it could not read.' : `No PR waiting, but Demerzel status could not be read${whole ? '' : ' in full'}.` };
  } else {
    first = { question: 'What needs you now?', sentence: 'Nothing needs you now', status: 'ok', target: waitingModule?.id ?? modules[0]!.id,
      line: 'No PR waiting and no task that needs attention.' };
  }
  const broken = modules.filter(m => m.status === 'blocked' || m.status === 'risk' || m.status === 'nodata');
  const second: Answer = broken.length
    ? { question: 'Is anything broken?', sentence: broken[0]!.headline, status: broken[0]!.status, target: broken[0]!.id,
      line: broken.length > 1 ? `Also: ${broken.slice(1).map(m => `${m.title}, ${m.headline}`).join('; ')}.` : broken[0]!.sub ?? `See ${broken[0]!.title}.` }
    : { question: 'Is anything broken?', sentence: 'Nothing is broken', status: 'ok', target: modules.find(m => m.id === 'ci')?.id ?? modules[0]!.id,
      line: `All ${plural(modules.length, 'module')} ok.` };
  return [first, second];
}
