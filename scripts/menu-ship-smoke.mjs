// Walks the ship main menu on a phone viewport: title → Start (C&C window dive) → main menu → Campaigns → mission →
// battle → back out, plus Armory, Settings and Income with Back. Screenshots go to the folder given as the
// first argument (default: test-results/menu-ship). Run from the repo root: node scripts/menu-ship-smoke.mjs [outDir]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';

const out = process.argv[2] ?? 'test-results/menu-ship';
mkdirSync(out, { recursive: true });
const server = await createServer({ server: { host: '127.0.0.1', port: 5391, strictPort: false }, logLevel: 'error' });
await server.listen();
const browser = await launchBattleBrowser();
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  const shot = name => page.screenshot({ path: `${out}/${name}.png` });
  const tap = async (name, options = {}) => { await page.getByRole('button', { name, exact: true, ...options }).click(); };
  // The menus are the room's workstations: their buttons are the keyboard route (taps go through to the 3D consoles).
  const station = page.locator('.bridge-stations:not([hidden])');
  const openStation = async (name) => { await station.getByRole('button', { name, exact: true }).press('Enter'); };
  const atTable = () => station.waitFor({ timeout: 15000 });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?frontend=ship`);
  await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);
  await shot('01-title');
  await tap('Start');
  for (const [i, ms] of [400, 500, 400, 300, 500].entries()) { await page.waitForTimeout(ms); await shot(`02-dive-${i}`); }
  await page.waitForFunction(() => window.__menu?.map?.ready, null, { timeout: 30000 }); await atTable();
  await page.waitForTimeout(600);
  await shot('03-main-menu');

  await openStation('Settings'); await page.getByRole('heading', { name: 'Settings' }).waitFor(); await shot('04-settings');
  await tap('Reset profile'); await page.getByRole('dialog', { name: 'Reset profile' }).waitFor(); await shot('04-reset-confirm');
  await tap('Keep profile');
  await tap('Reset profile'); await tap('Erase everything');
  await atTable(); // a reset closes Settings and the camera returns to the table
  assert.equal(await page.locator('.ship-error:not([hidden])').count(), 0, 'reset profile reported an error');
  await openStation('Armory'); await page.getByRole('heading', { name: 'Armory' }).waitFor(); await shot('05-armory');
  await tap('Back'); await atTable();

  assert.equal(await station.getByRole('button', { name: 'Squads', exact: true }).count(), 0);
  await openStation('Income'); await page.getByRole('heading', { name: 'Income' }).waitFor();
  await shot('06-income');
  await page.keyboard.press('Escape');
  await atTable();
  await page.waitForTimeout(800); await shot('07-back-from-income');

  const planet = page.locator('.bridge-label[data-status="available"]').first();
  await planet.focus(); await page.keyboard.press('Enter');
  await page.locator('[data-travel]').waitFor(); await shot('09-campaigns');
  await page.locator('[data-travel]').click();
  const site = page.locator('.bridge-label[data-status="ready"]').first();
  await site.waitFor(); await site.focus(); await page.keyboard.press('Enter');
  await page.locator('[data-launch="live"]').waitFor();
  await page.waitForTimeout(300); await shot('10-mission');
  assert.equal(await page.locator('[data-launch="simulate"]').count(), 0);
  await page.locator('[data-launch="live"]').click();
  await page.waitForTimeout(250); await shot('11-mission-wipe');
  await page.waitForFunction(() => window.__mission?.hatch?.ready, null, { timeout: 60000 });
  await page.waitForTimeout(1500); await shot('12-deployment');
  // Before Launch, leave the cockpit with no retreat or charge.
  await page.keyboard.press('Escape');
  await page.locator('[data-leave]').click({ timeout: 15000 });
  await page.waitForTimeout(250); await shot('13-return-wipe');
  await site.waitFor({ timeout: 15000 });
  await page.waitForTimeout(1200); await shot('14-after-mission');
  assert.equal(await page.locator('[data-launch="live"]').count(), 1, 'Before Launch, return to the same mission preview.');
  // Main menu Back returns to the title through the window.
  for (let i = 0; i < 4 && !(await page.getByRole('button', { name: 'Start', exact: true }).isVisible()); i++) {
    const back = page.getByRole('button', { name: 'Back' });
    if (await back.isVisible()) await back.click(); else await page.keyboard.press('Escape');
    await page.waitForTimeout(3500);
  }
  await shot('15-title-again');
  assert.equal(await page.getByRole('button', { name: 'Start', exact: true }).isVisible(), true);
} finally {
  await browser.close();
  await server.close();
  console.log(errors.length ? `Errors:\n${errors.join('\n')}` : 'No page errors.');
}
