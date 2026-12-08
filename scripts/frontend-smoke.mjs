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
    const page = await ctx.newPage(), errors = [], requests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => requests.push(request.url()));
    const button = name => page.getByRole('button', { name, exact: true });
    await page.goto(origin + prefix);
    await page.getByRole('heading', { name: 'Plutonian Tactics', exact: true }).waitFor();
    const boxes = await page.locator('.placeholder-nav button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
    for (const box of boxes) assert.ok(box.width >= 48 && box.height >= 48 && box.left >= 0 && box.right <= viewport.width && box.top >= 0 && box.bottom <= viewport.height);
    // The first destination also works with keyboard focus and activation.
    await page.keyboard.press('Tab'); await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Choose a planet', exact: true }).waitFor();
    await button(`${campaign.name}, Available`).click();
    // Missions can be played in any order, so a later level is open from the start.
    assert.ok(await button(`${levels[1].name}, Ready`).isEnabled());
    await button('Armory').click();
    assert.ok(await page.getByRole('button', { name: /Unlock Smokescreen/ }).isDisabled());
    await button('Main menu').click();
    await button('Campaign').click();
    await button(`${levels[0].name}, Ready`).waitFor();
    assert.equal(await page.locator('canvas').count(), 0, 'Menus need no WebGL canvas.');
    assert.ok(!requests.some(url => /start-scene|lower-bridge|start-(sky|planet|map|poster)/.test(url)), 'Menus do not load 3D title assets.');
    await page.screenshot({ path: `artifacts/frontend-${viewport.width}x${viewport.height}.png` });
    await button('Abandon campaign').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Keep campaign', exact: true }).click();
    await button(`${levels[0].name}, Ready`).waitFor();
    await button('Abandon campaign').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Abandon campaign', exact: true }).click();
    await button(`${campaign.name}, Available`).waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  const ctx = await context({ width: 412, height: 915 }, true);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const heading = name => page.getByRole('heading', { name, exact: true });
  const win = async () => {
    await page.locator('[data-deploy]:enabled').tap();
    await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
    assert.equal(await page.evaluate(() => {
      const { sim } = window.__mission;
      for (let i = 0; i < 2400 && sim.result === 'running'; i++) sim.step();
      return sim.result;
    }), 'plutonians');
    await heading('Victory').waitFor();
  };
  await page.goto(origin + prefix);
  await button('Armory').tap();
  await button('Simulator').tap();
  await button('Start simulation').waitFor();
  await button('Back to menu').tap();
  await heading('Activated abilities').waitFor();
  await button('Campaign').tap();
  await button(`${campaign.name}, Available`).tap();
  await button(`${levels[0].name}, Ready`).tap();
  await page.locator('[data-deploy]:enabled').waitFor();
  await page.locator('[data-back]').tap();
  await page.getByRole('dialog').getByRole('button', { name: 'Return to menu', exact: true }).tap();
  await button(`${levels[0].name}, Ready, Simulate`).tap();
  await win();
  await button('Retry').tap();
  await win();
  await button('Back to missions').tap();
  await button(`${levels[0].name}, Ready`).tap();
  await win();
  await button('Continue').tap();
  await heading('Activated abilities').waitFor();
  await page.getByRole('button', { name: /Unlock Smokescreen/ }).tap();
  await page.getByText('Unlocked', { exact: true }).waitFor();
  await button('Campaign').tap();
  await button(`${levels[1].name}, Ready`).tap();
  await win();
  await button('Accept victory').tap();
  await heading('Campaign victory').waitFor();
  await button('Return to menu').tap();
  assert.ok(await button(`${campaign.name}, Completed`).isDisabled());
  await button('Simulator').tap();
  await button('Start simulation').waitFor();
  assert.ok(await page.locator('[data-upgrade="smoke"]').isEnabled());
  await button('Back to menu').tap();
  await heading('Choose a planet').waitFor();
  await page.reload();
  await button('Armory').tap();
  assert.equal(await page.locator('.campaign-money').textContent(), '100 cr', 'Reload preserves the existing session-only campaign policy.');
  assert.deepEqual(errors, []);
  await ctx.close();
  console.log('Button frontend passed: keyboard, responsive menus, no 3D menu assets, simulator return, mission retry, acceptance, purchases and campaign victory.');
} finally { await browser.close(); }
