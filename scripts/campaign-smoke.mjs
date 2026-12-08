import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { existsSync } from 'node:fs';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import fixture from '../tests/fixtures/campaign-library.json' with { type: 'json' };

const build = resolve('artifacts/campaign-browser-build');
if (!process.env.BATTLE_URL) {
  await buildVite({
    mode: 'browser-test',
    resolve: { alias: { '../content/library.json': resolve('tests/fixtures/campaign-library.json') } },
    build: { outDir: build },
  });
}
const browser = await launchBattleBrowser();
const [primary, secondary] = fixture.campaigns;
const [first, finale] = primary.levels.map(id => fixture.levels.find(level => level.id === id));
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

const startControl = (page, name) => page.getByRole('navigation', { name: 'Start screen' }).getByRole('button', { name, exact: true });
const legacyUrl = value => { const url = new URL(value); url.searchParams.set('frontend', '3d'); return url.href; };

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
  const button = (name, exact = true) => page.getByRole('button', { name, exact });
  const heading = name => page.getByRole('heading', { name, exact: true });
  const armoryBalance = () => page.locator('.campaign-money').textContent();
  const ready = name => page.getByRole('button', { name: `${name}, Ready`, exact: true });
  // Choose a mission site, then fight it live (the 3D ship shows Simulate and Live for the chosen site).
  // A placed group's remove X is a 44 px touch target just above the spot, so Chromium's touch adjustment snaps a
  // second finger tap there onto the X. Repeat placements at one point are clicked instead, which hit the ground.
  const tapAgain = point => page.mouse.click(point.x, point.y);
  const confirm = async control => { await control.tap(); await button('Live').tap(); };
  const win = async (aim = false, spawn = first.zones[0]) => {
    await page.waitForFunction(() => window.__mission?.deploying);
    for (const dz of [0, -4, 4]) for (const dx of [0, -4, 4]) {
      if (await page.evaluate(() => window.__mission.sim.alive[0]) >= 32) break;
      const point = await fieldPoint({ x: spawn.x + dx, z: spawn.z + dz });
      await page.touchscreen.tap(point.x, point.y);
      for (let i = 0; i < 2; i++) await tapAgain(point);
    }
    await page.locator('[data-deploy]:enabled').waitFor();
    await page.getByRole('button', { name: 'Deploy', exact: true }).tap();
    await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
    if (aim) {
      await page.locator('[data-upgrade="smoke"]').tap();
      const field = await page.locator('#viewport canvas').boundingBox();
      const x = field.x + field.width / 2, y = field.y + field.height / 2;
      await page.touchscreen.tap(x, y);
      const quote = page.locator('[data-scale-quote]');
      await quote.waitFor();
      assert.match(await quote.textContent(), /\d+ cr/);
      await page.touchscreen.tap(x, y);
      await page.waitForFunction(() => window.__mission.sim.abilities.totalCasts === 1);
      await button('Pause battle').tap();
      assert.equal(await page.getByRole('dialog').isVisible(), false, 'pausing leaves the battlefield open');
      await page.locator('[data-back]').tap();
      await page.getByRole('dialog').getByRole('button', { name: 'Resume battle', exact: true }).tap();
    }
    const result = await page.evaluate(() => {
      const { sim } = window.__mission;
      for (let i = 0; i < 2400 && sim.result === 'running'; i++) sim.step();
      return sim.result;
    });
    assert.equal(result, 'plutonians');
    await heading('Victory').waitFor();
  };

  await page.goto(legacyUrl(process.env.BATTLE_URL ?? origin + prefix));
  await heading('Plutonian Tactics').waitFor();
  await startControl(page, 'Campaign').tap();
  await heading('Choose a planet').waitFor();
  assert.equal(await page.locator('.start-screen').count(), 0);
  const canvas = await page.locator('.ship-scene canvas').elementHandle();
  await button('Armory').tap();
  await heading('Armory').waitFor();
  assert.equal(await armoryBalance(), '100 cr');
  // The Armory has no campaign gate, and nothing bought persists across a reload: 100 cr buys Smokescreen.
  assert.equal(await button(/Unlock Smokescreen/, false).isEnabled(), true);
  await button('Campaign').tap();
  assert.equal(await canvas.evaluate(node => node === document.querySelector('.ship-scene canvas')), true);
  const planet = button(`${primary.name}, Available`);
  await planet.tap();
  await heading(primary.name).waitFor();
  await button('Armory').tap();
  assert.equal(await button(/Unlock Smokescreen/, false).isEnabled(), true, 'Opening a planet does not gate the Armory.');
  // Simulator restores the station and cannot apply locked loadouts, commands or hotkeys.
  await button('Simulator').tap();
  await button('Start simulation').waitFor();
  assert.equal(await page.evaluate(() => window.__battle.sim.tick), 0);
  await page.getByRole('button', { name: 'Battle tuning' }).tap();
  await page.locator('#tuning-panel').waitFor();
  await page.getByRole('button', { name: 'Battle tuning' }).tap();
  await page.keyboard.press('1');
  assert.equal(await page.evaluate(() => window.__battle.upgrade), null);
  assert.deepEqual(await page.evaluate(() => window.__battle.sim.equipment.map(side => side.sniper)), [0, 0]);
  await button('Start simulation').tap();
  await page.waitForFunction(() => window.__battle.sim.tick > 1);
  await button('Back to Ship').tap();
  await heading('Armory').waitFor();
  assert.equal(await armoryBalance(), '100 cr');
  // Campaign opens the planet list; the planet opens its missions.
  await button('Campaign').tap();
  await planet.tap();
  await ready(first.name).tap();
  await page.getByText('Simulate it with no consequences, or fight it live.').waitFor();
  await button('Live').tap();
  await page.waitForFunction(() => window.__mission?.deploying);
  const battlefield = page.locator('#viewport');
  const fieldPoint = position => page.evaluate(position => {
    const { sim, renderer } = window.__mission;
    const x = sim.grid.halfWidth * (position.x / 50 - 1), z = sim.grid.halfDepth * (position.z / 50 - 1);
    const screen = renderer.worldScreen(x, sim.terrain.heightAt(x, z), z);
    const rect = document.querySelector('#viewport canvas').getBoundingClientRect();
    return { x: rect.left + screen.x, y: rect.top + screen.y };
  }, position);
  const assertSceneOnly = async () => {
    // Only the deploy screen's Back button (top left) sits over the scene.
    assert.deepEqual(await page.locator('#battle-app button:visible').allTextContents(), ['Back'], 'Empty deployment shows only the scene and Back.');
    assert.equal(await page.locator('.mission-hud').isVisible(), false);
    assert.equal(await page.locator('.deploy-remove').count(), 0);
    assert.deepEqual(await page.locator('.deploy-label.enemy').allTextContents(), first.groups.map(group => `${group.name} · ${group.count}`));
    assert.equal(await page.evaluate(() => window.__mission.sim.alive[0]), 0);
  };
  await assertSceneOnly();
  const beforePlacement = await battlefield.boundingBox();
  const point = await fieldPoint(first.zones[0]);
  await page.touchscreen.tap(point.x, point.y);
  await page.locator('[data-deploy]:enabled').waitFor();
  assert.deepEqual(await page.locator('#battle-app button:visible:not(.deploy-remove)').allTextContents(), ['Clear All', 'Deploy', 'Back']);
  assert.equal(await page.getByRole('button', { name: 'Remove group 1', exact: true }).isVisible(), true);
  assert.deepEqual(await battlefield.boundingBox(), beforePlacement, 'The buttons overlay the scene without shrinking it.');
  assert.equal(await page.locator('.deploy-panel').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
  assert.equal(await page.evaluate(() => window.__mission.sim.alive[0]), 5);
  await tapAgain(point);
  await page.locator('[data-deploy]:enabled').waitFor();
  assert.equal(await page.evaluate(() => window.__mission.sim.alive[0]), 10);
  const removeFirst = page.getByRole('button', { name: 'Remove group 1', exact: true });
  const removeSecond = page.getByRole('button', { name: 'Remove group 2', exact: true });
  const firstBox = await removeFirst.boundingBox(), secondBox = await removeSecond.boundingBox();
  assert.ok(firstBox.x + firstBox.width <= secondBox.x, 'Groups at the same point have separate X buttons.');
  await removeSecond.tap();
  await page.locator('[data-deploy]:enabled').waitFor();
  assert.equal(await page.evaluate(() => window.__mission.sim.alive[0]), 5, 'Removing one group leaves the other soldiers.');
  await removeFirst.tap();
  await assertSceneOnly();
  await page.touchscreen.tap(point.x, point.y);
  await tapAgain(point);
  await page.locator('[data-deploy]:enabled').waitFor();
  // Escape retains the desktop exit path without displaying a menu button on the scene.
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').getByRole('button', { name: 'Return to ship' }).tap();
  await confirm(ready(first.name));
  await page.locator('[data-deploy]:enabled').waitFor();
  assert.equal(await page.evaluate(() => window.__mission.sim.alive[0]), 10, 'Resuming keeps committed soldiers.');
  await button('Clear All').tap();
  await assertSceneOnly();
  await page.locator('.deploy-panel').waitFor({ state: 'hidden' });
  const deployLabel = 'Deploy';
  await win();
  const overlay = page.locator('.mission-result');
  const report = overlay.locator('.report-page');
  const creditSummary = report.locator('summary').filter({ hasText: /^Credits \d[\d,]* cr remaining$/ });
  const soldierSummary = report.locator('summary').filter({ hasText: /^Soldiers \d[\d,]* remaining$/ });
  const startingBalance = report.getByText('Starting balance', { exact: true });
  const equipment = report.getByRole('heading', { name: 'Equipment', exact: true });
  assert.equal(await button('Menu').count(), 0);
  const assertTransparent = async () => {
    const layers = await overlay.evaluate(node => {
      return [node, ...node.querySelectorAll('.report-page, .report-section, .report-details')].map(layer => getComputedStyle(layer).backgroundColor);
    });
    assert.ok(layers.every(color => color === 'rgba(0, 0, 0, 0)'), `Results backgrounds should be transparent: ${layers.join(', ')}`);
  };
  await assertTransparent();
  assert.equal(await startingBalance.isVisible(), false);
  assert.equal(await equipment.isVisible(), false);
  await creditSummary.tap();
  await startingBalance.waitFor();
  assert.equal(await equipment.isVisible(), false);
  await creditSummary.tap();
  assert.equal(await startingBalance.isVisible(), false);
  await soldierSummary.tap();
  await equipment.waitFor();
  await assertTransparent();
  assert.equal(await report.getByText('Casualties', { exact: true }).isVisible(), true);
  assert.equal(await report.getByText('Enemies killed', { exact: true }).isVisible(), true);
  await soldierSummary.tap();
  assert.equal(await equipment.isVisible(), false);
  assert.equal(await button('Continue').isEnabled(), true);
  assert.equal(await button('Retry').count(), 0, 'Live results cannot be retried.');
  if (process.argv.includes('--deployment-only')) {
    assert.deepEqual(errors, []);
    await ctx.close();
    await browser.close();
    console.log('Deployment browser smoke passed: scene-only entry, tap placement, floating buttons, clear, resume, launch and live results.');
    process.exit(0);
  }
  await button('Continue').tap();
  await heading('Armory').waitFor();
  await button(/Unlock Smokescreen/, false).tap();
  await page.locator('.armory-offer').filter({ hasText: 'Smokescreen' }).getByText('Unlocked', { exact: true }).waitFor();
  await button('Campaign').tap();
  await button(`${primary.name}, In progress`).tap();
  await confirm(ready(finale.name));
  await win(true, finale.spawn);
  await button('Accept victory').tap();
  await heading('Campaign victory').waitFor();
  await button('Return to Ship').tap();
  await button(`${primary.name}, Completed`).waitFor();
  await button('Simulator').tap();
  await button('Start simulation').waitFor();
  assert.equal(await page.locator('[data-upgrade="sniper"]').isEnabled(), true);
  assert.equal(await page.locator('[data-upgrade="rocket"]').isEnabled(), true);
  assert.equal(await page.locator('[data-upgrade="smoke"]').isEnabled(), true);
  assert.equal(await page.locator('[data-upgrade="truck"]').isDisabled(), true);
  assert.deepEqual(await page.evaluate(() => {
    const { equipment, setEquipment, restartMap } = window.__battle;
    for (const army of equipment) { army.sniper = 60; army.shotgun = 100; }
    setEquipment(equipment); restartMap();
    return window.__battle.sim.equipment.map(army => [army.sniper, army.shotgun]);
  }), [[60, 0], [60, 0]]);
  await button('Back to Ship').tap();
  await button('Armory').tap();
  const balance = await armoryBalance();
  await button('Campaign').tap();
  // Missions are picked freely from any campaign: another planet opens with nothing to start or abandon.
  const secondPlanet = button(`${secondary.name}, Available`);
  await secondPlanet.tap();
  const openingSite = fixture.levels.find(level => level.id === secondary.levels[0]);
  await ready(openingSite.name).waitFor();
  await button('Armory').tap();
  assert.equal(await armoryBalance(), balance);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), saveKey), staleSave);
  await page.reload();
  await startControl(page, 'Armory').tap();
  await heading('Armory').waitFor();
  assert.equal(await armoryBalance(), '100 cr');
  // The Armory has no campaign gate, and nothing bought persists across a reload: 100 cr buys Smokescreen.
  assert.equal(await button(/Unlock Smokescreen/, false).isEnabled(), true);
  await button('Campaign').tap();
  await planet.waitFor();
  await secondPlanet.waitFor();
  assert.deepEqual(errors, []);
  await ctx.close();

  for (const viewport of [{ width: 320, height: 568 }, { width: 915, height: 412 }]) {
    const ctx = await context({ viewport });
    const page = await ctx.newPage();
    await page.goto(legacyUrl(process.env.BATTLE_URL ?? origin + prefix));
    const title = page.locator('.start-screen[data-live]');
    await title.waitFor();
    const controls = await title.locator('button').evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
    for (const [i, box] of controls.entries()) {
      assert.ok(box.width >= 48 && box.height >= 48);
      assert.ok(box.left >= 0 && box.right <= viewport.width && box.top >= 0 && box.bottom <= viewport.height);
      if (i) assert.ok(controls[i - 1].right <= box.left, 'Start buttons should not overlap.');
    }
    await startControl(page, 'Armory').focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Armory', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Campaign', exact: true }).click();
    const planet = page.getByRole('button', { name: `${primary.name}, Available` });
    await planet.focus(); await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: primary.name, exact: true }).waitFor();
    const navigation = await page.getByRole('navigation', { name: 'Ship stations' }).boundingBox();
    assert.ok(navigation.y + navigation.height <= viewport.height);
    await ctx.close();
  }
  {
    const ctx = await context({ viewport: { width: 360, height: 640 } });
    await ctx.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type.startsWith('webgl') ? null : getContext.call(this, type, ...args);
      };
    });
    const page = await ctx.newPage();
    const fallback = page.waitForEvent('console', { predicate: message => message.text().includes('Start scene could not render') });
    await page.goto(legacyUrl(process.env.BATTLE_URL ?? origin + prefix));
    await fallback;
    assert.equal(await page.locator('.start-screen[data-live]').count(), 0);
    await startControl(page, 'Campaign').click();
    await page.getByRole('heading', { name: 'Choose a planet' }).waitFor();
    await ctx.close();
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
          <iframe src="${gameUrl}?${mount}&frontend=3d" style="display: block; border: 0; width: 100%; height: calc(100dvh - ${toolbarHeight}px)"></iframe>
        </body>` }));
    }
    await page.goto(host === 'web' ? hostUrl : legacyUrl(gameUrl));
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
    const heading = game.getByRole('heading', { name: 'Choose a planet', exact: true });
    await game.locator('.start-screen[data-live]').waitFor();
    await startControl(game, 'Campaign').focus(); await page.keyboard.press('Enter');
    await heading.waitFor();
    const ship = game.locator('.ship-app');
    assert.ok((await heading.boundingBox()).y - toolbarHeight < 35, `The ship heading should start just below the ${host} toolbar.`);
    assert.equal(await ship.evaluate(node => getComputedStyle(node).paddingTop), '0px');
    assert.equal(await ship.evaluate(node => getComputedStyle(node).paddingBottom), '20px');
    const planet = game.getByRole('button', { name: `${primary.name}, Available`, exact: true });
    await planet.press('Enter');
    const campaign = game.getByRole('heading', { name: primary.name, exact: true, level: 1 });
    await campaign.waitFor();
    assert.equal(await ship.evaluate(() => window.browserLocksAccessed), undefined);
    await page.reload();
    await game.locator('.start-screen[data-live]').waitFor();
    await startControl(game, 'Campaign').focus(); await page.keyboard.press('Enter');
    await planet.press('Enter');
    await campaign.waitFor();
    assert.equal(await ship.evaluate(() => window.browserLocksAccessed), undefined);

    const paddingTop = selector => game.locator(selector).evaluate(node => getComputedStyle(node).paddingTop);
    await game.getByRole('button', { name: 'Simulator', exact: true }).press('Enter');
    await game.getByRole('button', { name: 'Start simulation', exact: true }).waitFor();
    assert.equal(await paddingTop('.simulator-shell'), '0px');
    await game.getByRole('button', { name: 'Back to Ship', exact: true }).press('Enter');

    const site = game.getByRole('button', { name: `${first.name}, Ready`, exact: true });
    await site.press('Enter');
    await game.getByRole('button', { name: 'Live', exact: true }).press('Enter');
    const mission = game.locator('.mission-battle');
    await mission.waitFor();
    assert.equal(await paddingTop('.mission-battle'), '0px');
    assert.equal(await mission.evaluate(node => getComputedStyle(node).paddingBottom), '0px');
    await page.setViewportSize({ width: 915, height: 412 });
    assert.equal(await paddingTop('.mission-battle'), '0px');
    // Hosted builds keep the campaign in RUN app storage: each load reads it once, and browsing menus and opening a
    // mission writes nothing (the stale version 1 save is reset in memory, not overwritten).
    assert.deepEqual(campaignStorageCalls, ['H5_APP_STORAGE_GET_ITEM', 'H5_APP_STORAGE_GET_ITEM']);
    assert.deepEqual(hostErrors, []);
    await ctx.close();
  }
  console.log(process.env.BATTLE_HOST_ONLY ? 'Hosted native/web campaign browser smoke passed.' : 'Campaign browser smoke passed at 412×915, 320×568 and 915×412.');
} catch (error) {
  for (const context of browser.contexts()) for (const page of context.pages()) {
    console.log('Campaign failure URL:', page.url());
    for (const frame of page.frames()) console.log('Frame state:', await frame.locator('h1, [role="alert"]').allTextContents().catch(() => []));
    await page.screenshot({ path: 'artifacts/campaign-failure.png' }).catch(() => {});
  }
  throw error;
} finally { await browser.close(); }
