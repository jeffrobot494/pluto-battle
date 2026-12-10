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

// The ship menu (src/menu-ship-frontend.ts) is what players see; automated browsers opt in with ?frontend=ship.
const shipUrl = value => { const url = new URL(value); url.searchParams.set('frontend', 'ship'); return url.href; };
/** Ship menu helpers for a page or an iframe's frame locator. */
const shipMenu = game => {
  const button = (name, exact = true) => game.getByRole('button', { name, exact });
  const heading = name => game.getByRole('heading', { name, exact: true });
  const planet = id => game.locator(`[data-campaign="${id}"]`);
  const planetStatus = id => game.locator('.ship-campaign').filter({ has: planet(id) }).locator('header > span');
  const chosenMission = id => game.locator(`[data-mission="${id}"][aria-pressed="true"]`);
  return {
    button, heading, planet, planetStatus, chosenMission,
    balance: () => game.locator('.ship-money').textContent(),
    /** The title's Start flies into C&C, where the main menu shows. */
    async enter() { await button('Start').click(); await button('Attack').waitFor({ timeout: 30000 }); },
    /** The menu bar's Back (Settings, Armory, planets and missions all have one). */
    back: () => game.locator('.ship-menu-ui [data-back]').click(),
    /** C&C → Settings → Combat simulator. */
    async simulator() { await button('Settings').click(); await button('Combat simulator').click(); await button('Start simulation').waitFor(); },
  };
};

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
  // A placed group's remove X is a 44 px touch target just above the spot, so Chromium's touch adjustment snaps a
  // second finger tap there onto the X. Repeat placements at one point are clicked instead, which hit the ground.
  const tapAgain = point => page.mouse.click(point.x, point.y);
  // The ship menu's dark cover hides a battle until it has drawn; it takes taps while it is up.
  const uncovered = () => page.waitForFunction(() => !document.querySelector('.ship-cover[data-on]'));
  /** Choose a mission on the open planet, then fight it live. */
  const launchLive = async level => {
    await page.locator(`[data-mission="${level.id}"]`).click();
    await menu.chosenMission(level.id).waitFor();
    await page.locator('[data-launch="live"]').click();
    await page.waitForFunction(() => window.__mission?.deploying);
    await uncovered();
  };
  const win = async (aim = false, spawn = first.zones[0]) => {
    await page.waitForFunction(() => window.__mission?.deploying);
    await uncovered();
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
      await page.locator('#battle-app [data-back]').tap();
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
  /** Back out of the simulator to the Settings screen it was opened from, then to C&C. */
  const leaveSimulator = async () => {
    await button('Back to menu').tap();
    await heading('Settings').waitFor();
    await menu.back();
    await button('Attack').waitFor();
  };

  await page.goto(shipUrl(process.env.BATTLE_URL ?? origin + prefix));
  await button('Start').waitFor({ timeout: 60000 });
  await menu.enter();
  await button('Armory').tap();
  await heading('Armory').waitFor();
  assert.equal(await menu.balance(), '100 cr');
  // The Armory has no campaign gate, and nothing bought persists across a reload: 100 cr buys Smokescreen.
  assert.equal(await button(/Unlock Smokescreen/, false).isEnabled(), true);
  await menu.back();
  await button('Attack').tap();
  await heading('Choose a planet').waitFor();
  // The stale version 1 save is replaced by a fresh campaign: every planet starts Available.
  assert.equal(await menu.planetStatus(primary.id).textContent(), 'Available');
  assert.equal(await menu.planetStatus(secondary.id).textContent(), 'Available');
  await menu.planet(primary.id).tap();
  await heading(primary.name).waitFor();
  // Back from a planet's missions reaches the planet list, then C&C.
  await menu.back();
  await heading('Choose a planet').waitFor();
  await menu.back();
  await button('Armory').tap();
  assert.equal(await button(/Unlock Smokescreen/, false).isEnabled(), true, 'Opening a planet does not gate the Armory.');
  await menu.back();
  // Simulator restores the menu and cannot apply locked loadouts, commands or hotkeys.
  await menu.simulator();
  assert.equal(await page.evaluate(() => window.__battle.sim.tick), 0);
  await page.getByRole('button', { name: 'Battle tuning' }).tap();
  await page.locator('#tuning-panel').waitFor();
  await page.getByRole('button', { name: 'Battle tuning' }).tap();
  await page.keyboard.press('1');
  assert.equal(await page.evaluate(() => window.__battle.upgrade), null);
  assert.deepEqual(await page.evaluate(() => window.__battle.sim.equipment.map(side => side.sniper)), [0, 0]);
  await button('Start simulation').tap();
  await page.waitForFunction(() => window.__battle.sim.tick > 1);
  await leaveSimulator();
  await button('Armory').tap();
  await heading('Armory').waitFor();
  assert.equal(await menu.balance(), '100 cr');
  await menu.back();
  // Attack opens the planet list; the planet opens its missions with the first playable one already chosen.
  await button('Attack').tap();
  await menu.planet(primary.id).tap();
  await menu.chosenMission(first.id).waitFor();
  assert.equal(await page.locator('[data-launch="simulate"]').isVisible(), true);
  await page.locator('[data-launch="live"]').tap();
  await page.waitForFunction(() => window.__mission?.deploying);
  await uncovered();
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
  await page.getByRole('dialog').getByRole('button', { name: 'Return to menu' }).tap();
  await launchLive(first);
  await page.locator('[data-deploy]:enabled').waitFor();
  assert.equal(await page.evaluate(() => window.__mission.sim.alive[0]), 10, 'Resuming keeps committed soldiers.');
  await button('Clear All').tap();
  await assertSceneOnly();
  await page.locator('.deploy-panel').waitFor({ state: 'hidden' });
  await win();
  const overlay = page.locator('.mission-result');
  /**
   * A3: minimize hides the card and its scrim behind one labeled restore control, lets the camera move over the final
   * battlefield (no buying: the equipment bar stays hidden and pause stays off), and restore (the button or Back)
   * brings back the same card, sections and scroll. Nothing is accepted, retried, navigated to or granted.
   */
  const minimizeAndRestore = async ({ card, minimize, restore, name, keep, scrolls = false }) => {
    const sections = () => card.evaluate(node => [...node.querySelectorAll('details')].map(details => details.open));
    const snapshot = () => page.evaluate(() => ({ url: location.href, result: window.__mission.result?.outcome, sim: window.__mission.sim.result, credits: document.querySelector('.mission-hud')?.textContent,
      cards: document.querySelectorAll('.mission-result > .campaign-page').length, text: document.querySelector('.mission-result > .campaign-page').textContent }));
    await card.evaluate(node => { node.scrollTop = node.scrollHeight; });
    const open = await sections(), scroll = await card.evaluate(node => node.scrollTop), before = await snapshot();
    if (scrolls) assert.ok(scroll > 0, `The ${name} card is scrolled before minimizing.`);
    await card.getByRole('button', { name: minimize, exact: true }).tap();
    const restoreButton = page.getByRole('button', { name: restore, exact: true });
    await restoreButton.waitFor();
    assert.equal(await card.isVisible(), false, `The minimized ${name} card is hidden.`);
    assert.equal(await overlay.evaluate(node => [getComputedStyle(node).backgroundImage, getComputedStyle(node).pointerEvents].join()), 'none,none', `The minimized ${name} drops its scrim and lets the battlefield take input.`);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.restore), '', 'Focus moves to the restore control.');
    const restoreBox = await restoreButton.boundingBox();
    assert.ok(restoreBox.height >= 44 && restoreBox.y + restoreBox.height <= 915, `The restore control is a touch target on screen: ${JSON.stringify(restoreBox)}`);
    assert.equal(await page.locator('.mission-equipment').isVisible(), false, 'No equipment can be bought on the final battlefield.');
    assert.equal(await page.locator('.mission-hud [data-pause], .mission-hud .mission-pause').evaluateAll(items => items.every(item => item.disabled || item.hidden)), true, 'Pause cannot resume combat.');
    await page.screenshot({ path: `artifacts/campaign-${name}-minimized.png` });
    const camera = () => page.evaluate(() => window.__mission.renderer.camera.position.toArray().map(value => value.toFixed(3)).join());
    const field = await page.locator('#viewport canvas').boundingBox(), from = await camera();
    await page.mouse.move(field.x + field.width / 2, field.y + field.height * .6);
    for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 240); await page.waitForTimeout(60); }
    await page.waitForFunction(from => window.__mission.renderer.camera.position.toArray().map(value => value.toFixed(3)).join() !== from, from, { timeout: 5000 });
    assert.notEqual(await camera(), from, 'The camera can inspect the battlefield behind a minimized card.');
    await page.touchscreen.tap(field.x + field.width / 2, field.y + field.height * .6);
    assert.deepEqual(await snapshot(), before, `Minimizing the ${name} changes nothing behind it.`);
    // Back restores a minimized card instead of leaving it.
    await page.keyboard.press('Escape');
    await card.waitFor();
    assert.equal(await restoreButton.isVisible(), false);
    await card.getByRole('button', { name: minimize, exact: true }).tap();
    await restoreButton.tap();
    await card.waitFor();
    assert.deepEqual(await sections(), open, `Restore keeps the ${name}'s open sections.`);
    assert.equal(await card.evaluate(node => node.scrollTop), scroll, `Restore keeps the ${name}'s scroll.`);
    assert.equal(await keep(), true);
    assert.deepEqual(await snapshot(), before, `Restoring the ${name} changes nothing.`);
    await page.screenshot({ path: `artifacts/campaign-${name}-restored.png` });
  };
  const report = overlay.locator('.report-page');
  const creditSummary = report.locator('summary').filter({ hasText: /^Credits \d[\d,]* cr remaining$/ });
  const soldierSummary = report.locator('summary').filter({ hasText: /^Soldiers \d[\d,]* remaining$/ });
  const startingBalance = report.getByText('Starting balance', { exact: true });
  const equipment = report.getByRole('heading', { name: 'Equipment', exact: true });
  assert.equal(await button('Menu').count(), 0);
  // Like the campaign victory: a light vignette over the battlefield and one hologram panel; nothing inside it is filled.
  const assertTransparent = async () => {
    const [vignette, panel, ...layers] = await overlay.evaluate(node => [
      getComputedStyle(node).backgroundImage, getComputedStyle(node.querySelector('.report-page')).backgroundColor,
      ...[...node.querySelectorAll('.report-section, .report-details')].map(layer => getComputedStyle(layer).backgroundColor)]);
    assert.match(vignette, /radial-gradient/, 'The results overlay is a vignette.');
    assert.notEqual(panel, 'rgba(0, 0, 0, 0)', 'The report is a hologram panel.');
    assert.ok(layers.every(color => color === 'rgba(0, 0, 0, 0)'), `Report sections should be transparent: ${layers.join(', ')}`);
  };
  await assertTransparent();
  // Kills, Plutonian deaths and the signed credit change are readable with both sections collapsed.
  for (const label of ['Kills', 'Plutonian deaths', 'Credit change']) assert.equal(await report.locator('.report-stats dt').getByText(label, { exact: true }).isVisible(), true, `${label} is always visible`);
  assert.match(await report.locator('[data-stat="credits"] dd').textContent(), /^([+−]\d[\d,]*|0) cr$/);
  // A3: the card sits at the top of the safe area, leaving the final battlefield visible below it.
  const cardBox = await report.boundingBox();
  assert.ok(cardBox.y <= 24 && cardBox.y + cardBox.height < 915 - 200, `The collapsed results sit at the top: ${JSON.stringify(cardBox)}`);
  await page.screenshot({ path: 'artifacts/campaign-report.png' });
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
  // The equipment table's Kills column stays inside the card on portrait phones (A2).
  const gearTable = report.locator('table.report-gear');
  assert.equal(await gearTable.locator('thead th').last().textContent(), 'Kills');
  assert.equal(await gearTable.locator('thead th').last().isVisible(), true);
  for (const width of [412, 360, 320]) {
    await page.setViewportSize({ width, height: 915 });
    const box = await gearTable.evaluate(table => ({ overflow: table.scrollWidth - table.parentElement.clientWidth, right: table.getBoundingClientRect().right, view: innerWidth }));
    assert.ok(box.overflow <= .5 && box.right <= box.view + .5, `The equipment table fits a ${width} px portrait phone: ${JSON.stringify(box)}`);
    if (width === 320) { await gearTable.scrollIntoViewIfNeeded(); await page.screenshot({ path: 'artifacts/campaign-report-equipment.png' }); }
  }
  await page.setViewportSize({ width: 412, height: 915 });
  await page.screenshot({ path: 'artifacts/campaign-report-expanded.png' });
  // With the long Soldier report open, the card scrolls inside the safe area; minimize keeps that scroll.
  await report.locator('.report-roster > summary').tap();
  await minimizeAndRestore({ card: report, minimize: 'Minimize results', restore: 'Show results', name: 'report', keep: () => button('Continue').isEnabled(), scrolls: true });
  await report.locator('.report-roster > summary').tap();
  await report.evaluate(node => { node.scrollTop = 0; });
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
  // Back from the post-mission Armory reaches that planet's missions, with the unwon finale chosen; Back again lists the planets.
  await menu.back();
  await menu.chosenMission(finale.id).waitFor();
  await menu.back();
  await heading('Choose a planet').waitFor();
  assert.equal(await menu.planetStatus(primary.id).textContent(), 'In progress');
  await menu.planet(primary.id).tap();
  await launchLive(finale);
  await win(true, finale.spawn);
  /*
   * A4: newly unlocked equipment gets one brief sheen. Motion is allowed for this victory; every victory card render and
   * sheen animation event is logged, so the sweep is shown to play exactly once, resume (never restart) across re-renders,
   * skip the credit award, and stay gone after minimize/restore and reduced-motion toggles.
   */
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => {
    const log = window.__sheenLog = { renders: [], events: [] };
    for (const type of ['animationstart', 'animationend', 'animationcancel']) document.addEventListener(type, event => {
      if (event.animationName === 'equipment-sheen') log.events.push({ type, t: performance.now(), pseudo: event.pseudoElement });
    }, true);
    new MutationObserver(records => { for (const record of records) for (const node of record.addedNodes) if (node.classList?.contains('victory-page')) {
      const unlock = node.querySelector('.campaign-unlock');
      log.renders.push({ t: performance.now(), sheen: unlock?.classList.contains('equipment-sheen') ?? false, delay: unlock?.style.getPropertyValue('--sheen-delay') ?? '',
        others: node.querySelectorAll('.equipment-sheen:not(.campaign-unlock)').length });
    } }).observe(document.body, { childList: true, subtree: true });
  });
  await button('Accept victory').tap();
  await heading('Campaign victory').waitFor();
  const unlock = page.locator('.mission-result > .victory-page .campaign-unlock');
  assert.equal(await unlock.getByRole('heading', { name: 'Equipment unlocked', exact: true }).isVisible(), true);
  assert.equal(await unlock.getAttribute('data-new-equipment'), String(primary.rewards.length), 'Every reward is new to this army.');
  // Mid-sheen frames: the band passes behind the reward text (artifacts/campaign-victory-sheen-*.png).
  for (const [i, at] of [450, 750, 1050].entries()) {
    await page.waitForFunction(at => performance.now() - window.__sheenLog.renders[0].t >= at, at);
    await unlock.screenshot({ path: `artifacts/campaign-victory-sheen-${i + 1}.png` });
    if (i === 1) await page.screenshot({ path: 'artifacts/campaign-victory-sheen.png' });
  }
  await page.waitForFunction(() => window.__sheenLog.events.some(event => event.type === 'animationend'), null, { timeout: 5000 });
  const sheen = await page.evaluate(() => window.__sheenLog);
  assert.ok(sheen.renders.length >= 1 && sheen.renders[0].sheen, `The first victory render starts the sheen: ${JSON.stringify(sheen)}`);
  assert.ok(sheen.renders.every(render => render.others === 0), 'Only the equipment award sheens (not credits).');
  const delays = sheen.renders.filter(render => render.sheen).map(render => parseInt(render.delay));
  assert.ok(delays.every((delay, i) => i === 0 || delay <= delays[i - 1]), `Re-renders resume the sweep instead of restarting it: ${delays}`);
  assert.equal(sheen.events.filter(event => event.type === 'animationend').length, 1, `The sheen finishes exactly once: ${JSON.stringify(sheen.events)}`);
  assert.equal(await unlock.evaluate(node => node.classList.contains('equipment-sheen')), false, 'The finished sheen is removed.');
  // Each unlocked item shows its equipment icon, as on the campaign selection card.
  assert.equal(await page.locator('.campaign-award .campaign-reward strong svg').count(), primary.rewards.length);
  await page.screenshot({ path: 'artifacts/campaign-victory.png' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await minimizeAndRestore({ card: page.locator('.mission-result > .victory-page'), minimize: 'Minimize campaign victory', restore: 'Show victory', name: 'victory', keep: () => button('Return to Ship').isEnabled() });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({ starts: window.__sheenLog.events.filter(event => event.type === 'animationstart').length, renders: window.__sheenLog.renders.slice(),
    running: document.getAnimations().filter(animation => animation.animationName === 'equipment-sheen').length, classed: document.querySelectorAll('.equipment-sheen').length }));
  assert.deepEqual([after.starts, after.running, after.classed], [sheen.events.filter(event => event.type === 'animationstart').length, 0, 0], 'Minimize, restore and motion-setting changes never replay the sheen.');
  assert.ok(after.renders.slice(sheen.renders.length).every(render => !render.sheen), 'Later re-renders of this victory never sheen.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button('Return to Ship').tap();
  await heading('Choose a planet').waitFor();
  assert.equal(await menu.planetStatus(primary.id).textContent(), 'Completed');
  await menu.back();
  await menu.simulator();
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
  await leaveSimulator();
  await button('Armory').tap();
  await heading('Armory').waitFor();
  const balance = await menu.balance();
  await menu.back();
  await button('Attack').tap();
  // Missions are picked freely from any campaign: another planet opens with nothing to start or abandon.
  assert.equal(await menu.planetStatus(secondary.id).textContent(), 'Available');
  await menu.planet(secondary.id).tap();
  await menu.chosenMission(secondary.levels[0]).waitFor();
  await menu.back();
  await menu.back();
  await button('Armory').tap();
  await heading('Armory').waitFor();
  assert.equal(await menu.balance(), balance);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), saveKey), staleSave);
  await page.reload();
  await button('Start').waitFor({ timeout: 60000 });
  await menu.enter();
  await button('Armory').tap();
  await heading('Armory').waitFor();
  assert.equal(await menu.balance(), '100 cr');
  // The Armory has no campaign gate, and nothing bought persists across a reload: 100 cr buys Smokescreen.
  assert.equal(await button(/Unlock Smokescreen/, false).isEnabled(), true);
  await menu.back();
  await button('Attack').tap();
  assert.equal(await menu.planetStatus(primary.id).textContent(), 'Available');
  assert.equal(await menu.planetStatus(secondary.id).textContent(), 'Available');
  assert.deepEqual(errors, []);
  await ctx.close();

  // Phone sizes: a small phone upright and a common Android phone turned sideways.
  for (const viewport of [{ width: 320, height: 568 }, { width: 915, height: 412 }]) {
    const ctx = await context({ viewport, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const { button, heading, planet } = shipMenu(page);
    const inside = (box, message) => assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + .5 && box.y >= 0 && box.y + box.height <= viewport.height + .5,
      `${message} at ${viewport.width}×${viewport.height}`);
    await page.goto(shipUrl(process.env.BATTLE_URL ?? origin + prefix));
    const start = button('Start');
    await start.waitFor({ timeout: 60000 });
    inside(await start.boundingBox(), 'Start is on screen');
    await start.focus(); await page.keyboard.press('Enter');
    await button('Attack').waitFor({ timeout: 30000 });
    const controls = await page.locator('.ship-main-menu button').evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
    assert.equal(controls.length, 4);
    for (const [i, box] of controls.entries()) {
      assert.ok(box.width >= 48 && box.height >= 48, 'Main menu buttons are large touch targets.');
      inside(box, 'Main menu buttons are on screen');
      if (i) assert.ok(controls[i - 1].bottom <= box.top, 'Main menu buttons should not overlap.');
    }
    await button('Armory').focus(); await page.keyboard.press('Enter');
    await heading('Armory').waitFor();
    inside(await page.locator('.ship-continue').boundingBox(), 'The Armory Continue button stays on screen');
    await page.locator('.ship-menu-ui [data-back]').focus(); await page.keyboard.press('Enter');
    await button('Attack').focus(); await page.keyboard.press('Enter');
    await heading('Choose a planet').waitFor();
    await planet(primary.id).focus(); await page.keyboard.press('Enter');
    await heading(primary.name).waitFor();
    inside(await page.locator('.ship-menu-ui [data-back]').boundingBox(), 'Back is on screen');
    inside(await page.locator('.ship-menu .ship-panel').boundingBox(), 'The mission panel fits the screen');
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
    const heading = menu.heading('Choose a planet');
    const campaign = game.getByRole('heading', { name: primary.name, exact: true, level: 1 });
    const openPlanet = async () => {
      await menu.button('Start').waitFor({ timeout: 60000 });
      await menu.button('Start').press('Enter');
      await menu.button('Attack').waitFor({ timeout: 30000 });
      await menu.button('Attack').press('Enter');
      await heading.waitFor();
      await menu.planet(primary.id).press('Enter');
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
    await menu.back(); await menu.button('Settings').waitFor();
    await menu.button('Settings').press('Enter');
    await menu.button('Combat simulator').press('Enter');
    await menu.button('Start simulation').waitFor();
    assert.equal(await paddingTop('.simulator-shell'), '0px');
    await menu.button('Back to menu').press('Enter');
    await menu.heading('Settings').waitFor();
    await menu.back();
    await menu.button('Attack').press('Enter');
    await menu.planet(primary.id).press('Enter');
    await menu.chosenMission(first.id).waitFor();
    await game.locator('[data-launch="live"]').press('Enter');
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
