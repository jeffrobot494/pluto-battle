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
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
    await page.goto(`${url}?still`);
    await page.waitForFunction(() => document.body.dataset.ready === '1');
    await page.evaluate(() => window.__menu.enterRoom('command-control'));
    await page.waitForFunction(() => window.__menu.room.p === 1);
    assert.equal(await page.evaluate(() => window.__menu.room.model), 'command-control-interior');
    assert.equal(await page.locator('#room-ui').isVisible(), true);
    if (url.startsWith('file:')) await page.screenshot({ path: 'prototypes/main-menu-ship/cc-first-person.png' });
    const touch = await page.context().newCDPSession(page);
    const swipe = async (dx, dy = 0) => {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 400 }] });
      for (let step = 1; step <= 8; step++) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195 + dx * step / 8, y: 400 + dy * step / 8 }] });
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const start = await page.evaluate(() => ({ room: window.__menu.room, pose: window.__menu.cameraPose }));
    await swipe(156);
    const rotated = await page.evaluate(() => ({ room: window.__menu.room, pose: window.__menu.cameraPose }));
    assert.ok(Math.abs(rotated.room.azimuth - start.room.azimuth + Math.PI * 0.4) < 0.03, 'touch drag orbits by screen width');
    assert.notDeepEqual(rotated.pose.quaternion, start.pose.quaternion, 'camera turns toward map from new position');
    if (url.startsWith('file:')) await page.screenshot({ path: 'prototypes/main-menu-ship/cc-map-orbit.png' });
    // Continue around a complete lap: gestures never change the eye-height or radius.
    for (let i = 0; i < 4; i++) await swipe(156);
    await swipe(0, 300);
    await swipe(0, 300);
    assert.equal(await page.evaluate(() => window.__menu.room.lookHeight), 2.9, 'vertical look is clamped');
    const stopped = await page.evaluate(() => window.__menu.room.azimuth);
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => window.__menu.room.azimuth), stopped, 'no unwanted automatic spin');
    // Wheel zoom moves the camera, and cannot pass the map or the room's outer bound.
    await page.mouse.move(195, 400);
    await page.mouse.wheel(0, -3000);
    await page.waitForFunction(() => window.__menu.room.radius < 4.12);
    assert.equal(await page.evaluate(() => window.__menu.room.radiusTarget), 4.1);
    await page.mouse.wheel(0, 3000);
    await page.waitForFunction(() => window.__menu.room.radius > 4.5);
    assert.equal(await page.evaluate(() => window.__menu.room.radiusTarget), 5.6);
    for (let i = 0; i < 5; i++) {
      await swipe(156);
      const radius = await page.evaluate(() => window.__menu.room.radius);
      assert.ok(radius >= 4.1 && radius <= 5.6, 'zoomed orbit stays within safe radial bounds');
    }
    const pinch = async (from, to) => {
      const points = spread => [{ id: 1, x: 195 - spread / 2, y: 400 }, { id: 2, x: 195 + spread / 2, y: 400 }];
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(from) });
      for (let i = 1; i <= 8; i++) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(from + (to - from) * i / 8) });
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await pinch(80, 300);
    assert.equal(await page.evaluate(() => window.__menu.room.radiusTarget), 4.1, 'fingers apart zoom in to safe minimum');
    await pinch(300, 60);
    assert.equal(await page.evaluate(() => window.__menu.room.radiusTarget), 5.6, 'fingers together zoom out to safe maximum');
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
  console.log('PASS: offline + Vite loading, mobile map orbit, wheel/pinch zoom limits, look clamp, Back, re-entry, Escape, Deck; no browser errors.');
} finally {
  await browser.close();
  await server.close();
}
