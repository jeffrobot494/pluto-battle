// Walks the ship main menu on a phone viewport: title → Start (C&C window dive) → main menu → Campaigns → mission →
// battle → back out, plus Armory, Settings and Squad Management with Back. Screenshots go to the folder given as the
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
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?frontend=ship`);
  await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);
  await shot('01-title');
  await tap('Start');
  for (const [i, ms] of [400, 500, 400, 300, 500].entries()) { await page.waitForTimeout(ms); await shot(`02-dive-${i}`); }
  await page.getByRole('button', { name: 'Campaigns' }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(600);
  await shot('03-main-menu');

  await tap('Settings'); await page.waitForTimeout(500); await shot('04-settings');
  await tap('Reset profile'); await page.getByRole('dialog', { name: 'Reset profile' }).waitFor(); await shot('04-reset-confirm');
  await tap('Keep profile');
  await tap('Reset profile'); await tap('Erase everything');
  await page.getByRole('button', { name: 'Reset profile' }).and(page.locator(':enabled')).waitFor();
  assert.equal(await page.locator('.ship-error:not([hidden])').count(), 0, 'reset profile reported an error');
  await tap('Back'); await page.getByRole('button', { name: 'Armory' }).waitFor();
  await tap('Armory'); await page.waitForTimeout(500); await shot('05-armory');
  await tap('Back'); await page.getByRole('button', { name: 'Campaigns' }).waitFor();

  await tap('Squad Management');
  await page.waitForTimeout(300); await shot('06-squads-green');
  await page.waitForTimeout(3000); await shot('07-squads');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Campaigns' }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(800); await shot('08-back-from-squads');

  await tap('Campaigns'); await page.waitForTimeout(500); await shot('09-campaigns');
  await page.locator('[data-campaign]:not([disabled])').first().click();
  await page.locator('[data-mission]:not([disabled])').first().waitFor();
  await page.locator('[data-mission]:not([disabled])').first().click();
  await page.waitForTimeout(300); await shot('10-mission');
  await page.locator('[data-launch="simulate"]').click();
  await page.waitForTimeout(250); await shot('11-mission-wipe');
  await page.waitForFunction(() => window.__mission, null, { timeout: 60000 });
  await page.waitForTimeout(1500); await shot('12-deployment');
  // Leave deployment with its Back button and land on mission select.
  await page.locator('[data-deploy-back]').click({ timeout: 15000 });
  await page.waitForTimeout(250); await shot('13-return-wipe');
  await page.getByRole('button', { name: 'Back' }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(1200); await shot('14-after-mission');
  assert.ok(await page.locator('[data-mission]').count() > 0, 'Back from deployment reaches mission select.');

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
