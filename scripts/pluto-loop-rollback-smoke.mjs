// Isolated rollback check. All switches are compiled into a browser fixture and reads/writes hit a mocked Run host.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import library from '../content/library.json' with { type: 'json' };
import { initialCampaign } from '../src/campaign.ts';
import { STARTER_CAMPAIGN_ID } from '../src/campaign-progress.ts';
import { launchBattleBrowser } from './battle-browser.mjs';

process.env.VITE_BUTTON_MENU = '1';
process.env.VITE_PLAN_DEPLOYMENT = '1';
process.env.VITE_PAUSE_INCOME = '1';
const build = resolve('artifacts/rollback-browser-build');
await buildVite({ mode: 'browser-test', build: { outDir: build } });

const epsilon = library.campaigns.find(campaign => campaign.id === STARTER_CAMPAIGN_ID);
const other = library.campaigns.find(campaign => campaign !== epsilon && campaign.levels.length && campaign.published !== false);
assert.ok(epsilon && other);
const now = Date.now();
const save = { ...initialCampaign(library.settings), revision: 4, operation: 'captured-epsilon' };
save.completed = [epsilon.id];
save.progress = { [epsilon.id]: { won: epsilon.levels.map(id => ({ id, defeated: 20, casualties: 0, earned: 20, spent: 0 })) } };
save.army.credits = 147;
save.equipment = ['sniper'];
save.incomeByCampaign = { [epsilon.id]: { throughMs: now - 72 * 3_600_000, creditsPerHour: 10, recruitsPerHour: 1 } };
const original = JSON.stringify(save);
let stored = original;
let timeRequests = 0;
let campaignReads = 0;
const writes = [];
const saveKey = 'pluto-battle-campaign-v1';
const origin = 'http://localhost:5181';
const release = '/releases/rollback-test/v1/';
const browser = await launchBattleBrowser();
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await ctx.route(origin + release + '**', route => {
    const pathname = decodeURIComponent(new URL(route.request().url()).pathname);
    const file = resolve(build, pathname.slice(release.length) || 'index.html');
    return file.startsWith(build + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  await ctx.exposeFunction('rollbackHost', raw => {
    const { type, data } = JSON.parse(raw);
    if (!data?.requestId) return null;
    let value = {};
    if (type === 'INITIALIZE_SDK') value = {
      instanceId: 'rollback-test', profile: { id: 'rollback-player', username: 'Rollback Test' },
      safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
    };
    if (type === 'H5_REQUEST_SERVER_TIME') { timeRequests++; value = { serverTime: now }; }
    if (type === 'H5_APP_STORAGE_GET_ITEM') {
      if (data.key === saveKey) campaignReads++;
      value = data.key === saveKey ? stored : null;
    }
    if (type === 'H5_APP_STORAGE_COMPARE_AND_SWAP' && data.key === saveKey) {
      assert.equal(data.expectedValue, stored);
      writes.push(data.nextValue);
      stored = data.nextValue;
      value = { swapped: true };
    }
    return { type: 'H5_RESPONSE', data: { requestId: data.requestId, success: true, value } };
  });
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { configurable: true, get: () => false });
    window.ReactNativeWebView = { async postMessage(raw) {
      const reply = await window.rollbackHost(raw);
      if (reply) window.dispatchEvent(new MessageEvent('message', { data: reply }));
    } };
  });

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + release + '?_pid=rollback-test&_parent=http%3A%2F%2Frun-host.test');
  const campaign = page.locator('.placeholder-app [data-destination="campaign"]');
  await campaign.tap();
  assert.equal(await page.locator('[data-start]').count(), 0);
  assert.match(await page.locator('.campaign-money').innerText(), /147 cr/);
  const captured = page.locator('[data-campaign="' + epsilon.id + '"]');
  assert.match(await captured.innerText(), /Completed/);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await page.locator('[data-dismiss-income]').count(), 0);

  await page.locator('[data-campaign="' + other.id + '"]').tap();
  assert.equal(await page.locator('[data-mode="simulate"]').count(), 0);
  await page.locator('[data-mode="live"]:enabled').first().tap();
  await page.waitForFunction(() => window.__mission?.deploying);
  assert.equal(await page.evaluate(() => Boolean(window.__mission.hatch)), false, 'Legacy plan deployment is active.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Return to menu', exact: true }).tap();
  await page.locator('.placeholder-app [data-destination="armory"]').tap();
  assert.match(await page.locator('.campaign-money').innerText(), /147 cr/);
  assert.equal(stored, original, 'Travel, resume and cancel leave the full captured save intact.');
  assert.deepEqual(writes, []);
  assert.equal(timeRequests, 0, 'Paused income needs no trusted clock requests.');
  assert.equal(campaignReads, 1);
  assert.deepEqual(errors, []);
  console.log('Rollback browser smoke passed: button menu, legacy deployment and paused income preserve a captured save.');
} finally {
  await browser.close();
}
