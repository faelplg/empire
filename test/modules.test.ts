// Issue #10 v0.1, section 6: AC1 to AC3 on fixtures, the stress case and failed reads.
// The browser half (first viewport, scrollHeight, reflow) is in scripts/dom-audit.ts.
import { test, expect } from 'bun:test';
import { buildOverview, BOARD_URL } from '../src/overview';
import { parseSnapshot, type Snapshot } from '../src/snapshot';
import { renderOverviewPage, renderErrorPage } from '../src/ui/render';
import { buildModules, buildAnswers, humanDate, humanDay, ciStatus, MODULE_CAP, REGISTRATION_ORDER } from '../src/modules';
import { toProjectStatus, type DemerzelPanel } from '../src/demerzel';
import { STATUSES, STATUS_ORDER, worst, type StatusKey } from '../src/ui/states';
import { stressSnapshot } from './support/stress';
import { canonicalGeometry } from './support/geometry';
import raw from '../fixtures/snapshot.json';
import expected from '../fixtures/projections.json';
import statusFixture from '../fixtures/demerzel-status.json';
import refusalFixture from '../fixtures/demerzel-refusal.json';

const snapshot = parseSnapshot(structuredClone(raw));
const now = new Date(expected.now);
const demerzel: DemerzelPanel = { kind: 'read', readAt: now.toISOString(), projects: [
  toProjectStatus('faelplg/radiant', { kind: 'exited', code: 1, stdout: JSON.stringify(statusFixture) }),
  toProjectStatus('faelplg/aikm', { kind: 'exited', code: 2, stdout: JSON.stringify(refusalFixture) }),
] };
const text = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const render = (s: Snapshot, panel: DemerzelPanel | null = demerzel, at = now) => renderOverviewPage(buildOverview(s, at, panel), { now: at });

interface Card { id: string; status: string; html: string }
const cards = (html: string): Card[] => [...html.matchAll(/<section class="module module--(\w+)" id="module-(\w+)"[\s\S]*?<\/section>/g)]
  .map(m => ({ status: m[1]!, id: m[2]!, html: m[0] }));
const chips = (html: string) => [...html.matchAll(/<span class="status status--(\w+)"><svg[^>]*aria-hidden="true"[^>]*data-shape="([\w-]+)"[\s\S]*?<\/svg><span class="status__word">([^<]+)<\/span><\/span>/g)]
  .map(m => ({ key: m[1]!, shape: m[2]!, word: m[3]! }));
const links = (html: string) => [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g)].map(m => ({ href: m[1]!, text: m[2]! }));

// The module contract, checked on the rendered card (AC3).
function contract(card: Card, label: string) {
  const where = `${label} ${card.id}`;
  const title = /<h2 class="module__title"[^>]*>([^<]+)<\/h2>/.exec(card.html)?.[1];
  expect(title, where).toBeDefined();
  expect(title!.split(' ').length, where).toBeLessThanOrEqual(3);
  const top = /<div class="module__top">[\s\S]*?<\/div>/.exec(card.html)![0];
  const status = chips(top);
  expect(status, where).toHaveLength(1);
  expect(STATUS_ORDER, where).toContain(status[0]!.key as StatusKey);
  expect(status[0]!.key, where).toBe(card.status);
  expect(status[0]!.shape, where).toBe(status[0]!.key);
  expect(status[0]!.word, where).toBe(STATUSES[status[0]!.key as StatusKey].word);
  const headline = /<p class="module__headline">([^<]+)<\/p>/.exec(card.html)?.[1] ?? '';
  expect(headline.trim().length, where).toBeGreaterThan(0);
  const items = [...card.html.matchAll(/<li class="module__item">([\s\S]*?)<\/li>/g)].map(m => m[1]!);
  expect(items.length, where).toBeLessThanOrEqual(MODULE_CAP);
  for (const item of items) {
    expect(item, where).toMatch(/class="module__label"/);
    // Every item with a source is a link to it; only Demerzel items have no per-item source.
    if (card.id !== 'demerzel') expect(item, where).toMatch(/<a class="module__label" href="https:\/\/github\.com\/[^"]+">/);
    expect(item.split('class="module__meta"').length - 1, where).toBe(1);
    expect(chips(item), where).toHaveLength(1);
  }
  // Module status is the worst of its items (Delivery risk may add the project's own status;
  // Demerzel task chips show the harness state, so that module is checked on its data below).
  const itemStatuses = items.map(i => chips(i)[0]!.key as StatusKey);
  if (items.length && card.id !== 'risk' && card.id !== 'demerzel') expect(card.status, where).toBe(worst(itemStatuses));
  const open = /<p class="module__open">([\s\S]*?)<\/p>/.exec(card.html)![1]!;
  expect(links(open), where).toHaveLength(1);
  expect(card.html.split('class="module__open"').length - 1, where).toBe(1);
  const read = /<p class="module__read">([^<]+)<\/p>/.exec(card.html)![1]!;
  if (card.status === 'nodata' && read === 'not read') {
    expect(headline, where).toMatch(/fail/i);
    expect(headline, where).not.toMatch(/\d/);
  } else expect(read, where).toMatch(/^read at \d{2}:\d{2}$/);
}
function priority(html: string, label: string) {
  const order = cards(html).map(c => STATUS_ORDER.indexOf(c.status as StatusKey));
  expect(order, label).toEqual(order.toSorted((a, b) => a - b));
}
function cuts(html: string, label: string) {
  expect(html, label).not.toMatch(/<(form|select|input|button)\b/);
  expect(html, label).not.toMatch(/id="column-|class="legend|class="milestone__items|class="row"/);
  expect(text(html), label).not.toMatch(/source not confirmed|Bot routines|AI spend|Example|Current wave|Apply filters|State legend/);
  // Human dates only, never raw ISO.
  expect(text(html), label).not.toMatch(/\d{4}-\d{2}-\d{2}|T\d{2}:\d{2}|dueOn/);
  // One read time per module, never per row.
  expect(html.split('class="module__read"').length - 1, label).toBe(cards(html).length);
  expect(text(html).match(/read at/g)?.length ?? 0, label).toBeLessThanOrEqual(cards(html).length + 1);
}

const CASES: [string, string][] = [
  ['fixture', render(snapshot)],
  ['stress', render(stressSnapshot(now))],
  ['fixture without Demerzel', render(snapshot, null)],
];

test('AC1: both answers come first, as words, each linking in-page to a module', () => {
  for (const [label, html] of CASES) {
    const body = html.slice(html.indexOf('<body>'));
    const answers = [...body.matchAll(/<section class="answer"[\s\S]*?<\/section>/g)].map(m => m[0]);
    expect(answers, label).toHaveLength(2);
    expect(text(answers[0]!), label).toStartWith('What needs you now?');
    expect(text(answers[1]!), label).toStartWith('Is anything broken?');
    expect(body.indexOf('class="answers"'), label).toBeLessThan(body.indexOf('class="modules"'));
    for (const answer of answers) {
      const sentence = /<p class="answer__sentence"><a href="#module-(\w+)">([^<]+)<\/a><\/p>/.exec(answer);
      expect(sentence, label).not.toBeNull();
      expect(sentence![2], label).toMatch(/[a-z]{3,}/i);
      expect(body, label).toContain(`id="module-${sentence![1]}"`);
      expect(chips(answer), label).toHaveLength(1);
      expect(answer.split('class="answer__line"').length - 1, label).toBe(1);
    }
    // Inside every card, the chip and the headline come before the items.
    for (const card of cards(html)) {
      expect(card.html.indexOf('module__headline'), label).toBeLessThan(card.html.indexOf('module__open'));
      if (card.html.includes('module__items')) expect(card.html.indexOf('module__headline')).toBeLessThan(card.html.indexOf('module__items'));
    }
  }
});

test('AC1: fixture answers say what needs Rafael and what is broken', () => {
  const [needs, broken] = buildAnswers(buildModules(buildOverview(snapshot, now, demerzel), now));
  expect(needs).toMatchObject({ sentence: '2 PRs waiting on you', status: 'attention', target: 'waiting' });
  expect(needs.line).toStartWith('Oldest: architecture-systems#7, 3 days waiting.');
  // The fixture's Demerzel read is partial (aikm refused), so it shows no task count.
  expect(needs.line).toContain('Demerzel status: Status read partly failed');
  expect(broken).toMatchObject({ sentence: '3 items stuck', status: 'blocked', target: 'stuck' });
  expect(broken.line).toContain('Delivery risk, 1 milestone due by Dec 11');
  // Nothing open: both answers still say it in words, with the ok status.
  const calm = buildAnswers(buildModules(buildOverview({ ...snapshot, items: [], prs: [], statusUpdates: [],
    ci: snapshot.ci.filter(c => c.status !== 'unavailable') }, now), now));
  expect(calm.map(a => [a.sentence, a.status])).toEqual([['Nothing needs you now', 'ok'], ['Nothing is broken', 'ok']]);
});

test('AC1: with no PRs and a failed Demerzel read, the answer is unknown, never "Nothing needs you now"', () => {
  const quiet = { ...snapshot, prs: [] };
  const needs = (panel: DemerzelPanel) => buildAnswers(buildModules(buildOverview(quiet, now, panel), now))[0];
  for (const panel of [{ kind: 'unavailable' } as DemerzelPanel,
    { kind: 'read', readAt: now.toISOString(), projects: [toProjectStatus('faelplg/radiant', { kind: 'timeout' })] } as DemerzelPanel]) {
    expect(needs(panel)).toEqual({ question: 'What needs you now?', sentence: 'Unknown, the Demerzel read failed', status: 'nodata',
      target: 'demerzel', line: 'No PR waiting, but Demerzel status could not be read.' });
  }
  // Part of the Demerzel read failed and nothing that was read needs attention.
  const quietTasks = { ...statusFixture, tasks: statusFixture.tasks.filter(t => t.id === 'TC-0007.1') };
  const partial = needs({ kind: 'read', readAt: now.toISOString(), projects: [
    toProjectStatus('faelplg/radiant', { kind: 'exited', code: 0, stdout: JSON.stringify(quietTasks) }), toProjectStatus('faelplg/aikm', { kind: 'timeout' })] });
  expect(partial).toMatchObject({ sentence: 'Unknown, the Demerzel read partly failed', status: 'nodata' });
  const html = render(quiet, { kind: 'unavailable' });
  expect(text(html)).not.toContain('Nothing needs you');
});

test('AC2: height is bounded by the cap: at most 3 items with one meta line each, whatever the data', () => {
  const html = render(stressSnapshot(now));
  expect(cards(html).map(c => c.id).toSorted()).toEqual(['ci', 'demerzel', 'risk', 'stuck', 'waiting']);
  for (const card of cards(html)) {
    expect([...card.html.matchAll(/<li class="module__item">/g)].length, card.id).toBeLessThanOrEqual(MODULE_CAP);
  }
  // The dropped items are counted in the open link, never listed.
  const byId = new Map(cards(html).map(c => [c.id, c.html]));
  expect(links(/<p class="module__open">[\s\S]*?<\/p>/.exec(byId.get('stuck')!)![0])).toEqual([{ href: BOARD_URL, text: 'Open all 9 on the board' }]);
  expect(text(byId.get('risk')!)).toContain('Open all 6 on the board');
  expect(text(byId.get('stuck')!)).toContain('9 items stuck');
});

test('AC3: every module follows the contract on fixtures, stress and failed reads, in priority order', () => {
  const failedModel = { ...buildOverview(snapshot, now, { kind: 'unavailable' }), stuckWork: { status: 'nodata' as const },
    milestonesAtRisk: null as never, health: snapshot.ci.map(c => ({ ...c, status: 'unavailable', readAt: '', source: null })) };
  const failedPage = renderOverviewPage(failedModel, { now });
  for (const [label, html] of [...CASES, ['failed read', failedPage], ['error page', renderErrorPage()]] as [string, string][]) {
    expect(cards(html).length, label).toBeGreaterThanOrEqual(4);
    for (const card of cards(html)) contract(card, label);
    priority(html, label);
    cuts(html, label);
  }
  // Failed reads: nodata and a headline that says so, no stale number anywhere in the card.
  for (const card of cards(failedPage)) {
    expect(card.status, card.id).toBe(card.id === 'waiting' ? 'attention' : 'nodata');
    if (card.id === 'waiting') continue;
    expect(text(card.html), card.id).toMatch(/read failed/);
    expect(text(/<p class="module__headline">[^<]+<\/p>/.exec(card.html)![0]), card.id).not.toMatch(/\d/);
  }
  expect(text(cards(failedPage).find(c => c.id === 'demerzel')!.html)).toContain('Status read failed');
  for (const card of cards(renderErrorPage())) {
    expect(card.status).toBe('nodata');
    expect(text(card.html)).not.toMatch(/\d/);
  }
});

test('AC3: priority order is attention, blocked, risk, nodata, ok; ties keep registration order', () => {
  expect(cards(render(snapshot)).map(c => `${c.id}:${c.status}`)).toEqual(
    ['waiting:attention', 'demerzel:attention', 'stuck:blocked', 'risk:risk', 'ci:nodata']);
  const calm = render({ ...snapshot, prs: [], items: [], statusUpdates: [], ci: snapshot.ci.filter(c => c.status !== 'unavailable') }, null);
  expect(cards(calm).map(c => `${c.id}:${c.status}`)).toEqual(['waiting:ok', 'risk:ok', 'stuck:ok', 'ci:ok']);
  // All five modules ok: the DOM order is exactly the registration order.
  const quiet = { ...statusFixture, tasks: statusFixture.tasks.filter(t => t.id === 'TC-0007.1') };
  const allOk = render({ ...snapshot, prs: [], items: [], statusUpdates: [], ci: snapshot.ci.filter(c => c.status !== 'unavailable') },
    { kind: 'read', readAt: now.toISOString(), projects: [toProjectStatus('faelplg/radiant', { kind: 'exited', code: 0, stdout: JSON.stringify(quiet) })] });
  expect(cards(allOk).map(c => `${c.id}:${c.status}`)).toEqual(['waiting:ok', 'demerzel:ok', 'risk:ok', 'stuck:ok', 'ci:ok']);
  expect(cards(allOk).map(c => c.id)).toEqual([...REGISTRATION_ORDER]);
  // Every module failed: nodata ties keep the same order.
  expect(cards(renderErrorPage()).map(c => c.id)).toEqual(['waiting', 'risk', 'stuck', 'ci']);
  // Tab order follows the DOM: no positive tabindex anywhere.
  expect(render(snapshot)).not.toMatch(/tabindex="[1-9]/);
});

test('AC3: Stuck work keeps the issue #3 rule (7 days or more) with days waiting in text', () => {
  const card = cards(render(snapshot)).find(c => c.id === 'stuck')!;
  expect(text(card.html)).toContain('3 items stuck');
  expect(text(card.html)).toContain('No Status change for 7 days or more, oldest first.');
  expect(text(card.html).match(/21 days waiting/g)).toHaveLength(3);
});

test('AC3: Delivery risk carries the project status line and human dates only', () => {
  const card = cards(render(snapshot)).find(c => c.id === 'risk')!;
  expect(text(card.html)).toContain('1 milestone due by Dec 11');
  expect(text(card.html)).toContain('Project status: At risk, last update Dec 4.');
  expect(text(card.html)).toContain('radiant · due Dec 11 · 5 open items');
  expect(links(card.html)[0]).toEqual({ href: 'https://github.com/faelplg/radiant/milestones', text: 'radiant v1.0' });
  // Overdue milestones say so in words.
  const late = cards(render(snapshot, null, new Date('2026-12-13T12:00:00Z'))).find(c => c.id === 'risk')!;
  expect(text(late.html)).toContain('1 milestone overdue');
  expect(text(late.html)).toContain('overdue, was due Dec 11');
  // A project at risk with nothing dated still shows risk, in the module, not a page band.
  const project = cards(render({ ...snapshot, items: [] }, null)).find(c => c.id === 'risk')!;
  expect(project.status).toBe('risk');
  expect(text(project.html)).toContain('Project at risk');
  expect(humanDate('2026-12-11T00:00:00Z')).toBe('Dec 11');
  expect(humanDate('2026-12-11')).toBe('Dec 11');
  // An update posted at 01:30 UTC on Dec 5 is still Dec 4 in Brasilia.
  expect(humanDay('2026-12-05T01:30:00Z')).toBe('Dec 4');
});

test('AC3: CI health lists problem repos first and collapses all green to "All N passing"', () => {
  const ci = (html: string) => cards(html).find(c => c.id === 'ci')!;
  const fixture = ci(render(snapshot));
  expect(fixture.status).toBe('nodata');
  expect(text(fixture.html)).toContain('1 of 2 repos readable');
  expect(links(fixture.html)).toContainEqual({ href: 'https://github.com/faelplg/empire/actions', text: 'empire' });
  expect(text(fixture.html)).not.toContain('faelplg.github.io');
  const green = ci(render({ ...snapshot, ci: snapshot.ci.filter(c => c.status !== 'unavailable') }));
  expect(green.status).toBe('ok');
  expect(text(green.html)).toContain('All 1 passing');
  expect(green.html).not.toContain('module__items');
  const stress = ci(render(stressSnapshot(now)));
  expect(stress.status).toBe('blocked');
  expect(text(stress.html)).toContain('2 of 10 repos failing');
  expect([...stress.html.matchAll(/<li class="module__item">[\s\S]*?status--(\w+)/g)].map(m => m[1])).toEqual(['blocked', 'blocked', 'nodata']);
  for (const c of ['failure', 'timed_out', 'cancelled', 'startup_failure']) expect(ciStatus({ status: 'completed', conclusion: c })).toBe('blocked');
  for (const c of ['success', 'skipped', 'stale', 'neutral']) expect(ciStatus({ status: 'completed', conclusion: c })).toBe('ok');
  for (const status of ['queued', 'in_progress', 'waiting', 'completed']) expect(ciStatus({ status, conclusion: null }), status).toBe('nodata');
  expect(ciStatus({ status: 'completed', conclusion: 'action_required' })).toBe('attention');
  expect(ciStatus({ status: 'unavailable', conclusion: null })).toBe('nodata');
});

test('AC3: a running or unconcluded CI run is never counted as passing and is listed as such', () => {
  const card = (ci: Snapshot['ci']) => cards(render({ ...snapshot, ci })).find(c => c.id === 'ci')!;
  const green = snapshot.ci.find(c => c.status !== 'unavailable')!;
  const running = { ...green, repository: 'faelplg/radiant', status: 'in_progress', conclusion: null, url: 'https://github.com/faelplg/radiant/actions/runs/9' };
  const one = card([green, running]);
  expect(one.status).toBe('nodata');
  expect(text(one.html)).toContain('1 of 2 runs without a result');
  expect(text(one.html)).not.toContain('passing');
  expect(text(one.html)).toContain('radiant No data in progress, no result yet on master');
  expect(card([running]).html).not.toMatch(/All 1 passing/);
  // Completed without a conclusion is not passing either.
  expect(text(card([green, { ...running, status: 'completed' }]).html)).toContain('no result on master');
  // Running and unreadable together: say how many passed.
  const unread = snapshot.ci.find(c => c.status === 'unavailable')!;
  expect(text(card([green, running, unread]).html)).toContain('1 of 3 passing');
});

test('AC3: Demerzel status: "N of M tasks need attention", "All M tasks ok", "Status read failed"; omitted without a source', () => {
  const card = (panel: DemerzelPanel | null) => cards(render(snapshot, panel)).find(c => c.id === 'demerzel');
  const fixture = card(demerzel)!;
  expect(fixture.status).toBe('attention');
  // Partial read (aikm refused): no task count.
  expect(text(fixture.html)).toContain('Status read partly failed');
  // A full read shows the count.
  const full = card({ kind: 'read', readAt: now.toISOString(), projects: [demerzel.kind === 'read' ? demerzel.projects[0]! : null!] })!;
  expect(text(full.html)).toContain('6 of 9 tasks need attention');
  expect(text(fixture.html)).toContain('1 of 2 projects not read.');
  // Each task shows its own harness state as a word plus its glyph, not one shared Needs-you chip.
  const tasks = [...fixture.html.matchAll(/<li class="module__item"><span class="module__label">(TC-[\d.]+)<\/span>([\s\S]*?)<\/li>/g)];
  expect(tasks.map(t => [t[1], chips(t[2]!).map(c => `${c.key}|${c.shape}|${c.word}`)])).toEqual([
    ['TC-0007.2', ['harness|harness-blocked|Blocked']], ['TC-0007.4', ['harness|harness-idle|Idle']], ['TC-0007.5', ['harness|harness-lost|Lost']]]);
  expect(text(fixture.html)).toContain('TC-0007.2 Blocked radiant · claude-code · needs attention');
  // A blocked task uses the same square as the Blocked status, in body text color.
  const blockedTask = /<svg[^>]*data-shape="harness-blocked"[^>]*>([\s\S]*?)<\/svg>/.exec(tasks[0]![2]!)![1]!;
  expect(canonicalGeometry(blockedTask)).toBe(canonicalGeometry(STATUSES.blocked.shape));
  expect(text(fixture.html)).toContain('Open Demerzel, 7 in all');
  // The module status stays the worst of its items: the tasks need attention.
  const data = buildModules(buildOverview(snapshot, now, demerzel), now).find(m => m.id === 'demerzel')!;
  expect(data.status).toBe(worst(data.items.map(i => i.status)));
  expect(data.items.map(i => [i.status, i.state])).toEqual([['attention', 'blocked'], ['attention', 'idle'], ['attention', 'lost']]);
  const quiet = { ...statusFixture, tasks: statusFixture.tasks.filter(t => t.id === 'TC-0007.1') };
  const ok = card({ kind: 'read', readAt: now.toISOString(), projects: [toProjectStatus('faelplg/radiant', { kind: 'exited', code: 0, stdout: JSON.stringify(quiet) })] })!;
  expect(ok.status).toBe('ok');
  expect(text(ok.html)).toContain('All 1 task ok');
  const failedRead = card({ kind: 'unavailable' })!;
  expect(failedRead.status).toBe('nodata');
  expect(text(failedRead.html)).toContain('Status read failed');
  const allRefused = card({ kind: 'read', readAt: now.toISOString(), projects: [toProjectStatus('faelplg/aikm', { kind: 'timeout' })] })!;
  expect(text(allRefused.html)).toContain('Status read failed');
  expect(card(null)).toBeUndefined();
  expect(card({ kind: 'no-registry' })).toBeUndefined();
});

test('header: wordmark, last read in Brasilia time, Refresh and Open board, after a first skip link', () => {
  const html = render(snapshot);
  const body = html.slice(html.indexOf('<body>'));
  expect(body.indexOf('<a class="skip" href="#main">')).toBeLessThan(body.indexOf('<header'));
  expect(body.indexOf('<a ')).toBe(body.indexOf('<a class="skip"'));
  const header = body.slice(body.indexOf('<header'), body.indexOf('</header>'));
  expect(text(header)).toBe('Empire Last read at 15:00 Brasilia time Refresh Open board');
  expect(links(header)).toEqual([{ href: '/?refresh=1', text: 'Refresh' }, { href: BOARD_URL, text: 'Open board' }]);
  expect(body).toContain('<main id="main"');
});

test('footer: everything else lives on the board, linked only to the board URL the snapshot has', () => {
  const html = render(snapshot);
  const footer = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
  expect(text(footer)).toContain('Everything else lives on the board: Now / Next / Later, all milestones and the backlog.');
  expect(links(footer)).toEqual([{ href: BOARD_URL, text: 'Open the board' }]);
});

// A failed PR read never shows a number (issue #10 module contract), and only an
// explicit PR-read failure counts: a CI row marked unavailable is not one.
test('Waiting on Rafael: one repository\'s PR read failed -> No data, no count, no "Nothing waiting"', () => {
  const pr = { repository: 'faelplg/radiant', number: 9, title: 'Read PR', url: 'https://github.com/faelplg/radiant/pull/9',
    createdAt: '2026-12-03T00:00:00Z', isDraft: false, openThreads: 0, resolvedThreads: 0, checkState: 'SUCCESS' };
  for (const prs of [[pr], []]) {
    const s = { ...snapshot, prs, prsUnread: ['faelplg/aikm'] } as Snapshot;
    const modules = buildModules(buildOverview(s, now), now);
    const waiting = modules.find(m => m.id === 'waiting')!;
    expect(waiting.status, `${prs.length} PRs`).toBe('nodata');
    expect(waiting.headline).toBe('PR read failed');
    expect(waiting.items).toEqual([]);
    const card = cards(render(s, null)).find(c => c.id === 'waiting')!;
    expect(text(card.html)).not.toMatch(/\d+ of \d+ PRs|Nothing waiting/);
    expect(text(card.html)).toContain('Empire shows no number it could not read.');
    const [needs] = buildAnswers(modules);
    expect(needs).toMatchObject({ sentence: 'Unknown, the PR read failed', status: 'nodata', target: 'waiting' });
    expect(text(render(s, null))).not.toMatch(/Nothing waiting on you|Nothing needs you now/);
  }
});

test('Waiting on Rafael: only the CI-runs read failed -> the PR count still shows', () => {
  const s = { ...snapshot, ci: snapshot.ci.map(c => ({ ...c, status: 'unavailable', conclusion: null, url: null })), prsUnread: [] } as Snapshot;
  const waiting = buildModules(buildOverview(s, now), now).find(m => m.id === 'waiting')!;
  expect(waiting).toMatchObject({ status: 'attention', headline: '2 of 3 PRs' });
  // Old snapshots without the field read the same way.
  expect(buildModules(buildOverview(snapshot, now), now).find(m => m.id === 'waiting')!.headline).toBe('2 of 3 PRs');
});

// A partial Demerzel read never shows a task count (issue #10 module contract).
test('Demerzel status: a partial read with tasks needing attention -> no count, the answer says it partly failed', () => {
  const modules = buildModules(buildOverview({ ...snapshot, prs: [] }, now, demerzel), now);
  const card = modules.find(m => m.id === 'demerzel')!;
  expect(card.headline).toBe('Status read partly failed');
  expect(card.headline).not.toMatch(/\d/);
  expect(card.status).toBe('attention');
  expect(card.sub).toBe('1 of 2 projects not read.');
  const [needs] = buildAnswers(modules);
  expect(needs).toMatchObject({ sentence: 'Demerzel tasks need attention', status: 'attention', target: 'demerzel' });
  expect(needs.line).toContain('Demerzel status read partly failed');
  expect(needs.line).not.toMatch(/\d+ of \d+ tasks/);
  expect(text(render({ ...snapshot, prs: [] }))).not.toMatch(/\d+ of \d+ tasks need attention|All \d+ tasks? ok|Nothing needs you now/);
});

test('Demerzel status: a partial read with nothing needing attention -> No data, no count, never "Nothing needs you now"', () => {
  const quietTasks = { ...statusFixture, tasks: statusFixture.tasks.filter(t => t.id === 'TC-0007.1') };
  const panel: DemerzelPanel = { kind: 'read', readAt: now.toISOString(), projects: [
    toProjectStatus('faelplg/radiant', { kind: 'exited', code: 0, stdout: JSON.stringify(quietTasks) }), toProjectStatus('faelplg/aikm', { kind: 'timeout' })] };
  const modules = buildModules(buildOverview({ ...snapshot, prs: [] }, now, panel), now);
  const card = modules.find(m => m.id === 'demerzel')!;
  expect(card).toMatchObject({ status: 'nodata', headline: 'Status read partly failed' });
  expect(buildAnswers(modules)[0]).toMatchObject({ sentence: 'Unknown, the Demerzel read partly failed', status: 'nodata' });
  expect(text(render({ ...snapshot, prs: [] }, panel))).not.toMatch(/All \d+ tasks? ok|Nothing needs you now/);
});

// Every CI row unreadable: the module says the read failed with no number, but still
// lists the repositories (at most 3), each linking to its Actions page.
test('CI health: every CI row unreadable -> "CI read failed", No data, repositories still link to /actions, no number', () => {
  const ci = ['aikm', 'demerzel', 'empire', 'radiant'].map(name =>
    ({ repository: `faelplg/${name}`, defaultBranch: null, conclusion: null, status: 'unavailable', url: null }));
  // No stuck work or delivery risk, so CI is what the broken answer names.
  const s = { ...snapshot, items: [], statusUpdates: [], ci } as Snapshot;
  const modules = buildModules(buildOverview(s, now), now);
  const module = modules.find(m => m.id === 'ci')!;
  expect(module).toMatchObject({ status: 'nodata', headline: 'CI read failed', sub: 'Empire shows no number it could not read.', read: null });
  const card = cards(render(s, null)).find(c => c.id === 'ci')!;
  const items = [...card.html.matchAll(/<li class="module__item">([\s\S]*?)<\/li>/g)].map(m => m[1]!);
  expect(items).toHaveLength(MODULE_CAP);
  expect(items.map(i => links(i)[0])).toEqual(['aikm', 'demerzel', 'empire'].map(name =>
    ({ href: `https://github.com/faelplg/${name}/actions`, text: name })));
  for (const item of items) expect(chips(item).map(c => c.key)).toEqual(['nodata']);
  // No number anywhere in the card, the open link included; still exactly one open link.
  expect(text(card.html)).not.toMatch(/\d/);
  expect(links(/<p class="module__open">[\s\S]*?<\/p>/.exec(card.html)![0])).toHaveLength(1);
  contract(card, 'all CI unreadable');
  // The broken answer names the failed read and shows no number.
  const broken = buildAnswers(modules)[1];
  expect(broken.sentence).toBe('CI read failed');
  expect(broken.status).toBe('nodata');
  const strip = render(s, null).match(/<section class="answer"[\s\S]*?<\/section>/g)![1]!;
  expect(text(strip)).toContain('CI read failed');
  expect(text(strip)).not.toMatch(/\d/);
});
