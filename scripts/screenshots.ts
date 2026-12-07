// Screenshots of the overview for the visual review (AC9).
// Usage: bun run scripts/screenshots.ts <outDir>
// The live prints read GitHub through gh (read-only); the sample prints use
// fixture data and carry the visible "Sample data" marker.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startServer } from '../src/server';
import type { Snapshot } from '../src/snapshot';
import { launch, chromePath, sampleSnapshot, sampleDemerzel, type Page } from './browser';

const outDir = process.argv[2] ?? '';
if (!outDir) { console.error('Usage: bun run scripts/screenshots.ts <outDir>'); process.exit(2); }
chromePath();
mkdirSync(outDir, { recursive: true });

async function shoot(page: Page, file: string, width: number, height: number, fullPage: boolean) {
  await page.viewport(width, height);
  if (fullPage) {
    const metrics = await page.send('Page.getLayoutMetrics');
    await page.viewport(width, Math.ceil(metrics.cssContentSize.height));
  }
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  const path = resolve(join(outDir, file));
  writeFileSync(path, Buffer.from(data, 'base64'));
  console.log(path);
}

async function run(prefix: string, load: (() => Promise<Snapshot>) | undefined, sample: boolean) {
  // Sample prints use the fixture Demerzel panel; live prints read the live one.
  const server = startServer({ port: 0, load, sample, ...(sample ? { demerzel: sampleDemerzel } : {}) });
  const browser = await launch();
  const { page } = browser;
  const url = `http://127.0.0.1:${server.port}/`;
  try {
    // The first request waits for the snapshot read, so the page is complete on load.
    const response = await fetch(url);
    if (response.status !== 200) throw new Error(`${prefix || 'live'} overview returned ${response.status}`);
    await page.viewport(375, 812); await page.goto(url);
    await shoot(page, `${prefix}overview-375.png`, 375, 812, false);
    await page.viewport(1280, 800); await page.goto(url);
    await shoot(page, `${prefix}overview-1280.png`, 1280, 800, true);
    if (sample) {
      for (const [type, label] of [['achromatopsia', 'grayscale'], ['protanopia', 'protanopia'], ['deuteranopia', 'deuteranopia']]) {
        await page.send('Emulation.setEmulatedVisionDeficiency', { type });
        await page.viewport(1280, 800); await page.goto(url);
        await shoot(page, `${prefix}overview-1280-${label}.png`, 1280, 800, true);
      }
      await page.send('Emulation.setEmulatedVisionDeficiency', { type: 'none' });
    }
  } finally {
    await browser.close(); server.stop(true);
  }
}

let failed = false;
try { await run('', undefined, false); }
catch (error) { failed = true; console.error(`Live prints skipped: ${(error as Error).message}`); }
await run('sample-', async () => sampleSnapshot(), true);
process.exit(failed ? 1 : 0);
