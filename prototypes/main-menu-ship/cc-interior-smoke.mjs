// Check both offline and Vite asset loading, the reversible C&C transition, and the existing Deck.
// Run from the repository root: node prototypes/main-menu-ship/cc-interior-smoke.mjs
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { launchBattleBrowser } from '../../scripts/battle-browser.mjs';

const server = await createServer({ configFile: false, root: process.cwd(),
  optimizeDeps: { entries: ['prototypes/main-menu-ship/main.js'], esbuildOptions: { target: 'esnext' } },
  server: { host: '127.0.0.1', port: 0 } });
await server.listen();
const browser = await launchBattleBrowser();
try {
  const errors = [];
  for (const url of [
    pathToFileURL(resolve('prototypes/main-menu-ship/standalone.html')).href,
    `http://127.0.0.1:${server.httpServer.address().port}/prototypes/main-menu-ship/index.html`,
  ]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
    await page.goto(`${url}?still`);
    await page.waitForFunction(() => document.body.dataset.ready === '1');
    await page.evaluate(() => window.__menu.enterRoom('command-control'));
    await page.waitForFunction(() => window.__menu.room.p === 1);
    assert.equal(await page.evaluate(() => window.__menu.room.model), 'command-control-interior');
    assert.equal(await page.locator('#room-ui').isVisible(), true);
    if (url.startsWith('file:')) await page.screenshot({ path: 'prototypes/main-menu-ship/cc-after.png' });
    await page.locator('#room-back').click();
    await page.waitForFunction(() => window.__menu.room.key === null);
    // Re-entry and Escape must restore the roof and return control to the ship again.
    await page.evaluate(() => window.__menu.enterRoom('command-control'));
    await page.waitForFunction(() => window.__menu.room.p === 1);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__menu.room.key === null);
    await page.evaluate(() => window.__menu.enterDeck('front-left'));
    await page.waitForFunction(() => window.__menu.dive.p === 1);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__menu.dive.key === null);
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log('PASS: offline + Vite room loading, Back, re-entry, Escape, and Deck entry/exit; no browser errors.');
} finally {
  await browser.close();
  await server.close();
}
