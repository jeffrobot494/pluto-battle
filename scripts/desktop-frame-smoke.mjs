// Walks every screen of the ship frontend at a given viewport and screenshots each: title, C&C menu, Settings, Armory,
// Squad Management, Campaigns, mission select, deployment, battle and results. Used to check the desktop UI frame
// (menus in a centred phone column, missions across the whole window) and that phones are unchanged.
// Run from the repo root: node scripts/desktop-frame-smoke.mjs [outDir] [width] [height] [mobile]
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import library from '../content/library.json' with { type: 'json' };

const out = process.argv[2] ?? 'test-results/desktop-frame';
const width = Number(process.argv[3] ?? 1440), height = Number(process.argv[4] ?? 900), mobile = process.argv[5] === 'mobile';
mkdirSync(out, { recursive: true });
const server = await createServer({ server: { host: '127.0.0.1', port: 5393, strictPort: false }, logLevel: 'error' });
await server.listen();
const browser = await launchBattleBrowser();
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width, height }, ...(mobile ? { hasTouch: true, isMobile: true } : {}) });
  await page.addInitScript(() => {
    localStorage.setItem('pluto-battle-controls-mobile-v1', 'tap-to-scale');
    localStorage.setItem('pluto-battle-controls-desktop-v1', 'tap-to-scale');
  });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = name => page.screenshot({ path: `${out}/${name}.png` });
  const tap = name => page.getByRole('button', { name, exact: true }).click();
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?frontend=ship`);
  await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(800); await shot('01-title');
  await tap('Start');
  await page.getByRole('button', { name: 'Campaigns' }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(700); await shot('02-main-menu');
  await tap('Settings'); await page.waitForTimeout(600); await shot('03-settings');
  await page.getByRole('button', { name: 'Back' }).click(); await page.getByRole('button', { name: 'Armory' }).waitFor();
  await tap('Armory'); await page.waitForTimeout(600); await shot('04-armory');
  await page.getByRole('button', { name: 'Back' }).click(); await page.getByRole('button', { name: 'Campaigns' }).waitFor();
  await tap('Squad Management'); await page.waitForTimeout(3500); await shot('05-squads');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Campaigns' }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  await tap('Campaigns'); await page.waitForTimeout(600); await shot('06-campaigns');
  const chosen = page.locator('[data-planet]').first();
  const id = await chosen.getAttribute('data-planet');
  const level = library.levels.find(item => item.id === library.campaigns.find(item => item.id === id).levels[0]);
  await chosen.click(); await page.waitForTimeout(300); await shot('07-planet');
  await page.locator('[data-campaign]:not([disabled])').click();
  await page.locator('[data-mission]:not([disabled])').first().click();
  await page.waitForTimeout(400); await shot('08-mission');
  await tap('Start mission');
  await page.waitForFunction(() => window.__mission?.deploying, null, { timeout: 60000 });
  await page.waitForTimeout(2500); await shot('09-deploy');
  for (const dz of [0, -4, 4]) for (const dx of [0, -4, 4]) {
    if (await page.evaluate(() => window.__mission.sim.alive[0]) >= 20) break;
    const point = await page.evaluate(({ level, dx, dz }) => {
      const { renderer, sim } = window.__mission, spawn = level.zones?.[0] ?? level.spawn;
      const x = ((spawn.x + dx) / 50 - 1) * level.width / 2, z = ((spawn.z + dz) / 50 - 1) * level.length / 2;
      const screen = renderer.worldScreen(x, sim.terrain.heightAt(x, z), z);
      const bounds = renderer.webgl.domElement.getBoundingClientRect();
      return { x: bounds.left + screen.x, y: bounds.top + screen.y };
    }, { level, dx, dz });
    for (let i = 0; i < 3; i++) { if (mobile) await page.touchscreen.tap(point.x, point.y); else await page.mouse.click(point.x, point.y); }
  }
  await page.waitForTimeout(400); await shot('10-deploy-placed');
  await page.locator('[data-deploy]:enabled').click({ timeout: 30000 });
  await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
  await page.waitForTimeout(800); await shot('11-battle');
  await page.evaluate(() => {
    const { sim } = window.__mission;
    for (let i = 0; i < 4000 && sim.result === 'running'; i++) sim.step();
  });
  await page.waitForTimeout(1000); await shot('12-results');
} finally {
  await browser.close();
  await server.close();
  console.log(errors.length ? `Errors:\n${errors.join('\n')}` : 'No page errors.');
}
