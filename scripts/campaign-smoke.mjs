import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { existsSync } from 'node:fs';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import { playLoop } from './pluto-loop-smoke.mjs';
import fixture from '../tests/fixtures/campaign-library.json' with { type: 'json' };

const build = resolve('artifacts/campaign-browser-build');
if (!process.env.BATTLE_URL) {
  await buildVite({
    mode: 'browser-test',
    build: { outDir: build },
  });
}
const browser = await launchBattleBrowser();
const primary = { id: '3771915158-661579380-3118479143-1294242304', levels: fixture.campaigns[0].levels };
const prefix = '/releases/v1/';
const origin = 'http://localhost:5181';
const saveKey = 'pluto-battle-campaign-v1';
const staleSave = JSON.stringify({
  version: 1, revision: 1, operation: 'old-run', nextSoldier: 1, nextTruck: 1,
  army: { soldiers: [], crews: [], trucks: [], credits: 0 }, equipment: [], abilities: [], completed: [], abandoned: [],
  run: { id: 'old-run', campaignId: primary.id, revision: 'stale', levelIds: primary.levels, index: 0, plan: { zone: 0, zones: [] }, accepted: [], armorySpent: 0 },
});

async function context(options, fixturePrefix = prefix) {
  const ctx = await browser.newContext(options);
  if (process.env.BATTLE_URL) return ctx;
  await ctx.route(`${origin}${fixturePrefix}**`, route => {
    const request = new URL(route.request().url());
    const file = resolve(build, request.pathname.slice(fixturePrefix.length) || 'index.html');
    return file.startsWith(build + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
  });
  return ctx;
}

// The ship menu (src/menu-ship-frontend.ts) is what players see; automated browsers opt in with ?frontend=ship.
const shipUrl = value => { const url = new URL(value); url.searchParams.set('frontend', 'ship'); return url.href; };
/** Ship menu helpers for a page or an iframe's frame locator. */
const shipMenu = game => {
  const button = (name, exact = true) => game.getByRole('button', { name, exact });
  const heading = name => game.getByRole('heading', { name, exact: true });
  const planet = id => game.locator(`[data-map-id="${id}"]`);
  return {
    button, heading, planet,
    balance: () => game.locator('.ship-money').textContent(),
    /** The title's Start flies into C&C, where the main menu shows. */
    async enter() { await button('Start').click(); await game.locator('.bridge-dock').waitFor({ timeout: 30000 }); },
    /** The menu bar's Back (Settings, Armory, planets and missions all have one). */
    back: () => game.locator('.ship-menu-ui [data-back]').click(),
    /** C&C → Settings → Combat simulator. */
    async simulator() { await button('Settings').click(); await button('Combat simulator').click(); await button('Start simulation').waitFor(); },
    async leaveSimulator() { await button('Back to menu').tap(); await heading('Settings').waitFor(); await this.back(); },
  };
};

/** The detailed report must preserve its data and fit the narrowest supported portrait. */
async function checkFirstReport(page) {
  const viewport = page.viewportSize();
  const report = page.locator('.results-report');
  const expand = page.locator('[data-expand]');
  assert.equal(await report.isVisible(), false);
  await expand.tap();
  await report.waitFor();
  for (const label of ['Kills', 'Plutonian deaths', 'Credit change']) {
    assert.equal(await report.locator('.report-stats dt').getByText(label, { exact: true }).isVisible(), true);
  }
  assert.match(await report.locator('[data-stat="credits"] dd').textContent(), /^([+−]\d[\d,]*|0) cr$/);
  const soldiers = report.locator('summary').filter({ hasText: /^Soldiers/ });
  const table = report.locator('.report-gear');
  assert.equal(await table.isVisible(), false);
  await soldiers.tap();
  await table.waitFor();
  await page.setViewportSize({ width: 320, height: 568 });
  try {
    await table.scrollIntoViewIfNeeded();
    const box = await table.evaluate(node => ({
      overflow: node.scrollWidth - node.parentElement.clientWidth,
      right: node.getBoundingClientRect().right,
      width: innerWidth,
    }));
    assert.ok(box.overflow <= .5 && box.right <= box.width + .5, 'The equipment table fits a 320 px portrait.');
    assert.equal(await table.locator('thead th').last().innerText(), 'Kills');
    await report.locator('[data-collapse]').tap();
    assert.equal(await expand.evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Escape');
    await report.waitFor();
    assert.equal(await table.isVisible(), true, 'Escape restores the same expanded report.');
    await report.locator('[data-collapse]').tap();
  } finally {
    await page.setViewportSize(viewport);
  }
}

try {
  if (!process.env.BATTLE_HOST_ONLY) {
    const ctx = await context({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    await ctx.addInitScript(({ key, value }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, value);
      const controls = 'pluto-battle-controls-mobile-v1';
      if (!localStorage.getItem(controls)) localStorage.setItem(controls, 'tap-to-scale');
    }, { key: saveKey, value: staleSave });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const menu = shipMenu(page);
    const { button, heading } = menu;
    // Legacy placement remains covered by the button navigation tests. This run uses the live cockpit.
    const url = new URL(shipUrl(process.env.BATTLE_URL ?? origin + prefix));
    url.searchParams.set('catalog', 'epsilon-three-site');
    await playLoop(page, url.href, 3, { onFirstResults: checkFirstReport });
    assert.equal(await page.locator('[data-map-kind="site"][data-status="won"]').count(), 3);
    await menu.back();
    await menu.planet(primary.id).and(page.locator('[data-status="captured"]')).waitFor();
    await button('Armory').tap();
    await heading('Armory').waitFor();
    await button(/Unlock Smokescreen/, false).tap();
    await page.locator('.armory-offer').filter({ hasText: 'Smokescreen' }).getByText('Unlocked', { exact: true }).waitFor();
    await menu.back();
    await menu.simulator();
    assert.equal(await page.locator('[data-upgrade="sniper"]').isEnabled(), true);
    assert.equal(await page.locator('[data-upgrade="rocket"]').isEnabled(), false);
    assert.equal(await page.locator('[data-upgrade="smoke"]').isEnabled(), true);
    assert.equal(await page.locator('[data-upgrade="truck"]').isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => {
      const { equipment, setEquipment, restartMap } = window.__battle;
      for (const army of equipment) { army.sniper = 60; army.shotgun = 100; }
      setEquipment(equipment); restartMap();
      return window.__battle.sim.equipment.map(army => [army.sniper, army.shotgun]);
    }), [[60, 0], [60, 0]]);
    await menu.leaveSimulator();
    assert.equal(await page.evaluate(key => localStorage.getItem(key), saveKey), staleSave);
    await page.reload();
    await menu.enter();
    assert.equal(await menu.balance(), '100 cr');
    assert.equal(await page.locator('[data-status="captured"]').count(), 0);
    await button('Armory').tap();
    await heading('Armory').waitFor();
    assert.equal(await button(/Unlock Smokescreen/, false).isEnabled(), true, 'The Armory is available before a capture.');
    await menu.back();

    await menu.simulator();
    assert.equal(await page.evaluate(() => window.__battle.sim.tick), 0);
    await button('Battle tuning').tap();
    await page.locator('#tuning-panel').waitFor();
    await button('Battle tuning').tap();
    await page.keyboard.press('1');
    assert.equal(await page.evaluate(() => window.__battle.upgrade), null, 'A hotkey cannot activate locked gear.');
    assert.deepEqual(await page.evaluate(() => window.__battle.sim.equipment.map(side => side.sniper)), [0, 0]);
    await button('Start simulation').tap();
    await page.waitForFunction(() => window.__battle.sim.tick > 1);
    await menu.leaveSimulator();
    assert.equal(await menu.balance(), '100 cr', 'Training leaves the campaign balance unchanged.');
    assert.deepEqual(errors, []);
    await ctx.close();

    for (const viewport of [{ width: 320, height: 568 }, { width: 915, height: 412 }]) {
      const phone = await context({ viewport, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
      const screen = await phone.newPage();
      const { button, heading, planet } = shipMenu(screen);
      const inside = async (locator, label) => {
        const box = await locator.boundingBox();
        assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + .5 &&
          box.y + box.height <= viewport.height + .5, `${label} fits at ${viewport.width}×${viewport.height}`);
        return box;
      };
      await screen.goto(shipUrl(process.env.BATTLE_URL ?? origin + prefix));
      await button('Start').waitFor({ timeout: 60000 });
      await inside(button('Start'), 'Start');
      await button('Start').press('Enter');
      await screen.locator('.bridge-dock').waitFor({ timeout: 30000 });
      const dockButtons = await screen.locator('.bridge-dock button').all();
      assert.equal(dockButtons.length, 3);
      let right = 0;
      for (const item of dockButtons) {
        const box = await inside(item, 'Ship button');
        assert.ok(box.width >= 44 && box.height >= 40, 'Ship buttons have a usable touch target.');
        assert.ok(box.x >= right, 'Ship buttons do not overlap.');
        right = box.x + box.width;
      }
      await button('Armory').tap();
      await heading('Armory').waitFor();
      await inside(screen.locator('.ship-continue'), 'Armory Continue');
      await button('Back').press('Enter');

      await planet(primary.id).press('Enter');
      const travel = screen.locator('[data-travel]');
      await inside(travel, 'Attack');
      await inside(button('Cancel'), 'Cancel');
      await button('Cancel').tap();
      await screen.locator('.bridge-card').waitFor({ state: 'hidden' });
      assert.match(await screen.locator('.ship-bar h1').innerText(), /Above Pluto/);
      await planet(primary.id).press('Enter');
      await travel.tap();
      const site = screen.locator('[data-map-kind="site"]:not([data-off])').first();
      await site.press('Enter');
      const deploy = screen.locator('[data-launch="live"]');
      await inside(deploy, 'Deploy');
      await inside(button('Close'), 'Close');
      assert.match(await deploy.innerText(), /Losses are permanent/i);
      assert.equal(await screen.locator('[data-launch="simulate"]').count(), 0);
      await phone.close();
    }
  }
  for (const host of process.env.BATTLE_URL ? [] : ['native', 'web']) {
    const hostedPrefix = '/releases/test-game/v1/';
    const gameUrl = origin + hostedPrefix;
    const hostUrl = 'http://run-host.test/';
    const mount = new URLSearchParams({ _pid: 'test', _parent: new URL(hostUrl).origin });
    const toolbarHeight = host === 'web' ? 72 : 0;
    const ctx = await context({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' }, hostedPrefix);
    const page = await ctx.newPage();
    const hostErrors = [];
    page.on('pageerror', error => hostErrors.push(error.message));
    const campaignStorageCalls = [];
    await page.exposeFunction('rundotTestHost', raw => {
      const { type, data } = JSON.parse(raw);
      if (!data?.requestId) return null;
      if (data.key === saveKey) campaignStorageCalls.push(type);
      const reply = { requestId: data.requestId, success: true, value: {} };
      if (type === 'INITIALIZE_SDK') {
        reply.value = {
          instanceId: 'test',
          profile: { id: 'test-player', username: 'Test Player' },
          safeArea: { top: 72, right: 0, bottom: 20, left: 0 },
        };
      } else if (type === 'H5_APP_STORAGE_GET_ITEM') {
        reply.value = data.key === saveKey ? staleSave : null;
      } else if (type === 'H5_APP_STORAGE_COMPARE_AND_SWAP') {
        reply.value = { swapped: true };
      }
      return { type: 'H5_RESPONSE', data: reply };
    });
    await page.addInitScript(native => {
      Object.defineProperty(navigator, 'locks', {
        get() {
          window.browserLocksAccessed = true;
          throw new DOMException('Access to the Locks API is denied in this context.', 'SecurityError');
        },
      });
      if (native) window.ReactNativeWebView = {
        async postMessage(raw) {
          const reply = await window.rundotTestHost(raw);
          if (reply) window.dispatchEvent(new MessageEvent('message', { data: reply }));
        },
      };
    }, host === 'native');
    if (host === 'web') {
      await page.route(hostUrl, route => route.fulfill({ contentType: 'text/html', body: `
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <script>
          window.addEventListener('message', async event => {
            const source = event.source;
            if (!source) return;
            const reply = await window.rundotTestHost(event.data);
            if (reply) source.postMessage(reply, event.origin);
          });
        </script>
        <body style="margin: 0">
          <header style="height: ${toolbarHeight}px">RUN toolbar</header>
          <iframe src="${gameUrl}?${mount}&frontend=ship" style="display: block; border: 0; width: 100%; height: calc(100dvh - ${toolbarHeight}px)"></iframe>
        </body>` }));
    }
    await page.goto(host === 'web' ? hostUrl : shipUrl(gameUrl));
    let landscapeTop = '72px';
    if (host === 'native') {
      const cdp = await ctx.newCDPSession(page);
      try {
        await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 80 } });
        landscapeTop = '80px';
      } catch (error) {
        // Older Chromium versions lack safe-area emulation.
        if (!error.message.includes("'Emulation.setSafeAreaInsetsOverride' wasn't found")) throw error;
      }
    }
    const game = host === 'web' ? page.frameLocator('iframe') : page;
    const menu = shipMenu(game);
    const heading = menu.planet(primary.id);
    const campaign = game.locator('[data-map-kind="site"]:not([data-off])').first();
    const openPlanet = async () => {
      await menu.button('Start').waitFor({ timeout: 60000 });
      await menu.button('Start').press('Enter');
      await heading.waitFor();
      await heading.press('Enter');
      await game.locator('[data-travel]').click();
      await campaign.waitFor();
    };
    const ui = game.locator('.ship-menu-ui');
    const padding = (locator, side) => locator.evaluate((node, side) => getComputedStyle(node)[side], side);
    await openPlanet();
    // The ship menu clears the top inset RUN reports (72 px) once, not that plus the webview's own inset (80 px in native).
    assert.equal(await padding(ui, 'paddingTop'), '88px');
    assert.equal(await padding(ui, 'paddingBottom'), '20px');
    assert.equal(await ui.evaluate(() => window.browserLocksAccessed), undefined);
    await page.reload();
    await openPlanet();
    assert.equal(await ui.evaluate(() => window.browserLocksAccessed), undefined);

    const paddingTop = selector => game.locator(selector).evaluate(node => getComputedStyle(node).paddingTop);
    await menu.back(); await heading.waitFor();
    await menu.button('Settings').waitFor();
    await menu.button('Settings').press('Enter');
    await menu.button('Combat simulator').press('Enter');
    await menu.button('Start simulation').waitFor();
    assert.equal(await paddingTop('.simulator-shell'), '0px');
    await menu.button('Back to menu').press('Enter');
    await menu.heading('Settings').waitFor();
    await menu.back();
    await heading.press('Enter');
    await game.locator('[data-travel]').click();
    await campaign.press('Enter');
    await game.locator('[data-launch="live"]').press('Enter');
    const mission = game.locator('.mission-battle');
    await mission.waitFor();
    assert.equal(await paddingTop('.mission-battle'), '0px');
    assert.equal(await mission.evaluate(node => getComputedStyle(node).paddingBottom), '20px');
    await page.setViewportSize({ width: 915, height: 412 });
    assert.equal(await paddingTop('.mission-battle'), '0px');
    // Hosted builds keep the campaign in RUN app storage: each load reads it once, and browsing menus and opening a
    // mission writes nothing (the stale version 1 save is reset in memory, not overwritten).
    assert.deepEqual(campaignStorageCalls, ['H5_APP_STORAGE_GET_ITEM', 'H5_APP_STORAGE_GET_ITEM']);
    assert.deepEqual(hostErrors, []);
    await ctx.close();
  }
  console.log(process.env.BATTLE_HOST_ONLY ? 'Hosted native/web campaign browser smoke passed.' : 'Three-site capture, simulator, reload, phone layouts and mock hosts passed.');
} catch (error) {
  for (const context of browser.contexts()) for (const page of context.pages()) {
    console.log('Campaign failure URL:', page.url());
    for (const frame of page.frames()) console.log('Frame state:', await frame.locator('h1, [role="alert"]').allTextContents().catch(() => []));
    await page.screenshot({ path: 'artifacts/campaign-failure.png' }).catch(() => {});
  }
  throw error;
} finally { await browser.close(); }
