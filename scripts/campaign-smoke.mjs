import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { existsSync } from 'node:fs';
import { launchBattleBrowser } from './battle-browser.mjs';

const browser = await launchBattleBrowser();
const build = resolve('artifacts/browser-build');
const prefix = '/releases/v1/';
const origin = 'http://localhost:5181';
const saveKey = 'pluto-battle-campaign-v1';

async function context(options) {
  const ctx = await browser.newContext(options);
  if (process.env.BATTLE_URL) return ctx;
  await ctx.route(`${origin}${prefix}**`, route => {
    const request = new URL(route.request().url());
    const file = resolve(build, request.pathname.slice(prefix.length) || 'index.html');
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
  const planet = button('Vesper Prime, Available');
  await planet.tap();
  await page.getByText('Select this planet again to begin the campaign.').waitFor();
  assert.equal((await saved()), null);
  await planet.tap();
  await heading('Vesper Prime').waitFor();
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
  await ready('Crater Field').tap();
  await page.getByText('Select this site again to open deployment.').waitFor();
  await ready('Crater Field').tap();
  await page.getByText('Starting positions', { exact: true }).waitFor();
  await button('Remove soldiers from zone A').tap();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).run.plan.counts?.[0] === 34, saveKey);
  await page.reload();
  assert.equal(await ready('Crater Field').getAttribute('aria-pressed'), 'true');
  await confirm(ready('Crater Field'));
  await page.getByRole('button', { name: 'Deploy 50 soldiers' }).waitFor();
  const checkpoint = await saved();
  await win();
  assert.equal(await button('Continue').isEnabled(), true);
  await button('Retry level').tap();
  await page.getByRole('button', { name: 'Deploy 50 soldiers' }).waitFor();
  assert.deepEqual(await saved(), checkpoint);
  await win();
  await button('Continue').tap();
  await heading('Activated abilities').waitFor();
  await button(/Unlock Smokescreen/, false).tap();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).abilities.includes('smoke'), saveKey);
  await button('Campaign').tap();
  await confirm(ready('Broken Ridge'));
  await win(true);
  await button('Accept victory').tap();
  await heading('Campaign victory').waitFor();
  assert.deepEqual((await saved()).equipment, ['sniper', 'rocket']);
  await button('Return to ship').tap();
  await button('Vesper Prime, Completed').waitFor();
  await page.reload();
  await button('Vesper Prime, Completed').waitFor();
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
  const balboo = button('Balboo, Available');
  await confirm(balboo);
  await button('Abandon campaign').waitFor();
  const firstBalbooRun = (await saved()).run;
  assert.equal((await saved()).army.credits, balance);
  await button('Abandon campaign').tap();
  await page.getByRole('dialog').getByRole('button', { name: 'Abandon campaign' }).tap();
  await balboo.waitFor();
  assert.equal((await saved()).run, null);
  assert.equal((await saved()).army.credits, balance);
  await confirm(balboo);
  await button('Abandon campaign').waitFor();
  const restarted = (await saved()).run;
  assert.notEqual(restarted.id, firstBalbooRun.id);
  assert.equal(restarted.campaignId, firstBalbooRun.campaignId);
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
    const planet = page.getByRole('button', { name: 'Vesper Prime, Available' });
    await planet.focus(); await page.keyboard.press('Enter');
    await page.getByText('Select this planet again to begin the campaign.').waitFor();
    const navigation = await page.getByRole('navigation', { name: 'Ship stations' }).boundingBox();
    assert.ok(navigation.y + navigation.height <= viewport.height);
    await ctx.close();
  }
  console.log('Campaign browser smoke passed at 412×915, 320×568 and 915×412.');
} finally { await browser.close(); }
