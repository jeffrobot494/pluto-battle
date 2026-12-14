import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';

// Isolated saves and a standalone clock. The three real menus and the 3D hit target all use production code.
const out = resolve('artifacts/income-smoke');
const build = resolve(out, 'build');
await mkdir(out, { recursive: true });
const seed = `
const fixture = new URLSearchParams(location.search).get('income-fixture');
if (fixture) {
  const [a, b] = content.library.campaigns.filter(campaign => campaign.published);
  const now = Date.now();
  await store.commit(save => ({ ...save, completed: [a.id, b.id], incomeByCampaign: {
    [a.id]: { throughMs: fixture === 'pending' ? null : now - 52 * 60_000, creditsPerHour: 10, recruitsPerHour: 1 },
    [b.id]: { throughMs: fixture === 'pending' ? null : now - 21 * 60_000, creditsPerHour: 20, recruitsPerHour: 2 },
  } }));
}`;
await buildVite({ mode: 'browser-test', logLevel: 'warn', plugins: [{
  name: 'income-smoke-fixture', enforce: 'pre', transform(code, id) {
    if (id.replaceAll('\\', '/').endsWith('/src/frontend.ts')) return code
      .replace('const menu = document.createElement', `${seed}\nconst menu = document.createElement`)
      .replace('const clock = ', 'const clock = fixture === "pending" ? undefined : ');
  },
}], build: { outDir: build } });

const browser = await launchBattleBrowser();
const origin = 'http://income-smoke.test';
async function openPage(query, viewport, ship = true) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', hasTouch: ship, isMobile: ship });
  await context.route(`${origin}/**`, route => {
    const pathname = new URL(route.request().url()).pathname;
    const file = resolve(build, `.${pathname === '/' ? '/index.html' : pathname}`);
    return file.startsWith(build + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/?frontend=${ship ? 'ship' : 'buttons'}${query}`);
  if (ship) {
    await page.getByRole('button', { name: 'Start', exact: true }).tap({ timeout: 60_000 });
    await page.locator('.bridge-stations:not([hidden]) [data-station="income"]:not([data-off])').waitFor();
  }
  return { context, page, errors };
}

try {
  const phone = await openPage('&income-fixture=staggered', { width: 390, height: 844 });
  const { page } = phone;
  const workstation = id => page.locator(`.bridge-stations:not([hidden]) [data-station="${id}"]:not([data-off])`);
  const heading = name => page.getByRole('heading', { name, exact: true });
  const back = () => page.getByRole('button', { name: 'Back', exact: true });
  const timer = page.getByRole('timer');
  assert.equal(await page.locator('[data-station="squads"]').count(), 0);
  assert.equal(await workstation('income').getAttribute('aria-label'), 'Income');
  await workstation('income').press('Enter');
  await heading('Income').waitFor();
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-back'));
  assert.equal(await page.locator('[data-buy-credits]:disabled').count(), 2);
  assert.match(await page.locator('.income-rates').innerText(), /Credits\s+30\s+Plutonians\s+3/);
  assert.equal(await page.locator('.income-sources li').count(), 2);
  assert.equal(await page.locator('.income-payout-amount').innerText(), '+10 cr · +1 Plutonian');
  await page.waitForFunction(() => /^\d/.test(document.querySelector('[role=timer]')?.textContent));
  const before = await timer.innerText();
  await page.waitForFunction(previous => document.querySelector('[role=timer]')?.textContent !== previous, before);
  await page.screenshot({ path: resolve(out, 'income-390.png'), animations: 'disabled' });

  // Move the trusted fixture estimate near the boundary, then allow the displayed clock to reach it normally.
  await page.evaluate(() => {
    const next = Number(document.querySelector('[data-income-countdown]').dataset.incomeCountdown);
    window.__incomeOffsetMs = next - Date.now() - 3500;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => document.querySelector('.income-payout-amount')?.textContent === '+20 cr · +2 Plutonians', null, { timeout: 12_000 });
  assert.match(await page.locator('.income-notice').innerText(), /\+10 cr.*\+1 recruit/i);
  await back().tap();
  await workstation('income').waitFor();

  // Aim the existing review camera around the table until the real console has a projected hit point.
  let target;
  for (const azimuth of [2.4, 2, 1.6, 3.8, 4.2, 4.6, 5, 0.6]) {
    await page.evaluate(azimuth => new Promise(resolve => {
      window.__menu.setRoomView({ azimuth });
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }), azimuth);
    const box = await workstation('income').boundingBox();
    if (box && box.x >= 0 && box.x + box.width <= 390 && box.y > 80) { target = box; break; }
  }
  assert.ok(target, 'the Income console can be brought on screen');
  await page.touchscreen.tap(target.x + target.width / 2, target.y + target.height / 2);
  await heading('Income').waitFor();
  await page.keyboard.press('Escape');
  await workstation('hangar').press('Enter');
  await page.getByRole('region', { name: 'Hangar', exact: true }).waitFor();
  await back().tap();
  await workstation('income').waitFor();
  assert.deepEqual(phone.errors, []);
  await phone.context.close();

  const pending = await openPage('&income-fixture=pending', { width: 320, height: 568 });
  await pending.page.locator('[data-station="income"]').press('Enter');
  await pending.page.getByRole('heading', { name: 'Income', exact: true }).waitFor();
  assert.equal(await pending.page.getByText('Waiting for trusted time', { exact: true }).count(), 1);
  assert.equal(await pending.page.evaluate(() => document.documentElement.scrollWidth), 320);
  const packs = await pending.page.locator('[data-buy-credits]').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top));
  assert.equal(packs[0], packs[1], 'Both packs fit on one row on a narrow phone.');
  await pending.page.screenshot({ path: resolve(out, 'income-pending-320.png'), animations: 'disabled' });
  assert.deepEqual(pending.errors, []);
  await pending.context.close();

  const fresh = await openPage('', { width: 390, height: 844 }, false);
  const plain = name => fresh.page.getByRole('button', { name, exact: true });
  assert.equal(await plain('Squads').count(), 0);
  await plain('Campaign').click();
  await plain('Income').click();
  await fresh.page.getByText('Capture a planet to start earning income.').waitFor();
  await plain('Back').click();
  await fresh.page.getByRole('heading', { name: 'Choose a planet', exact: true }).waitFor();
  assert.deepEqual(fresh.errors, []);
  await fresh.context.close();
  console.log('Income smoke passed: 3D touch and keyboard, staggered settlement, pending time, fresh profile, checkout availability, and Back.');
} finally {
  await browser.close();
}
