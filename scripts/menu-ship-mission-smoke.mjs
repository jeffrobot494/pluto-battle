// Ship → fixture Epsilon IV → real cockpit launch → seeded victory → globe → system map.
// Screenshots go to the folder given as the first argument (default: test-results/menu-ship-mission).
// Run from the repo root: node scripts/menu-ship-mission-smoke.mjs [outDir]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import { groundPoint } from './cockpit-browser.mjs';

const out = process.argv[2] ?? 'test-results/menu-ship-mission';
mkdirSync(out, { recursive: true });
const server = await createServer({ server: { host: '127.0.0.1', port: 5392, strictPort: false }, logLevel: 'error' });
await server.listen();
const browser = await launchBattleBrowser();
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await page.addInitScript(() => localStorage.setItem('pluto-battle-controls-mobile-v1', 'tap-to-scale'));
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = name => page.screenshot({ path: `${out}/${name}.png` });
  const tap = name => page.getByRole('button', { name, exact: true }).click();
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?frontend=ship&catalog=epsilon-two-site`);
  await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 60000 });
  await tap('Start');
  const planet = page.locator('.bridge-label[data-status="available"]').first();
  await planet.waitFor({ timeout: 30000 });
  await page.waitForTimeout(700); await shot('01-main-menu');
  await planet.focus(); await page.keyboard.press('Enter');
  await page.locator('[data-travel]').waitFor(); await shot('02-campaigns');
  await page.locator('[data-travel]').click();
  const site = page.locator('.bridge-label[data-status="ready"]').first();
  await site.waitFor(); await site.focus(); await page.keyboard.press('Enter');
  await page.locator('[data-launch="live"]').waitFor();
  await shot('03-preview');
  await page.locator('[data-launch="live"]').click();
  await page.waitForFunction(() => window.__mission?.hatch?.ready, null, { timeout: 60000 });
  await page.waitForTimeout(1400); await shot('04-cockpit');
  const point = await groundPoint(page);
  assert.ok(point, 'Open drop zone');
  const reserve = () => page.evaluate(() => window.__mission.attempt.reserve.length);
  const aboard = await reserve();
  await page.touchscreen.tap(point.x, point.y);
  await page.locator('[data-hatch-target]').waitFor(); await shot('05-deploy');
  await page.locator('[data-hatch-buzzer]').tap();
  await page.waitForFunction(() => window.__mission.sim.jumps.landed.size > 0);
  assert.equal(await reserve(), aboard - 1, 'A quick launch spends one reserve');
  await page.evaluate(() => { window.__mission.sim.weaponsEnabled = false; });
  await page.waitForTimeout(500); await shot('06-battle');
  // HUD layout with every ability unlocked: no button may overlap another or the HUD bars.
  const overlaps = await page.evaluate(() => {
    const hidden = [...document.querySelectorAll('.upgrade-button[hidden]')];
    for (const button of hidden) button.hidden = false;
    const boxes = [...document.querySelectorAll('.mission-battle .upgrade-button, .mission-battle > .mission-pause, .mission-counts, .game-audio')]
      .map(e => ({ name: e.dataset.upgrade ?? e.className, r: e.getBoundingClientRect() })).filter(b => b.r.width > 0);
    const hits = [];
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
      if (a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom) hits.push(`${a.name} × ${b.name}`);
      if (a.r.right > innerWidth + .5 || a.r.bottom > innerHeight + .5) hits.push(`${a.name} off screen`);
    }
    return { hits, restore: hidden.length };
  });
  await shot('06b-battle-all-abilities');
  await page.evaluate(() => { for (const b of document.querySelectorAll('.upgrade-button[disabled]')) if (b.querySelector('small')?.textContent === 'Locked') b.hidden = true; });
  assert.deepEqual(overlaps.hits, [], 'HUD buttons do not overlap');
  // Seed an outcome after a real launch. This checks the live save and return routes, not battle balance.
  const result = await page.evaluate(() => {
    const { sim } = window.__mission;
    for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1 && sim.hp[i] > 0) sim.queueDamage(i, 1e9, 0, 0);
    sim.applyPendingDamage();
    for (let i = 0; i < 240 && sim.result === 'running'; i++) sim.step();
    return sim.result;
  });
  assert.equal(result, 'plutonians');
  await page.locator('[data-results-promote]:enabled, .primary[data-result-action="next"]:enabled').first().waitFor();
  await shot('07-results');
  const promote = page.locator('[data-results-promote]:visible').first();
  if (await promote.isVisible()) await promote.click();
  await page.locator('.primary[data-result-action="next"]:enabled').waitFor();
  await page.locator('.secondary[data-result-action="return"]').click();
  await page.locator('.bridge-label[data-status="won"]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('.bridge-label[data-status="ready"]').count(), 1);
  await page.waitForTimeout(1200); await shot('08-globe');
  await tap('Back');
  await page.locator('.bridge-label[data-status="in-progress"]').waitFor();
  await page.waitForTimeout(800); await shot('09-system');
  assert.equal(await page.locator('.bridge-label[data-status="available"]').count(), 0, 'Other planets stay locked after one site');
} finally {
  await browser.close();
  await server.close();
  console.log(errors.length ? `Errors:\n${errors.join('\n')}` : 'No page errors.');
}
