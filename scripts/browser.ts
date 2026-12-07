// Zero-dependency headless Chrome driver over the Chrome DevTools Protocol,
// plus the fixture snapshots the audit and screenshot scripts serve.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSnapshot, type Snapshot, type PullRequest } from '../src/snapshot';
import recorded from '../fixtures/recorded-snapshot.json';
import prFixture from '../fixtures/pr-reader.json';
import demerzelStatus from '../fixtures/demerzel-status.json';
import demerzelRefusal from '../fixtures/demerzel-refusal.json';
import { toProjectStatus, type DemerzelSource } from '../src/demerzel';

const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export function chromePath(): string {
  const candidates = [process.env.CHROME_BIN, DEFAULT_CHROME].filter((p): p is string => !!p);
  const found = candidates.find(p => existsSync(p));
  if (!found) {
    console.error(`Chrome not found. Set CHROME_BIN or install Google Chrome at "${DEFAULT_CHROME}".`);
    process.exit(2);
  }
  return found;
}

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };
export class Page {
  private id = 0;
  private pending = new Map<number, Pending>();
  private listeners: { method: string; resolve: (params: any) => void }[] = [];
  constructor(private socket: WebSocket, private sessionId: string) {
    socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data));
      if (message.id !== undefined && this.pending.has(message.id)) {
        const p = this.pending.get(message.id)!; this.pending.delete(message.id);
        if (message.error) p.reject(new Error(`${message.error.message} (${message.error.code})`)); else p.resolve(message.result);
      } else if (message.method && message.sessionId === this.sessionId) {
        this.listeners = this.listeners.filter(l => l.method === message.method ? (l.resolve(message.params), false) : true);
      }
    });
  }
  send<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.id + 1000;
    this.socket.send(JSON.stringify({ id, method, params, sessionId: this.sessionId }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  once(method: string): Promise<any> { return new Promise(resolve => this.listeners.push({ method, resolve })); }
  async evaluate<T>(expression: string): Promise<T> {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(`Page script failed: ${result.exceptionDetails.text}`);
    return result.result.value as T;
  }
  async viewport(width: number, height: number) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }
  async goto(url: string) {
    const loaded = this.once('Page.loadEventFired');
    await this.send('Page.navigate', { url });
    await loaded;
  }
  async key(key: string, code: number, modifiers = 0) {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await this.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers });
    }
  }
}

export interface Browser { page: Page; close: () => Promise<void> }
export async function launch(): Promise<Browser> {
  const profile = mkdtempSync(join(tmpdir(), 'empire-chrome-'));
  const proc = Bun.spawn([chromePath(), '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-extensions', 'about:blank'],
  { stdout: 'ignore', stderr: 'pipe' });
  const reader = proc.stderr.getReader(); let log = '';
  const endpoint = await (async () => {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read(); if (done) break;
      log += new TextDecoder().decode(value);
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(log); if (match) return match[1]!;
    }
    throw new Error('Chrome did not expose a DevTools endpoint');
  })();
  reader.releaseLock();
  const socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0;
  const browserCall = (method: string, params: Record<string, unknown>) => new Promise<any>((resolve, reject) => {
    const callId = ++id;
    const onMessage = (event: MessageEvent) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== callId) return;
      socket.removeEventListener('message', onMessage);
      if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
    };
    socket.addEventListener('message', onMessage);
    socket.send(JSON.stringify({ id: callId, method, params }));
  });
  const { targetId } = await browserCall('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browserCall('Target.attachToTarget', { targetId, flatten: true });
  const page = new Page(socket, sessionId);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  return { page, close: async () => {
    socket.close(); proc.kill(); await proc.exited; rmSync(profile, { recursive: true, force: true });
  } };
}

export const recordedSnapshot = (): Snapshot => parseSnapshot(structuredClone(recorded));
// The issue #10 stress case: 6 milestones, 10 repositories, 9 stuck items, 3 PRs.
export { stressSnapshot } from '../test/support/stress';

// Sample data: the recorded board with the two open PRs of fixtures/pr-reader.json
// (one of them a draft) and the one open review thread recorded there.
export function sampleSnapshot(readAt = new Date()): Snapshot {
  const threads = prFixture.threadPages.flatMap(page => page.nodes);
  const prs: PullRequest[] = prFixture.prPages.flatMap(page => page.nodes).map((pr, index) => {
    const own = index === 0 ? threads : [];
    return { repository: new URL(pr.url).pathname.split('/').slice(1, 3).join('/'), number: pr.number, title: pr.title,
      url: pr.url, createdAt: pr.createdAt, isDraft: pr.isDraft,
      openThreads: own.filter(t => !t.isResolved).length, resolvedThreads: own.filter(t => t.isResolved).length,
      checkState: pr.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null };
  });
  return parseSnapshot({ ...structuredClone(recorded), readAt: readAt.toISOString(), prs });
}

// A fixture Demerzel panel for the audits and sample prints: one project with
// every harness state, one refusal and one timeout. No Demerzel or herdr runs.
export const sampleDemerzel: DemerzelSource = async () => ({ kind: 'read', readAt: new Date().toISOString(), projects: [
  toProjectStatus('faelplg/radiant', { kind: 'exited', code: 1, stdout: JSON.stringify(demerzelStatus) }),
  toProjectStatus('faelplg/aikm', { kind: 'exited', code: 2, stdout: JSON.stringify(demerzelRefusal) }),
  toProjectStatus('faelplg/demerzel', { kind: 'timeout' }),
] });
