// Server-rendered overview (Cdo slice 1). Pure functions, no client JavaScript.
import { formatReadAt, BOARD_URL, type buildOverview } from '../overview';
import type { BoardItem, PullRequest } from '../snapshot';
import type { DemerzelPanel, DemerzelTask, ProjectStatus } from '../demerzel';
import { STATES, STATE_ORDER, HARNESS_STATES, NODATA, glyph, harnessGlyph, queueMarker, nodataGlyph, ciState, type StateKey, type HarnessKey } from './states';
import { STUCK_DAYS, type StuckWork } from '../projections';

export type Overview = ReturnType<typeof buildOverview>;
export interface Filters { repository: string | null; frente: string | null }
export interface ExitLink { label: string; url: string }
export interface RenderOptions { sample?: boolean; now?: Date; filters?: Partial<Filters>; exits?: ExitLink[] }

// Exit links to other lab products (issue #3, AC4): plain links, never a re-render.
// Only URLs confirmed from the products' own repositories belong here. As of
// 2026-12-07 neither has one: the Demerzel cockpit (faelplg/demerzel#33) is not
// built, and the architecture-systems showcase is only served locally by its
// preview script. So the list is empty and the page renders no exit links.
export const EXIT_LINKS: ExitLink[] = [];

const DAY = 86_400_000;
const TITLE = 'Empire overview';
const NOT_CONFIRMED = '<span class="badge">source not confirmed</span>';

export function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
// Only http(s) links are rendered; anything else (javascript:, data:) becomes plain text.
function safeUrl(url: string | null | undefined): string | null {
  return url && /^https?:\/\//i.test(url) ? escapeHtml(url) : null;
}
function link(url: string | null | undefined, text: string, className = ''): string {
  const href = safeUrl(url); const cls = className ? ` class="${className}"` : '';
  return href ? `<a${cls} href="${href}">${escapeHtml(text)}</a>` : `<span${cls}>${escapeHtml(text)}</span>`;
}
const shortName = (repository: string) => repository.split('/').at(-1) ?? repository;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Deadlines (Target, milestone dueOn) are calendar dates someone picked, so their
// date part is shown as written, even when GitHub returns dueOn as a timestamp.
const dateOnly = (value: string) => value.slice(0, 10);
// An event timestamp (when a project update was posted) is shown as its calendar
// day in Brasilia time, like every other time on the page.
const BRASILIA_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
export function brasiliaDay(timestamp: string): string {
  const time = Date.parse(timestamp);
  return Number.isFinite(time) ? BRASILIA_DAY.format(time) : dateOnly(timestamp);
}

export function stateBadge(key: StateKey, detail = '', word: string = STATES[key].word): string {
  const extra = detail ? ` <span class="state__detail">${escapeHtml(detail)}</span>` : '';
  return `<span class="state state--${key}">${glyph(key)}<span class="state__word">${escapeHtml(word)}</span>${extra}</span>`;
}

export function harnessBadge(key: HarnessKey, detail = ''): string {
  const extra = detail ? ` <span class="state__detail">${escapeHtml(detail)}</span>` : '';
  return `<span class="state state--harness">${harnessGlyph(key)}<span class="state__word">${escapeHtml(HARNESS_STATES[key].word)}</span>${extra}</span>`;
}

function document(body: string, title = TITLE): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="/assets/empire.css">
</head>
<body>
${body}
</body>
</html>
`;
}

function band(model: Overview, now: Date): string {
  const { n, cap, draftCount, oldest } = model.waitingOnRafael;
  const meter = Array.from({ length: cap }, (_, i) => `<span class="meter__cell${i < n ? ' meter__cell--on' : ''}"></span>`).join('');
  // Drafts count toward the cap, so they are part of N, not added to it.
  const drafts = draftCount > 0 ? ` <span class="band__drafts">including ${plural(draftCount, 'draft')}</span>` : '';
  const over = n > cap ? ` <span class="band__over">Over the cap by ${n - cap}.</span>` : '';
  const detail = oldest ? oldestPR(oldest, now) : '<p class="band__oldest">Nothing waiting.</p>';
  return `<header class="band" aria-labelledby="band-title">
<div class="band__inner">
<p class="band__count"><span class="state state--waiting">${glyph('waiting')}</span><strong id="band-title">Waiting on Rafael: ${n} of ${cap} PRs</strong><span class="meter" aria-hidden="true">${meter}</span>${drafts}${over}</p>
${detail}
</div>
</header>`;
}

function checkWord(state: string | null): string {
  return state ? `checks ${state.toLowerCase()}` : 'checks unavailable';
}
function oldestPR(pr: PullRequest, now: Date): string {
  const age = Math.max(0, Math.floor((now.getTime() - Date.parse(pr.createdAt)) / DAY));
  return `<p class="band__oldest"><span class="band__label">Oldest:</span> ${link(pr.url, pr.title, 'band__title')}
<span class="band__facts"><span>${escapeHtml(shortName(pr.repository))}#${pr.number}</span>
<span>${plural(age, 'day')} waiting</span>${pr.isDraft ? '\n<span>draft</span>' : ''}
<span>${pr.openThreads} open / ${pr.resolvedThreads} resolved review threads</span>
<span>${escapeHtml(checkWord(pr.checkState))}</span></span></p>`;
}

function intro(model: Overview, sample: boolean): string {
  const marker = sample ? '<p class="sample">Sample data</p>' : '';
  return `<div class="intro">
<h1>${TITLE}</h1>
<p class="intro__meta">Board ${link(model.source, 'lab.fael.tech')} ${escapeHtml(model.readAt)} (Brasilia time). <a href="/?refresh=1">Refresh</a></p>
${marker}
</div>`;
}

// Project-level risk, shown once above the waiting band. Only AT_RISK and OFF_TRACK
// render; ON_TRACK or no update read renders nothing, so no status word is invented.
const PROJECT_RISK: Record<string, string> = { AT_RISK: 'At risk', OFF_TRACK: 'Off track' };
function projectStatus(model: Overview): string {
  const latest = model.latestProjectStatus;
  const word = latest ? PROJECT_RISK[latest.status] : undefined;
  if (!latest || !word) return '';
  return `<div class="project-status"><p class="project-status__inner">${stateBadge('risk', '', `Project status: ${word}`)}
<span class="project-status__facts">latest project update ${escapeHtml(brasiliaDay(latest.createdAt))}</span></p></div>`;
}

// Label the earliest date by its source: an item Target or a milestone dueOn.
// Milestones are at risk only through dates, so a card always has one.
function deadline(date: string | null, kind: 'target' | 'dueOn' | null): string {
  return date && kind ? ` <span>${kind === 'target' ? 'Target' : 'dueOn'} ${escapeHtml(dateOnly(date))}</span>` : '';
}

function risk(model: Overview): string {
  const items = model.milestonesAtRisk.map(m => {
    const reasons = m.reasons.map(r => `<li>${escapeHtml(r)}</li>`).join('');
    const links = m.items.map(i => `<li>${link(i.url, `${shortName(i.repository)}#${i.number}`)}</li>`).join('');
    return `<li class="milestone">
<p class="milestone__head">${stateBadge('risk')} <strong class="milestone__title">${escapeHtml(m.title)}</strong></p>
<p class="milestone__facts"><span>${escapeHtml(shortName(m.repository))}</span>${deadline(m.targetDate, m.deadlineKind)} <span class="milestone__read">${escapeHtml(model.readAt)}</span></p>
<ul class="milestone__reasons" aria-label="Reasons">${reasons}</ul>
<ul class="milestone__items" aria-label="Open items">${links}</ul>
</li>`;
  }).join('\n');
  return `<section class="risk" aria-labelledby="risk-title">
<h2 id="risk-title">Milestones at risk</h2>
${items ? `<ul class="milestones">${items}</ul>` : '<p class="empty">No milestone at risk.</p>'}
</section>`;
}

const STATUS_WORD: Record<string, string> = { 'Próximo': 'Next', Backlog: 'Backlog' };
// The item's board Status as a chip: a delivery state when one applies, otherwise
// (Next, Backlog, empty Status) the board status word with the neutral queue marker.
function boardStatus(item: BoardItem): string {
  if (item.status === 'Em andamento') return stateBadge('progress');
  if (item.status === 'Em review') return stateBadge('review');
  const word = item.status === null ? 'No status' : STATUS_WORD[item.status] ?? item.status;
  return `<span class="state state--queue">${queueMarker()}<span class="state__word">${escapeHtml(word)}</span></span>`;
}
function rowState(item: BoardItem, stale: Map<string, number>): string {
  const days = stale.get(item.id);
  return days !== undefined ? stateBadge('stuck', plural(days, 'day')) : boardStatus(item);
}

function row(item: BoardItem, readAt: string, stale: Map<string, number>): string {
  return `<li class="row">
<p class="row__meta"><span class="row__project">${escapeHtml(shortName(item.repository))}</span> <span class="row__read">${escapeHtml(readAt)}</span></p>
<p class="row__title">${link(item.url, item.title)} <span class="row__number">#${item.number}</span></p>
<p class="row__state">${rowState(item, stale)}</p>
</li>`;
}

function filterOptions(model: Overview) {
  const all = [...model.now, ...model.next, ...model.later];
  const unique = (values: (string | null)[]) => [...new Set(values.filter((v): v is string => v !== null))].sort();
  return { repository: unique(all.map(i => i.repository)), frente: unique(all.map(i => i.frente)) };
}
// Unknown filter values are ignored, so the form and the rows always agree.
export function resolveFilters(model: Overview, requested: Partial<Filters> = {}): Filters {
  const options = filterOptions(model);
  const pick = (value: string | null | undefined, allowed: string[]) => value && allowed.includes(value) ? value : null;
  return { repository: pick(requested.repository, options.repository), frente: pick(requested.frente, options.frente) };
}

function select(name: string, label: string, allLabel: string, values: string[], current: string | null, text = (v: string) => v) {
  const options = [`<option value=""${current === null ? ' selected' : ''}>${allLabel}</option>`,
    ...values.map(v => `<option value="${escapeHtml(v)}"${v === current ? ' selected' : ''}>${escapeHtml(text(v))}</option>`)].join('');
  return `<div class="field"><label for="filter-${name}">${label}</label><select id="filter-${name}" name="${name}">${options}</select></div>`;
}

function wave(model: Overview, filters: Filters): string {
  const options = filterOptions(model);
  const keep = (i: BoardItem) => (!filters.repository || i.repository === filters.repository) && (!filters.frente || i.frente === filters.frente);
  const stale = new Map(model.staleItems.map(s => [s.item.id, s.days]));
  const filtered = filters.repository !== null || filters.frente !== null;
  const column = (id: string, title: string, hint: string, items: BoardItem[]) => {
    const rows = items.filter(keep).map(i => row(i, model.readAt, stale)).join('\n');
    const empty = filtered ? 'No items match the filters.' : 'Nothing here.';
    return `<section class="column" aria-labelledby="column-${id}">
<h3 id="column-${id}">${title} <span class="column__hint">${hint}</span></h3>
${rows ? `<ul class="rows">${rows}</ul>` : `<p class="empty">${empty}</p>`}
</section>`;
  };
  const clear = filtered ? ' <a href="/">Clear filters</a>' : '';
  return `<section class="wave" aria-labelledby="wave-title">
<h2 id="wave-title">Current wave</h2>
<form class="filters" method="get" action="/">
${select('repository', 'Repository', 'All repositories', options.repository, filters.repository, shortName)}
${select('frente', 'Frente', 'All frentes', options.frente, filters.frente)}
<div class="filters__actions"><button type="submit">Apply filters</button>${clear}</div>
</form>
<div class="columns">
${column('now', 'Now', 'In progress and in review', model.now)}
${column('next', 'Next', 'Próximo', model.next)}
${column('later', 'Later', 'Other open items', model.later)}
</div>
</section>`;
}

// Stuck work (issue #3), in the module shape of the redesign proposal: one status
// (glyph and word), a one-sentence headline, at most 3 items oldest first, exactly
// one "open in source" link and the read time. When the data could not be read it
// shows nodata and no number. No holder is shown: the board has no confirmed field
// for who holds an item, and it is never inferred from commenters.
export const STUCK_CAP = 3;
function nodataBadge(): string {
  return `<span class="state state--nodata">${nodataGlyph()}<span class="state__word">${NODATA.word}</span></span>`;
}
function stuckItem({ item, days }: { item: BoardItem; days: number }): string {
  return `<li class="stuck__item">
<p class="stuck__title">${link(item.url, item.title)} <span class="stuck__number">${escapeHtml(shortName(item.repository))}#${item.number}</span></p>
<p class="stuck__meta"><span class="stuck__repo">${escapeHtml(shortName(item.repository))}</span> <span class="stuck__days">${plural(days, 'day')} waiting</span> ${boardStatus(item)}</p>
</li>`;
}
export function stuckModule(stuck: StuckWork, readAt: string | null, source: string = BOARD_URL): string {
  const head = '<h2 id="stuck-title">Stuck work</h2>';
  if (stuck.status === 'nodata' || readAt === null) {
    return `<section class="module stuck" aria-labelledby="stuck-title">
${head}
<p class="module__status">${nodataBadge()} <strong class="module__headline">The board read failed, so stuck work is unknown.</strong></p>
<p class="module__read">not read</p>
<p class="module__open">${link(source, 'Open the board')}</p>
</section>`;
  }
  const total = stuck.items.length;
  const status = total ? stateBadge('stuck') : stateBadge('done', '', 'OK');
  const headline = total ? `${total} ${total === 1 ? 'item' : 'items'} stuck` : 'Nothing stuck';
  const shown = stuck.items.slice(0, STUCK_CAP);
  const list = shown.length
    ? `<ol class="stuck__items" aria-label="Stuck items, oldest first">${shown.map(stuckItem).join('\n')}</ol>` : '';
  const open = total > STUCK_CAP ? `Open all ${total} on the board` : 'Open the board';
  return `<section class="module stuck" aria-labelledby="stuck-title">
${head}
<p class="module__status">${status} <strong class="module__headline">${headline}</strong></p>
<p class="module__read">${escapeHtml(readAt)} · no Status change for ${STUCK_DAYS} days or more, oldest first</p>
${list}
<p class="module__open">${link(source, open)}</p>
</section>`;
}

function exitLinks(exits: ExitLink[]): string {
  const items = exits.flatMap(e => safeUrl(e.url) ? [`<li>${link(e.url, e.label)}</li>`] : []);
  return items.length ? `<nav class="exits" aria-label="Other lab products"><ul class="exits__list">${items.join('')}</ul></nav>` : '';
}

// U7: Demerzel tasks, read only. Every way the read can fail is said in text, and
// nothing here is a control: no link, form or button reaches Demerzel or a harness.
const DEMERZEL_ABSENT: Record<Exclude<ProjectStatus['outcome'], 'read' | 'refused'>, string> = {
  'missing-command': 'not read: the demerzel command was not found on this Mac.',
  timeout: 'not read: Demerzel did not answer in time.',
  'too-large': 'not read: Demerzel answered with more output than Empire reads.',
  'bad-output': 'not read: Demerzel answered with output Empire could not read.',
  failed: 'not read: the demerzel status command failed.',
};
function demerzelTask(task: DemerzelTask): string {
  const detail = task.state === 'idle' ? (task.report === 'present' ? 'report ready' : 'no report') : '';
  const attention = task.attention ? ' <span class="demerzel__attention">needs attention</span>' : '';
  return `<li class="demerzel__row"><span class="demerzel__meta"><span class="demerzel__task">${escapeHtml(task.id)}</span> <span class="demerzel__harness">${escapeHtml(task.harness)}</span></span>
<span class="demerzel__state">${harnessBadge(task.state, detail)}${attention}</span></li>`;
}
function demerzelProject(p: ProjectStatus): string {
  const name = `<span class="health__repo">${escapeHtml(shortName(p.repository))}</span>`;
  if (p.outcome === 'refused') return `<li class="health__row">${name} <span class="demerzel__note">not read: Demerzel refused the status read (${escapeHtml(p.refusal)}).</span></li>`;
  if (p.outcome !== 'read') return `<li class="health__row">${name} <span class="demerzel__note">${DEMERZEL_ABSENT[p.outcome]}</span></li>`;
  const attention = p.tasks.filter(t => t.attention).length;
  const summary = [plural(p.tasks.length, 'open task'), ...(attention ? [`${attention} need${attention === 1 ? 's' : ''} attention`] : []),
    ...(p.closed ? [`${p.closed} closed`] : [])].join(', ');
  const tasks = p.tasks.length
    ? `\n<ul class="demerzel__tasks" aria-label="${escapeHtml(shortName(p.repository))} tasks">${p.tasks.map(demerzelTask).join('\n')}</ul>` : '';
  return `<li class="demerzel__project"><p class="health__row">${name} <span class="demerzel__summary">${summary}</span></p>${tasks}</li>`;
}
export function demerzelBlock(panel: DemerzelPanel | null): string {
  if (!panel) return '';
  const head = '<h3>Demerzel tasks</h3>';
  if (panel.kind === 'no-registry') return `${head}\n<p class="demerzel__note">No Demerzel registry for the board's repositories on this Mac, so no task is shown.</p>`;
  if (panel.kind === 'unavailable') return `${head}\n<p class="demerzel__note">Demerzel status could not be read, so no task is shown.</p>`;
  return `${head}
<p class="health__read">${escapeHtml(formatReadAt(new Date(panel.readAt)))} from demerzel status</p>
<ul class="health__list demerzel">${panel.projects.map(demerzelProject).join('\n')}</ul>`;
}

function health(model: Overview): string {
  const ci = model.health.map(h => {
    const key = ciState(h.conclusion);
    const plain = h.status === 'unavailable' ? 'unavailable'
      : (h.conclusion ?? h.status).replaceAll('_', ' ');
    // A passing run uses the Done glyph with the word "Passing". A red run names the
    // repository's real default branch from the reader, never a guessed "main".
    const word = key === 'done' ? 'Passing' : h.defaultBranch ? `CI red on ${h.defaultBranch}` : undefined;
    const state = key ? stateBadge(key, '', word)
      : `<span class="state state--none"><span class="state__word">${escapeHtml(plain)}</span></span>`;
    const branch = h.defaultBranch ? ` <span class="health__branch">${escapeHtml(h.defaultBranch)}</span>` : '';
    const badge = 'sourceNote' in h && h.sourceNote ? ` ${NOT_CONFIRMED}` : '';
    return `<li class="health__row"><span class="health__repo">${link(h.source, shortName(h.repository))}${branch}</span> ${state}${badge}</li>`;
  }).join('\n');
  const legend = STATE_ORDER.map(k => `<li>${stateBadge(k)}</li>`).join('');
  return `<aside class="health" aria-labelledby="health-title">
<h2 id="health-title">Health</h2>
<p class="health__read">${escapeHtml(model.readAt)}</p>
<h3>CI on the default branch</h3>
${ci ? `<ul class="health__list">${ci}</ul>` : '<p class="empty">No repository read.</p>'}
${demerzelBlock(model.demerzel)}
<h3>Bots</h3>
<ul class="health__list"><li class="health__row"><span class="health__repo">Bot routines</span> ${NOT_CONFIRMED}</li></ul>
<h3>State legend</h3>
<ul class="legend">${legend}</ul>
<p class="legend__note"><span class="state state--queue">${queueMarker()}<span class="state__word">Next, Backlog, No status:</span></span> queue marker, not a delivery state</p>
</aside>`;
}

export function renderOverviewPage(model: Overview, options: RenderOptions = {}): string {
  const now = options.now ?? new Date();
  const filters = resolveFilters(model, options.filters);
  return document(`${projectStatus(model)}${band(model, now)}
<div class="page">
${intro(model, options.sample ?? false)}
<div class="layout">
<main class="main">
${risk(model)}
${stuckModule(model.stuckWork, model.readAt, model.source)}
${wave(model, filters)}
</main>
${health(model)}
</div>
${exitLinks(options.exits ?? EXIT_LINKS)}
</div>`);
}

export function renderErrorPage(): string {
  return document(`<div class="page">
<main class="main error">
<h1>Could not read the board</h1>
<p>Empire could not read GitHub, so it shows no data rather than partial data.</p>
<p><a href="/?refresh=1">Retry</a></p>
${stuckModule({ status: 'nodata' }, null)}
</main>
</div>`, 'Empire overview: read failed');
}
