import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import library from '../tests/fixtures/campaign-library.json' with { type: 'json' };

// Placement gestures have their own suite; keep this suite focused on application flow.
const fixture = structuredClone(library);
for (const level of fixture.levels) { level.spawnMode = 'fixed'; level.zones = []; }
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/frontend-library.json', JSON.stringify(fixture));
const build = resolve('artifacts/frontend-browser-build');
process.env.VITE_PLAN_DEPLOYMENT = '1';
await buildVite({ mode: 'browser-test',
  resolve: { alias: { '../content/library.json': resolve('artifacts/frontend-library.json') } },
  build: { outDir: build },
});
const browser = await launchBattleBrowser();
const origin = 'http://localhost:5181', prefix = '/releases/frontend/v1/';
const [campaign] = fixture.campaigns;
const levels = campaign.levels.map(id => fixture.levels.find(level => level.id === id));

async function context(viewport, touch = false) {
  const context = await browser.newContext({ viewport, isMobile: touch, hasTouch: touch, reducedMotion: 'reduce' });
  context.setDefaultTimeout(15000);
  await context.addInitScript(() => localStorage.setItem('pluto-battle-controls-mobile-v1', 'tap-to-scale'));
  await context.route(`${origin}/**`, route => {
    const path = new URL(route.request().url()).pathname;
    const file = resolve(build, path.slice(prefix.length) || 'index.html');
    return path.startsWith(prefix) && file.startsWith(build + sep) && existsSync(file)
      ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  return context;
}
try {
  for (const viewport of [{ width: 320, height: 568 }, { width: 915, height: 412 }, { width: 1280, height: 800 }]) {
    const ctx = await context(viewport);
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button', { name, exact: true });
    await page.goto(origin + prefix + '?frontend=buttons');
    await page.getByRole('heading', { name: 'Plutonian Tactics', exact: true }).waitFor();
    const boxes = await page.locator('.placeholder-nav button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
    for (const box of boxes) assert.ok(box.width >= 48 && box.height >= 48 && box.left >= 0 && box.right <= viewport.width && box.top >= 0 && box.bottom <= viewport.height);
    // The first destination also works with keyboard focus and activation.
    await page.locator('.placeholder-app[aria-busy="false"]').waitFor();
    await button('Campaign').focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Choose a planet', exact: true }).waitFor();
    await button(`${campaign.name}, Available`).click();
    // Missions can be played in any order, so a later level is open from the start.
    assert.ok(await button(`${levels[1].name}, Ready`).isEnabled());
    // The Armory has no campaign gate: a new player's 100 cr already buys Smokescreen.
    await button('Armory').click();
    assert.ok(await page.getByRole('button', { name: /Unlock Smokescreen/ }).isEnabled());
    await button('Main menu').click();
    // Campaign opens the planet list; there is no campaign run to resume or abandon.
    await button('Campaign').click();
    await button(`${campaign.name}, Available`).click();
    await button(`${levels[0].name}, Ready`).waitFor();
    assert.equal(await page.locator('canvas').count(), 0, 'Menus need no WebGL canvas.');
    await page.screenshot({ path: `artifacts/frontend-${viewport.width}x${viewport.height}.png` });
    await button('Main menu').click();
    await button('Campaign').click();
    await button(`${campaign.name}, Available`).waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  const ctx = await context({ width: 412, height: 915 }, true);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const heading = name => page.getByRole('heading', { name, exact: true });
  // Every mission starts with an empty field: tap the spawn point to place soldiers until Deploy is enabled.
  const place = async level => {
    await page.waitForFunction(() => window.__mission?.deploying);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    for (const dz of [0, -4, 4]) for (const dx of [0, -4, 4]) {
      if (await page.evaluate(() => window.__mission.sim.alive[0]) >= 40) break;
      const point = await page.evaluate(({ x, z }) => {
        const { sim, renderer } = window.__mission;
        const wx = sim.grid.halfWidth * (x / 50 - 1), wz = sim.grid.halfDepth * (z / 50 - 1);
        const screen = renderer.worldScreen(wx, sim.terrain.heightAt(wx, wz), wz);
        const rect = renderer.webgl.domElement.getBoundingClientRect();
        return { x: rect.left + screen.x, y: rect.top + screen.y };
      }, { x: level.spawn.x + dx, z: level.spawn.z + dz });
      for (let i = 0; i < 3; i++) await page.touchscreen.tap(point.x, point.y);
    }
    await page.locator('[data-deploy]:enabled').waitFor();
  };
  const win = async level => {
    await place(level);
    await page.locator('[data-deploy]:enabled').tap();
    await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
    assert.equal(await page.evaluate(() => {
      const { sim } = window.__mission;
      for (let i = 0; i < 2400 && sim.result === 'running'; i++) sim.step();
      return sim.result;
    }), 'plutonians');
    await page.locator('[data-expand]').filter({ hasText: 'Victory' }).waitFor();
    await page.locator('[data-results-promote]:enabled, [data-result-action="return"]:enabled').first().waitFor();
    const awards = page.locator('[data-results-promote]');
    if (await awards.count()) { await awards.tap(); await awards.waitFor({ state: 'detached' }); }
    await page.locator('[data-result-action="return"]:enabled').waitFor();
  };
  await page.goto(origin + prefix + '?frontend=buttons');
  await button('Armory').tap();
  await button('Simulator').tap();
  await button('Start simulation').waitFor();
  await button('Back to menu').tap();
  await heading('Armory').waitFor();
  await button('Campaign').tap();
  await button(`${campaign.name}, Available`).tap();
  await button(`${levels[0].name}, Ready`).tap();
  await place(levels[0]);
  // The deploy screen's Back returns straight to mission select.
  await page.locator('[data-deploy-back]').tap();
  await button(`${levels[0].name}, Ready`).waitFor();
  assert.equal(await page.locator('[data-mode="simulate"]').count(), 0);
  assert.match(await button(`${levels[0].name}, Ready`).textContent(), /Deploy.*losses are permanent/i);
  await button(`${levels[0].name}, Ready`).tap();
  await win(levels[0]);
  assert.ok(await page.locator('[data-result-action="next"].primary').isVisible());
  await page.locator('[data-result-action="return"].secondary').tap();
  assert.ok(await button(`${levels[0].name}, Completed`).isDisabled());
  await button('Armory').tap();
  await heading('Armory').waitFor();
  await page.getByRole('button', { name: /Unlock Smokescreen/ }).tap();
  await page.getByText('Unlocked', { exact: true }).waitFor();
  await button('Campaign').tap();
  await button(`${campaign.name}, In progress`).tap();
  await button(`${levels[1].name}, Ready`).tap();
  await win(levels[1]);
  assert.equal(await page.locator('[data-result-action="next"]').count(), 0);
  await page.locator('[data-result-action="return"].primary').tap();
  await page.locator('.capture-receipt').waitFor();
  await button('View the map').tap();
  await button('Campaign').tap();
  // A completed planet still opens, but every one of its missions is won and cannot be replayed.
  await button(`${campaign.name}, Completed`).tap();
  for (const level of levels) assert.ok(await button(`${level.name}, Completed`).isDisabled());
  await button('Simulator').tap();
  await button('Start simulation').waitFor();
  assert.ok(await page.locator('[data-upgrade="smoke"]').isEnabled());
  await button('Back to menu').tap();
  await heading(campaign.planet ?? campaign.name).waitFor();
  await page.reload();
  await button('Armory').tap();
  assert.equal(await page.locator('.campaign-money').textContent(), '100 cr', 'Reload preserves the existing session-only campaign policy.');
  assert.deepEqual(errors, []);
  await ctx.close();
  console.log('Button frontend passed: keyboard, responsive menus, simulator return, live-only missions, purchases and capture.');
} finally { await browser.close(); }
