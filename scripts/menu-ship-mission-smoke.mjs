// Ship menu after a mission: start the first campaign, deploy, win, continue to the post-mission armory, then Back (mission list) and Back (C&C).
// Screenshots go to the folder given as the first argument (default: test-results/menu-ship-mission).
// Run from the repo root: node scripts/menu-ship-mission-smoke.mjs [outDir]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import library from '../content/library.json' with { type: 'json' };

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
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?frontend=ship`);
  await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 60000 });
  await tap('Start');
  await page.getByRole('button', { name: 'Campaigns' }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(700); await shot('01-main-menu');
  // Only the one-mission starter campaign opens on a new profile; winning it (dev console) unlocks the rest.
  await page.keyboard.press('Backquote');
  await page.locator('.pdc input').fill('complete epsilon');
  await page.locator('.pdc input').press('Enter');
  await page.locator('.pdc-log').filter({ hasText: /Completed: Epsilon IV/ }).waitFor();
  await page.keyboard.press('Escape');
  await tap('Campaigns'); await page.waitForTimeout(600); await shot('02-campaigns');
  // A campaign with more than one mission, so winning its first mission is not the campaign victory.
  const candidates = page.locator('.ship-campaign').filter({ hasText: process.argv[3] ?? '' }).locator('[data-campaign]:not([disabled])');
  const ids = await candidates.evaluateAll(buttons => buttons.map(button => button.dataset.campaign));
  const id = ids.find(id => library.campaigns.find(item => item.id === id)?.levels.length > 1);
  assert.ok(id, 'A playable campaign has more than one mission.');
  const chosen = candidates.and(page.locator(`[data-campaign="${id}"]`)).first();
  const level = library.levels.find(item => item.id === library.campaigns.find(item => item.id === id).levels[0]);
  await chosen.click();
  await page.locator('[data-mission]').first().waitFor();
  await page.waitForTimeout(600); await shot('03-missions');
  await page.locator('[data-mission]:not([disabled])').first().click();
  await page.waitForTimeout(300); await shot('04-mission-chosen');
  await page.locator('[data-launch="live"]').click();
  await page.waitForFunction(() => window.__mission?.deploying, null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  const remaining = () => page.locator('[data-remaining]').textContent().then(Number);
  const reserve = await remaining();
  assert.ok(reserve > 0, 'The deploy screen shows the soldiers left to place.');
  for (const dz of [0, -4, 4]) for (const dx of [0, -4, 4]) {
    if (await page.evaluate(() => window.__mission.sim.alive[0]) >= 20) break;
    const point = await page.evaluate(({ level, dx, dz }) => {
      const { renderer, sim } = window.__mission, spawn = level.zones?.[0] ?? level.spawn;
      const x = ((spawn.x + dx) / 50 - 1) * level.width / 2, z = ((spawn.z + dz) / 50 - 1) * level.length / 2;
      const screen = renderer.worldScreen(x, sim.terrain.heightAt(x, z), z);
      const bounds = renderer.webgl.domElement.getBoundingClientRect();
      return { x: bounds.left + screen.x, y: bounds.top + screen.y };
    }, { level, dx, dz });
    for (let i = 0; i < 3; i++) await page.touchscreen.tap(point.x, point.y);
  }
  await page.waitForTimeout(400); await shot('05-deploy');
  assert.equal(await remaining(), reserve - await page.evaluate(() => window.__mission.records.size), 'Soldiers remaining counts down as soldiers are placed.');
  await page.locator("[data-deploy]:enabled").tap({ timeout: 30000 });
  await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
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
  const result = await page.evaluate(() => {
    const { sim } = window.__mission;
    for (let i = 0; i < 4000 && sim.result === 'running'; i++) sim.step();
    return sim.result;
  });
  console.log('Mission result:', result);
  await page.waitForTimeout(800); await shot('07-results');
  await page.locator('[data-report-action="continue"]').click({ timeout: 15000 });
  await page.waitForTimeout(1200); await shot('08-post-armory');
  await tap('‹ Back').catch(() => page.getByRole('button', { name: 'Back' }).click());
  await page.waitForTimeout(1200); await shot('09-after-back');
  assert.ok(await page.locator('[data-mission]').count() > 0, 'Back from the post-mission armory reaches the mission list.');
  await tap('‹ Back').catch(() => page.getByRole('button', { name: 'Back' }).click());
  await page.waitForTimeout(800); await shot('10-after-second-back');
  assert.ok(await page.locator('[data-campaign]').count() > 0, 'Back from the mission list reaches the planet list.');
  await tap('‹ Back').catch(() => page.getByRole('button', { name: 'Back' }).click());
  await page.waitForTimeout(800); await shot('11-after-third-back');
  assert.equal(await page.getByRole('button', { name: 'Campaigns' }).isVisible(), true, 'Back from the planet list reaches the C&C menu.');
} finally {
  await browser.close();
  await server.close();
  console.log(errors.length ? `Errors:\n${errors.join('\n')}` : 'No page errors.');
}
