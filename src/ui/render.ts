// Server-rendered overview (issue #10 v0.1). Pure functions, no client JavaScript.
// The page answers "what needs you now?" and "is anything broken?"; everything else
// is a link to the board. The status chip, module card and answer strip are
// temporary here, see docs/adr/0001-temporary-overview-components.md.
import { BOARD_URL, type buildOverview } from '../overview';
import { buildModules, buildAnswers, failedModules, type Module, type ModuleItem, type Answer } from '../modules';
import { STATUSES, HARNESS_WORDS, statusGlyph, harnessGlyph, type StatusKey, type HarnessKey } from './states';

export type Overview = ReturnType<typeof buildOverview>;
export interface ExitLink { label: string; url: string }
export interface RenderOptions { sample?: boolean; now?: Date; exits?: ExitLink[] }

// Exit links to other lab products (issue #3, AC4): plain links, never a re-render.
// Only URLs confirmed from the products' own repositories belong here. As of
// 2026-12-07 neither has one: the Demerzel cockpit (faelplg/demerzel#33) is not
// built, and the architecture-systems showcase is only served locally by its
// preview script. So the list is empty and the footer renders no exit links.
export const EXIT_LINKS: ExitLink[] = [];

const TITLE = 'Empire overview';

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

// Status chip: always the glyph and the word; color is reinforcement only.
export function statusChip(key: StatusKey): string {
  return `<span class="status status--${key}">${statusGlyph(key)}<span class="status__word">${STATUSES[key].word}</span></span>`;
}

// A Demerzel task's harness state: its glyph and Demerzel's word, in body text color.
export function harnessChip(key: HarnessKey): string {
  return `<span class="status status--harness">${harnessGlyph(key)}<span class="status__word">${HARNESS_WORDS[key]}</span></span>`;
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

// The read time is the last successful read, in Brasilia time ("read at 15:00").
function header(readAt: string | null, board: string, sample: boolean, refresh = 'Refresh'): string {
  const read = readAt ? `Last ${escapeHtml(readAt)} Brasilia time` : 'Not read';
  const marker = sample ? '<span class="sample">Sample data</span> ' : '';
  return `<a class="skip" href="#main">Skip to the answers</a>
<header class="top">
<h1 class="wordmark">Empire</h1>
<div class="top__actions"><p class="top__read">${marker}${read}</p><a href="/?refresh=1">${refresh}</a>${link(board, 'Open board', 'button')}</div>
</header>`;
}

function answer(a: Answer, index: number): string {
  return `<section class="answer" aria-labelledby="question-${index}">
<h2 class="answer__question" id="question-${index}">${escapeHtml(a.question)}</h2>
<p class="answer__sentence"><a href="#module-${escapeHtml(a.target)}">${escapeHtml(a.sentence)}</a></p>
<p class="answer__status">${statusChip(a.status)}</p>
<p class="answer__line">${escapeHtml(a.line)}</p>
</section>`;
}

function item(i: ModuleItem): string {
  return `<li class="module__item">${link(i.url, i.label, 'module__label')}
<p class="module__meta">${i.state ? harnessChip(i.state) : statusChip(i.status)} <span>${escapeHtml(i.meta)}</span></p></li>`;
}

export function moduleCard(m: Module): string {
  const id = escapeHtml(m.id);
  const items = m.items.length ? `\n<ol class="module__items" aria-label="${escapeHtml(m.title)}, worst first">${m.items.map(item).join('\n')}</ol>` : '';
  return `<section class="module module--${m.status}" id="module-${id}" aria-labelledby="module-${id}-title">
<div class="module__top"><h2 class="module__title" id="module-${id}-title">${escapeHtml(m.title)}</h2>${statusChip(m.status)}</div>
<p class="module__headline">${escapeHtml(m.headline)}</p>${m.sub ? `\n<p class="module__sub">${escapeHtml(m.sub)}</p>` : ''}${items}
<p class="module__open">${link(m.open.url, m.open.label)}</p>
<p class="module__read">${m.read ? escapeHtml(m.read) : 'not read'}</p>
</section>`;
}

// The exit row replaces the cut Now / Next / Later columns, the milestone list and
// the backlog: one link to the board, plus any confirmed exit to another product.
function footer(board: string, exits: ExitLink[]): string {
  const others = exits.flatMap(e => safeUrl(e.url) ? [`<li>${link(e.url, e.label)}</li>`] : []);
  return `<footer class="exit">
<p class="exit__lead">Everything else lives on the board: Now / Next / Later, all milestones and the backlog.</p>
<ul class="exit__links"><li>${link(board, 'Open the board')}</li>${others.join('')}</ul>
</footer>`;
}

function page(modules: Module[], readAt: string | null, board: string, options: RenderOptions, refresh?: string): string {
  const answers = buildAnswers(modules);
  return `${header(readAt, board, options.sample ?? false, refresh)}
<main id="main" tabindex="-1">
<div class="answers">
${answers.map(answer).join('\n')}
</div>
<div class="modules">
${modules.map(moduleCard).join('\n')}
</div>
</main>
${footer(board, options.exits ?? EXIT_LINKS)}`;
}

export function renderOverviewPage(model: Overview, options: RenderOptions = {}): string {
  const now = options.now ?? new Date();
  return document(page(buildModules(model, now), model.readAt, model.source, options));
}

// A failed board read: every board module is nodata and says the read failed.
export function renderErrorPage(): string {
  return document(page(failedModules(BOARD_URL), null, BOARD_URL, {}, 'Retry'), 'Empire overview: read failed');
}
