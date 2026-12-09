// Ship menu Simulate vs Live: the two mission-select hints, a simulated win that keeps nothing and returns to the same mission,
// then a live battle left by retreating, which loses every soldier on the field and goes to the Armory.
// Screenshots go to the folder given as the first argument (default: test-results/simulate-live).
// Run from the repo root: node scripts/simulate-live-smoke.mjs [outDir]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import library from '../content/library.json' with { type: 'json' };

const out = process.argv[2] ?? 'test-results/simulate-live';
mkdirSync(out, { recursive: true });
const server = await createServer({ server: { host: '127.0.0.1', port: 5393, strictPort: false }, logLevel: 'error' });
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
  const hint = () => page.locator('.hint-overlay:not([hidden]) .hint-bubble').textContent();
  const soldiers = () => page.evaluate(() => window.__mission?.records.size);
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?frontend=ship`);
  await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  await tap('Start');
  await page.getByRole('button', { name: 'Attack' }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(700);
  await tap('Attack'); await page.waitForTimeout(600);
  const chosen = page.locator('[data-campaign]:not([disabled])').first();
  const id = await chosen.getAttribute('data-campaign');
  const level = library.levels.find(item => item.id === library.campaigns.find(item => item.id === id).levels[0]);
  await chosen.click();
  // The planet opens with its first playable mission already chosen, so Simulate and Live show without a tap.
  await page.locator('[data-mission][aria-pressed="true"]').waitFor();
  // Hint 1 points at Simulate; tapping through shows hint 2 at Live.
  await page.waitForFunction(() => document.querySelector('.hint-overlay:not([hidden]) .hint-bubble')?.textContent?.includes('Simulate'), null, { timeout: 10000 });
  assert.equal(await hint(), 'Simulate this battle with no consequences');
  await shot('01-hint-simulate');
  await page.mouse.click(195, 60); // an empty spot on the title bar
  await page.waitForTimeout(400);
  assert.equal(await hint(), 'Fight this battle live, with consequences');
  await shot('02-hint-live');
  await page.mouse.click(195, 60);
  await page.waitForTimeout(300);

  const deploy = async () => {
    await page.waitForFunction(() => window.__mission?.deploying, null, { timeout: 60000 });
    await page.waitForTimeout(2000);
    for (const dz of [0, -4, 4]) for (const dx of [0, -4, 4]) {
      if (await page.evaluate(() => window.__mission.records.size) >= 20) break;
      const point = await page.evaluate(({ level, dx, dz }) => {
        const { renderer, sim } = window.__mission, spawn = level.zones?.[0] ?? level.spawn;
        const x = ((spawn.x + dx) / 50 - 1) * level.width / 2, z = ((spawn.z + dz) / 50 - 1) * level.length / 2;
        const screen = renderer.worldScreen(x, sim.terrain.heightAt(x, z), z);
        const bounds = renderer.webgl.domElement.getBoundingClientRect();
        return { x: bounds.left + screen.x, y: bounds.top + screen.y };
      }, { level, dx, dz });
      for (let i = 0; i < 3; i++) await page.touchscreen.tap(point.x, point.y);
    }
    await page.waitForTimeout(400);
  };

  // Simulate: win, Retry is offered, Back to missions keeps the same mission chosen.
  await page.locator('[data-launch="simulate"]').click();
  await deploy();
  assert.equal(await page.locator('[data-mission-mode]').textContent(), 'Simulated');
  await shot('03-deploy-simulated');
  await page.locator('[data-deploy]:enabled').tap({ timeout: 30000 });
  await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
  await page.evaluate(() => { const { sim } = window.__mission; for (let i = 0; i < 4000 && sim.result === 'running'; i++) sim.step(); });
  await page.locator('[data-report-action="missions"]').waitFor({ timeout: 15000 });
  assert.equal(await page.locator('[data-report-action="retry"]').count(), 1);
  assert.equal(await page.locator('[data-report-action="continue"]').count(), 0);
  await shot('04-simulated-results');
  await page.locator('[data-report-action="missions"]').click();
  await page.locator('[data-launch="live"]').waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  assert.equal(await page.locator('[data-mission][aria-pressed="true"]').getAttribute('data-mission'), level.id, 'the simulated mission is still chosen');
  assert.equal(await page.locator('[data-mission]:not([disabled])').count() > 0, true);
  await shot('05-back-to-missions');

  // Live: deploy, start, open the battle menu, retreat.
  await page.locator('[data-launch="live"]').click();
  await deploy();
  assert.equal(await page.locator('[data-mission-mode]').textContent(), 'Live');
  const deployed = await soldiers();
  await page.locator('[data-deploy]:enabled').tap({ timeout: 30000 });
  await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
  await page.waitForTimeout(800);
  await page.keyboard.press('Escape');
  await page.locator('.mission-retreat-warning').waitFor();
  const warning = await page.locator('.mission-retreat-warning').textContent();
  assert.match(warning, /Retreating loses all \d+ soldiers? on the field/);
  await shot('06-retreat-menu');
  await page.getByRole('dialog').getByRole('button', { name: 'Retreat', exact: true }).click();
  await page.getByRole('heading', { name: 'Armory' }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  await shot('07-armory-after-retreat');
  const count = Number(await page.locator('[data-soldier-count]').textContent());
  console.log(`Deployed ${deployed}; the Armory now lists ${count} soldiers.`);
  assert.ok(count <= 100 - deployed, 'every soldier on the field was lost');
} finally {
  await browser.close();
  await server.close();
  console.log(errors.length ? `Errors:\n${errors.join('\n')}` : 'No page errors.');
}
