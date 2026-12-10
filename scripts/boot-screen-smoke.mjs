// The boot screen on a phone viewport with a throttled network: the title and loading bar on first paint, the bar
// filling, the scanline wipe revealing the ship, then Start and the audio button fading in. Screenshots go to the folder
// given as the first argument (default: test-results/boot-screen). Run from the repo root:
// node scripts/boot-screen-smoke.mjs [outDir]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';

const out = process.argv[2] ?? 'test-results/boot-screen';
mkdirSync(out, { recursive: true });
const server = await createServer({ server: { host: '127.0.0.1', port: 5392, strictPort: false }, logLevel: 'error' });
await server.listen();
const browser = await launchBattleBrowser();
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = name => page.screenshot({ path: `${out}/${name}.png` });
  // Warm the dev server's transforms first, so the throttled load below measures downloads, not Vite compiling.
  const url = `http://127.0.0.1:${server.httpServer.address().port}/?frontend=ship`;
  await page.goto(url);
  await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 90000 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: 8e6 / 8, uploadThroughput: 1e6 });
  // Animations at a fifth of their speed, so the screenshots below catch the 750 ms wipe part-way down.
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.2 });
  await page.goto(url, { waitUntil: 'commit' });
  await page.locator('#boot').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.hasAttribute('data-booting')), 'not booting on first paint');
  const seen = [];
  for (let i = 0; i < 80 && await page.locator('#boot').count(); i++) {
    const progress = await page.evaluate(() => getComputedStyle(document.querySelector('.boot-bar i') ?? document.body).getPropertyValue('--boot-progress'));
    seen.push(Number(progress) || 0);
    if (i % 4 === 0) await shot(`boot-${String(i).padStart(2, '0')}`);
    await page.waitForTimeout(250);
  }
  // Catch the wipe and the fade-in.
  for (let i = 0; i < 6; i++) { await shot(`reveal-${i}`); await page.waitForTimeout(400); }
  await page.locator('#boot').waitFor({ state: 'detached', timeout: 60000 });
  await page.waitForTimeout(600);
  await shot('title');
  assert.ok(!await page.evaluate(() => document.documentElement.hasAttribute('data-booting')), 'still booting after the reveal');
  await page.getByRole('button', { name: 'Start', exact: true }).click({ timeout: 5000 });
  console.log('bar progress samples:', seen.join(' '));
  assert.ok(seen.every((v, i) => i === 0 || v >= seen[i - 1]), 'the bar went backwards');
} finally {
  await browser.close();
  await server.close();
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`ok · screenshots in ${out}`);
