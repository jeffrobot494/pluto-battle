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

try {
  const ctx = await context({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = (name, exact = true) => page.getByRole('button', { name, exact });
  const heading = name => page.getByRole('heading', { name, exact: true });
  const saved = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), saveKey);
  const ready = name => page.getByRole('button', { name: `${name}, Ready`, exact: true });
  const confirm = async control => { await control.tap(); await control.tap(); };
  const win = async (aim = false) => {
    await page.getByRole('button', { name: /^Deploy \d+ soldiers$/ }).tap();
    await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
    if (aim) {
      await page.locator('[data-upgrade="smoke"]').tap();
      const field = await page.locator('#viewport canvas').boundingBox();
      const cdp = await ctx.newCDPSession(page);
      const point = { x: field.x + field.width / 2, y: field.y + field.height / 2, id: 1 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await page.locator('[data-aim]').waitFor();
      assert.match(await page.locator('[data-aim]').textContent(), /\d+\.\d u · \d+ cr/);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForFunction(() => window.__mission.sim.abilities.totalCasts === 1);
      await cdp.detach();
      await button('Pause battle').tap();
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

  await page.goto(process.env.BATTLE_URL ?? origin + prefix);
  await heading('Choose a planet').waitFor();
  const canvas = await page.locator('.ship-scene canvas').elementHandle();
  await button('Armory').tap();
  await heading('Activated abilities').waitFor();
  assert.equal(await page.locator('.campaign-money').textContent(), '100 cr');
  assert.equal(await button(/Unlock Smokescreen/, false).isDisabled(), true);
  await button('Campaign').tap();
  assert.equal(await canvas.evaluate(node => node === document.querySelector('.ship-scene canvas')), true);
  const planet = button(`${primary.name}, Available`);
  await planet.tap();
  await page.getByText('Select this planet again to begin the campaign.').waitFor();
  assert.equal((await saved()), null);
  await planet.tap();
  await heading(primary.name).waitFor();
  await button('Armory').tap();
  assert.equal(await button(/Unlock Smokescreen/, false).isDisabled(), true);
  // Simulator restores the station and cannot apply locked loadouts, commands or hotkeys.
  await button('Simulator').tap();
  await button('Start simulation').waitFor();
  assert.equal(await page.evaluate(() => window.__battle.sim.tick), 0);
  await page.getByRole('button', { name: 'Battle tuning' }).tap();
  await page.locator('#tuning-panel').waitFor();
  await page.getByRole('button', { name: 'Battle tuning' }).tap();
  const initialSave = await saved();
  assert.equal(initialSave.army.credits, 100);
  await page.keyboard.press('1');
  assert.equal(await page.evaluate(() => window.__battle.upgrade), null);
  assert.deepEqual(await page.evaluate(() => window.__battle.sim.equipment.map(side => side.sniper)), [0, 0]);
  await button('Start simulation').tap();
  await page.waitForFunction(() => window.__battle.sim.tick > 1);
  await button('Back to Ship').tap();
  await heading('Activated abilities').waitFor();
  assert.deepEqual(await saved(), initialSave);
  await button('Campaign').tap();
  await ready(first.name).tap();
  await page.getByText('Select this site again to open deployment.').waitFor();
  await ready(first.name).tap();
  await page.getByText('Starting positions', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-zones] .deploy-row').count(), 0);
  assert.equal(await page.locator('[data-deploy]').isDisabled(), true);
  const point = await page.evaluate(position => {
    const { sim, renderer } = window.__mission;
    const x = sim.grid.halfWidth * (position.x / 50 - 1), z = sim.grid.halfDepth * (position.z / 50 - 1);
    const screen = renderer.worldScreen(x, sim.terrain.heightAt(x, z), z);
    const rect = document.querySelector('#viewport canvas').getBoundingClientRect();
    return { x: rect.left + screen.x, y: rect.top + screen.y, id: 1 };
  }, first.zones[0]);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.waitForTimeout(1500);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).run.plan.zones.length === 1, saveKey);
  const placement = (await saved()).run.plan;
  assert.deepEqual(placement.counts, []);
  const deployLabel = `Deploy ${placement.zones[0].count} soldiers`;
  await page.reload();
  assert.equal(await ready(first.name).getAttribute('aria-pressed'), 'true');
  await confirm(ready(first.name));
  await page.getByRole('button', { name: deployLabel }).waitFor();
  const checkpoint = await saved();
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
  await button('Retry level').tap();
  await page.getByRole('button', { name: deployLabel }).waitFor();
  assert.deepEqual(await saved(), checkpoint);
  await win();
  await button('Continue').tap();
  await heading('Activated abilities').waitFor();
  await button(/Unlock Smokescreen/, false).tap();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).abilities.includes('smoke'), saveKey);
  await button('Campaign').tap();
  await confirm(ready(finale.name));
  await win(true);
  await button('Accept victory').tap();
  await heading('Campaign victory').waitFor();
  assert.deepEqual((await saved()).equipment, ['sniper', 'rocket']);
  await button('Return to ship').tap();
  await button(`${primary.name}, Completed`).waitFor();
  await page.reload();
  await button(`${primary.name}, Completed`).waitFor();
  await button('Simulator').tap();
  await button('Start simulation').waitFor();
  assert.equal(await page.locator('[data-upgrade="sniper"]').isEnabled(), true);
  assert.equal(await page.locator('[data-upgrade="smoke"]').isEnabled(), true);
  assert.equal(await page.locator('[data-upgrade="truck"]').isDisabled(), true);
  assert.deepEqual(await page.evaluate(() => {
    const { equipment, setEquipment, restartMap } = window.__battle;
    for (const army of equipment) { army.sniper = 60; army.shotgun = 100; }
    setEquipment(equipment); restartMap();
    return window.__battle.sim.equipment.map(army => [army.sniper, army.shotgun]);
  }), [[60, 0], [60, 0]]);
  await button('Back to Ship').tap();
  const balance = (await saved()).army.credits;
  const secondPlanet = button(`${secondary.name}, Available`);
  await confirm(secondPlanet);
  await button('Abandon campaign').waitFor();
  const firstRun = (await saved()).run;
  assert.equal((await saved()).army.credits, balance);
  await button('Abandon campaign').tap();
  await page.getByRole('dialog').getByRole('button', { name: 'Abandon campaign' }).tap();
  await secondPlanet.waitFor();
  assert.equal((await saved()).run, null);
  assert.equal((await saved()).army.credits, balance);
  await confirm(secondPlanet);
  await button('Abandon campaign').waitFor();
  const restarted = (await saved()).run;
  assert.notEqual(restarted.id, firstRun.id);
  assert.equal(restarted.campaignId, firstRun.campaignId);
  assert.equal(restarted.index, 0);
  assert.equal((await saved()).army.credits, balance);
  await page.reload();
  await button('Abandon campaign').waitFor();
  assert.deepEqual((await saved()).run, restarted);
  assert.equal((await saved()).army.credits, balance);
  assert.deepEqual(errors, []);
  await ctx.close();

  for (const viewport of [{ width: 320, height: 568 }, { width: 915, height: 412 }]) {
    const ctx = await context({ viewport });
    const page = await ctx.newPage();
    await page.goto(process.env.BATTLE_URL ?? origin + prefix);
    await page.getByRole('button', { name: 'Armory', exact: true }).click();
    await page.getByRole('heading', { name: 'Activated abilities' }).waitFor();
    await page.getByRole('button', { name: 'Campaign', exact: true }).click();
    const planet = page.getByRole('button', { name: `${primary.name}, Available` });
    await planet.focus(); await page.keyboard.press('Enter');
    await page.getByText('Select this planet again to begin the campaign.').waitFor();
    const navigation = await page.getByRole('navigation', { name: 'Ship stations' }).boundingBox();
    assert.ok(navigation.y + navigation.height <= viewport.height);
    await ctx.close();
  }
  for (const host of process.env.BATTLE_URL ? [] : ['native', 'web']) {
    const hostedPrefix = '/releases/test-game/v1/';
    const gameUrl = origin + hostedPrefix;
    const hostUrl = 'http://run-host.test/';
    const mount = new URLSearchParams({ _pid: 'test', _parent: new URL(hostUrl).origin });
    const toolbarHeight = host === 'web' ? 72 : 0;
    const ctx = await context({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' }, hostedPrefix);
    const page = await ctx.newPage();
    let cloudSave = null;
    let writes = 0;
    await page.exposeFunction('rundotTestHost', raw => {
      const { type, data } = JSON.parse(raw);
      if (!data?.requestId) return null;
      const reply = { requestId: data.requestId, success: true, value: {} };
      if (type === 'INITIALIZE_SDK') {
        reply.value = {
          instanceId: 'test',
          profile: { id: 'test-player', username: 'Test Player' },
          safeArea: { top: 72, right: 0, bottom: 20, left: 0 },
        };
      } else if (type === 'H5_APP_STORAGE_GET_ITEM') {
        assert.equal(data.key, saveKey);
        reply.value = cloudSave;
      } else if (type === 'H5_APP_STORAGE_COMPARE_AND_SWAP') {
        assert.equal(data.key, saveKey);
        assert.equal(data.expectedValue, cloudSave);
        cloudSave = data.nextValue;
        reply.value = { swapped: true };
        writes++;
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
            const reply = await window.rundotTestHost(event.data);
            if (reply) event.source.postMessage(reply, event.origin);
          });
        </script>
        <body style="margin: 0">
          <header style="height: ${toolbarHeight}px">RUN toolbar</header>
          <iframe src="${gameUrl}?${mount}" style="display: block; border: 0; width: 100%; height: calc(100dvh - ${toolbarHeight}px)"></iframe>
        </body>` }));
    }
    await page.goto(host === 'web' ? hostUrl : gameUrl);
    const game = host === 'web' ? page.frameLocator('iframe') : page;
    const heading = game.getByRole('heading', { name: 'Choose a planet', exact: true });
    await heading.waitFor();
    const ship = game.locator('.ship-app');
    assert.ok((await heading.boundingBox()).y - toolbarHeight < 35, `The ship heading should start just below the ${host} toolbar.`);
    assert.equal(await ship.evaluate(node => getComputedStyle(node).paddingTop), '0px');
    assert.equal(await ship.evaluate(node => getComputedStyle(node).paddingBottom), '20px');
    const planet = game.getByRole('button', { name: `${primary.name}, Available`, exact: true });
    await planet.tap();
    await planet.tap();
    const campaign = game.getByRole('heading', { name: primary.name, exact: true, level: 1 });
    await campaign.waitFor();
    assert.equal(writes, 1);
    assert.equal(JSON.parse(cloudSave).run.campaignId, primary.id);
    assert.equal(await ship.evaluate(() => window.browserLocksAccessed), undefined);
    await page.reload();
    await campaign.waitFor();
    assert.equal(writes, 1);
    assert.equal(await ship.evaluate(() => window.browserLocksAccessed), undefined);

    const paddingTop = selector => game.locator(selector).evaluate(node => getComputedStyle(node).paddingTop);
    await game.getByRole('button', { name: 'Simulator', exact: true }).tap();
    await game.getByRole('button', { name: 'Start simulation', exact: true }).waitFor();
    assert.equal(await paddingTop('.simulator-shell'), '0px');
    await game.getByRole('button', { name: 'Back to Ship', exact: true }).tap();

    const site = game.getByRole('button', { name: `${first.name}, Ready`, exact: true });
    await site.tap();
    await site.tap();
    const mission = game.locator('.mission-battle');
    await mission.waitFor();
    assert.equal(await paddingTop('.mission-battle'), '0px');
    assert.equal(await mission.evaluate(node => getComputedStyle(node).paddingBottom), '20px');
    await page.setViewportSize({ width: 915, height: 412 });
    assert.equal(await paddingTop('.mission-battle'), '72px');
    await ctx.close();
  }
  console.log('Campaign browser smoke passed at 412×915, 320×568 and 915×412.');
} finally { await browser.close(); }
