import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';

const outDir = resolve('artifacts/touch-controls-editor');
await build({ configFile: 'vite.editor.config.ts', mode: 'browser-test', build: { outDir, emptyOutDir: true, target: 'es2022' } });
const [library, settings] = await Promise.all(['library', 'game-settings'].map(name => readFile(`content/${name}.json`, 'utf8').then(JSON.parse)));
delete settings.touchControlStyles;
delete settings.justTapAbilities;
settings.touchControlStyle = 'tap-to-hold'; // Start with a single style saved by an older editor.
const level = library.levels[0];
level.spawnMode = 'free';
level.groups = [{ ...level.groups[0], count: 8, position: { x: 10, z: 10 } }];
level.spawnMargin = 0;
level.testArmy.count = 100;
level.testArmy.credits = 500;
level.testArmy.trucks = 0;
level.testArmy.equipment.sniper = 0;
const files = { library, 'game-settings': settings, 'tuning-defaults': {} };

const browser = await launchBattleBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const origin = 'http://touch-controls.test';
  const serveEditor = async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.startsWith('/api/')) return route.fulfill({ path: resolve(outDir, `.${path === '/' ? '/index.html' : path}`) });
    const key = path.slice(5);
    if (request.method() !== 'PUT') return route.fulfill({ json: files[key] });
    files[key] = request.postDataJSON();
    return route.fulfill({ status: 204 });
  };
  await context.route(`${origin}/**`, serveEditor);

  const settingsButton = page.getByRole('button', { name: 'Game settings', exact: true });
  const mobileStyle = page.getByLabel('Mobile control style');
  const desktopStyle = page.getByLabel('Desktop control style');
  const place = page.locator('[data-deploy]');
  const cancel = page.getByRole('button', { name: 'Cancel zone' });
  const remaining = page.locator('[data-remaining]');
  const count = page.locator('[data-zone-count]');
  const cue = page.locator('.scale-zone-cue');
  const arrows = cue.locator('.scale-zone-arrow i').first();
  const grips = cue.locator('.scale-zone-grip').first();
  const confirm = page.getByRole('button', { name: /Tap to place/ });
  const state = name => cue.and(page.locator(`[data-scale-state="${name}"]`));
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const camera = () => page.evaluate(() => window.__mission.renderer.camera.position.toArray());
  const pinch = async (point, from, to, during) => {
    const fingers = distance => [-1, 1].map((side, id) => ({ id, x: point.x + side * distance / 2, y: point.y }));
    await touch('touchStart', fingers(from));
    await touch('touchMove', fingers(to));
    await during?.();
    await touch('touchEnd', []);
  };
  async function openMission(page) {
    await page.locator('[data-action=show-levels]').click();
    await page.locator('[data-action=test-level]').click();
    // Playtests open the game's deploy screen; its Deploy button appears once soldiers are placed.
    await page.waitForFunction(() => window.__mission?.deploying);
    await page.locator('[data-remaining]').waitFor();
    // Find an open spot with enough nearby walkable ground to exercise changes in capacity.
    return page.evaluate(() => {
      const { renderer, sim } = window.__mission;
      const field = renderer.webgl.domElement.getBoundingClientRect();
      const nav = sim.navigation;
      for (let y = field.top + field.height * .35; y < field.bottom - 40; y += 14) {
        for (let x = field.left + 138; x < field.right - 138; x += 14) {
          const at = renderer.pickGround(x, y, sim);
          if (!at || Math.abs(at.x) > sim.grid.halfWidth - 5 || Math.abs(at.z) > sim.grid.halfDepth - 5
            || Math.hypot(at.x + sim.grid.halfWidth * .8, at.z + sim.grid.halfDepth * .8) < 14) continue;
          let small = 0, large = 0;
          for (let i = 0; i < nav.regions.length; i++) {
            if (nav.regions[i] < 0) continue;
            const distance = Math.hypot(at.x - nav.x(i), at.z - nav.z(i));
            if (distance <= .8) small++;
            if (distance <= 3.2) large++;
          }
          if (small > 0 && small <= 5 && large >= 12) return { x, y };
        }
      }
      throw new Error('No open test ground in the camera view.');
    });
  }

  async function checkBattlePause(view, mobile) {
    const pause = view.locator('[data-pause]'), menu = view.locator('[data-back]');
    const dialog = view.getByRole('dialog', { name: 'Battle menu' });
    const field = view.locator('#viewport');
    assert.equal(await menu.isVisible(), false, 'Menu is hidden while the battle runs');
    const before = await field.boundingBox();
    await pause.click();
    assert.equal(await pause.getAttribute('aria-label'), 'Resume battle');
    assert.equal(await pause.textContent(), '', 'pause uses only an icon');
    assert.equal(await dialog.isVisible(), false, 'pausing does not open a modal');
    assert.equal(await menu.isVisible(), true);
    assert.deepEqual(await field.boundingBox(), before, 'pausing keeps the battlefield framing stable');
    const tick = await view.evaluate(() => window.__mission.sim.tick);
    const layout = await view.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
      return { pause: rect('[data-pause]'), equipment: rect('.mission-equipment'), field: rect('#viewport'), menu: rect('[data-back]'),
        background: getComputedStyle(document.querySelector('.mission-equipment-panel')).backgroundColor };
    });
    assert.equal(layout.background, 'rgba(0, 0, 0, 0)', 'equipment backing is transparent');
    assert.ok(layout.pause.x + layout.pause.width <= layout.equipment.x, 'pause sits bottom-left, clear of the bottom-right equipment');
    assert.ok(layout.pause.x + layout.pause.width < layout.field.width / 2 && layout.pause.y > layout.field.y + layout.field.height / 2, 'pause sits bottom-left');
    assert.ok(layout.equipment.y + layout.equipment.height <= layout.field.y + layout.field.height, 'battlefield extends behind equipment');
    assert.ok(layout.menu.x + layout.menu.width < layout.field.width / 2 && layout.menu.y < layout.field.y + layout.field.height / 2, 'Menu sits at the top left, leaving the top right to the audio button');
    const cameraState = () => view.evaluate(() => ({ position: window.__mission.renderer.camera.position.toArray(), target: window.__mission.renderer.controls.target.toArray() }));
    const start = await cameraState();
    const x = before.x + before.width * .4, y = before.y + before.height * .4;
    if (mobile) {
      const session = await view.context().newCDPSession(view);
      const touch = (type, points) => session.send('Input.dispatchTouchEvent', { type, touchPoints: points });
      await touch('touchStart', [{ x, y, id: 0 }]);
      await view.waitForTimeout(400);
      await touch('touchMove', [{ x: x + 40, y: y + 30, id: 0 }]);
      await touch('touchEnd', []);
      assert.notDeepEqual((await cameraState()).target, start.target, 'touch panning works after a paused hold');
      const panned = await cameraState();
      const fingers = distance => [-1, 1].map((side, id) => ({ id, x: x + side * distance / 2, y }));
      await touch('touchStart', fingers(50));
      await touch('touchMove', fingers(100));
      await touch('touchEnd', []);
      assert.notDeepEqual((await cameraState()).position, panned.position, 'pinch zoom works while paused');
      await session.detach();
    } else {
      await view.mouse.move(x, y); await view.mouse.down();
      await view.waitForTimeout(400);
      await view.mouse.move(x + 50, y + 30, { steps: 5 }); await view.mouse.up();
      assert.notDeepEqual((await cameraState()).target, start.target, 'mouse panning works after a paused hold');
      const panned = await cameraState();
      await view.mouse.wheel(0, -160);
      await view.waitForTimeout(150);
      assert.notDeepEqual((await cameraState()).position, panned.position, 'wheel zoom works while paused');
      const zoomed = await cameraState();
      await view.mouse.down({ button: 'right' });
      await view.mouse.move(x + 90, y + 50, { steps: 5 });
      await view.mouse.up({ button: 'right' });
      assert.notDeepEqual((await cameraState()).position, zoomed.position, 'camera rotation works while paused');
    }
    assert.equal(await view.evaluate(() => window.__mission.sim.tick), tick, 'camera input does not advance the battle');
    await view.screenshot({ path: `artifacts/battle-paused-${mobile ? 'phone' : 'desktop'}.png` });
    if (!mobile) {
      const originalSize = view.viewportSize();
      await view.setViewportSize({ width: 568, height: 320 });
      const pauseBox = await pause.boundingBox(), abilities = await view.locator('.mission-abilities').boundingBox();
      assert.ok(abilities.y + abilities.height <= pauseBox.y || pauseBox.x + pauseBox.width <= abilities.x, 'landscape abilities stay clear of the pause button');
      await view.screenshot({ path: 'artifacts/battle-paused-landscape.png' });
      await view.setViewportSize(originalSize);
    }
    await menu.click();
    assert.equal(await dialog.isVisible(), true);
    assert.equal(await dialog.locator('[data-leave]').isVisible(), true, 'Menu includes the quit action');
    await dialog.locator('[data-resume]').click();
    await menu.waitFor({ state: 'hidden', timeout: 2000 }); // resuming happens on the dialog's close event, a task later
    await view.waitForFunction(tick => window.__mission.sim.tick > tick, tick);
    await pause.click();
    await view.keyboard.press('Escape');
    assert.equal(await dialog.isVisible(), true, 'Escape still opens the menu');
    await view.keyboard.press('Escape');
    assert.equal(await dialog.isVisible(), false);
    // The dialog's close event, which resumes the battle, fires in a later task.
    await view.waitForFunction(() => document.querySelector('[data-pause]').getAttribute('aria-label') === 'Pause battle', null, { timeout: 2000 });
    await pause.click();
    await pause.click();
    assert.equal(await menu.isVisible(), false, 'the play icon resumes without opening the menu');
    await view.keyboard.press('c');
  }

  await page.goto(origin);
  await settingsButton.tap();
  assert.equal(await mobileStyle.inputValue(), 'tap-to-hold');
  assert.equal(await desktopStyle.inputValue(), 'tap-to-hold');
  // Deployment is tap-to-place in every control style, exactly as players see it: a tap places a group, a hold draws no zone.
  let point = await openMission(page);
  let original = await remaining.textContent();
  await touch('touchStart', [{ ...point, id: 0 }]);
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.__mission.renderer.zoneFill.visible), false, 'holding draws no deployment zone');
  await touch('touchCancel', []);
  assert.equal(await remaining.textContent(), original);
  await page.touchscreen.tap(point.x, point.y);
  await page.waitForFunction(previous => document.querySelector('[data-remaining]').textContent !== previous, original);
  assert.equal(await cancel.isVisible(), false);
  await page.locator('[data-deploy-back]').tap();

  await settingsButton.tap();
  await mobileStyle.selectOption('tap-to-scale');
  await page.locator('[data-action=save]').tap();
  await page.waitForFunction(() => document.querySelector('[data-editor-status]').textContent === 'Saved.');
  assert.deepEqual(files['game-settings'].touchControlStyles, { mobile: 'tap-to-scale', desktop: 'tap-to-hold' });
  await page.reload();
  await settingsButton.tap();
  assert.equal(await mobileStyle.inputValue(), 'tap-to-scale');
  assert.equal(await desktopStyle.inputValue(), 'tap-to-hold');
  point = await openMission(page);
  original = await remaining.textContent();
  await page.touchscreen.tap(point.x, point.y);
  await page.waitForFunction(previous => document.querySelector('[data-remaining]').textContent !== previous, original);
  assert.equal(await cue.isVisible(), false, 'Tap to Scale does not size deployment groups');
  await place.tap();
  await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
  // Tap to Scale sizes an ability's zone: the drop pod's zone and its soldier count.
  await page.locator('[data-upgrade=reinforce]').tap();
  const status = page.locator('#upgrade-status');
  assert.equal(await status.count(), 0, 'selecting an ability leaves the battlefield clear');
  const view = await camera();
  await page.touchscreen.tap(point.x, point.y);
  await count.waitFor();
  assert.match(await page.locator('[data-scale-quote]').textContent(), /\d+ cr/);
  await state('initial').waitFor({ state: 'attached' });
  assert.equal(await arrows.isVisible(), true);
  assert.equal(await confirm.isVisible(), false);
  const initial = parseInt(await count.textContent());
  await pinch(point, 36, 144, async () => {
    await state('scaling').waitFor({ state: 'attached' });
    assert.equal(await grips.isVisible(), true);
    assert.equal(await arrows.isVisible(), false);
    assert.equal(await confirm.isVisible(), false);
  });
  await state('ready').waitFor({ state: 'attached' });
  assert.equal(await confirm.isVisible(), true);
  assert.equal(await grips.isVisible(), false);
  const larger = parseInt(await count.textContent());
  assert.ok(larger > initial, 'spreading fingers increases the troop count');
  await pinch(point, 144, 36);
  await page.waitForFunction(value => parseInt(document.querySelector('[data-zone-count]').textContent) === value, initial);
  assert.equal(parseInt(await count.textContent()), initial);
  await page.mouse.move(point.x, point.y);
  // A drop pod carries few soldiers per square unit, so the wheel spins twice to add one.
  await page.mouse.wheel(0, -350); await page.mouse.wheel(0, -350);
  await page.waitForFunction(small => parseInt(document.querySelector('[data-zone-count]').textContent) > small, initial);
  assert.deepEqual(await camera(), view, 'resizing does not zoom or pan the camera');
  assert.equal(await page.evaluate(() => window.__mission.sim.abilities.totalCasts), 0, 'the draft stays uncommitted through both pinches');
  await cancel.tap();
  await count.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.__mission.sim.abilities.totalCasts), 0);

  await page.touchscreen.tap(point.x, point.y);
  await cancel.waitFor();
  await page.touchscreen.tap(point.x - 100, point.y);
  assert.equal(await cancel.isVisible(), true, 'a tap outside the circle leaves it open');
  const smallDrop = parseInt(await count.textContent());
  await pinch(point, 30, 150);
  await page.waitForFunction(small => parseInt(document.querySelector('[data-zone-count]').textContent) > small, smallDrop);
  await confirm.waitFor();
  assert.equal(await page.evaluate(() => window.__mission.sim.abilities.totalCasts), 0);
  const button = await confirm.boundingBox();
  await page.touchscreen.tap(button.x + button.width * .8, button.y + button.height / 2);
  await cancel.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => window.__mission.sim.abilities.totalCasts === 1);
  assert.equal(await status.count(), 0, 'submitting an ability leaves the battlefield clear');
  await page.waitForFunction(() => window.__mission.sim.abilities.landed.size === 1);
  assert.equal(await status.count(), 0, 'reinforcement arrival leaves the battlefield clear');

  const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await desktop.route(`${origin}/**`, serveEditor);
  const desktopPage = await desktop.newPage();
  desktopPage.on('pageerror', error => errors.push(error.message));
  await desktopPage.goto(origin);
  point = await openMission(desktopPage);
  const desktopRemaining = await desktopPage.locator('[data-remaining]').textContent();
  await desktopPage.mouse.click(point.x, point.y);
  await desktopPage.waitForFunction(previous => document.querySelector('[data-remaining]').textContent !== previous, desktopRemaining);
  assert.equal(await desktopPage.getByRole('button', { name: 'Cancel zone' }).isVisible(), false);

  await desktopPage.locator('[data-deploy]').click();
  await desktopPage.waitForFunction(() => window.__mission && !window.__mission.deploying);
  await checkBattlePause(desktopPage, false);
  const clickSoldier = async () => {
    const at = await desktopPage.evaluate(() => {
      const { renderer, sim } = window.__mission;
      const rect = renderer.webgl.domElement.getBoundingClientRect();
      for (let slot = 0; slot < sim.used; slot++) {
        if (sim.team[slot] !== 0 || sim.hp[slot] <= 0) continue;
        const point = renderer.soldierScreen(sim, slot, .5);
        if (!point) continue;
        const x = rect.left + point.x, y = rect.top + point.y;
        if (x > rect.left && x < rect.right && y > rect.top && y < rect.bottom && renderer.pickSoldier(x, y, sim) >= 0) return { x, y };
      }
      throw new Error('No visible soldier to inspect.');
    });
    await desktopPage.mouse.click(at.x, at.y);
  };
  const inspection = desktopPage.locator('#soldier-card');
  await clickSoldier();
  assert.equal(await inspection.isVisible(), true);
  await desktopPage.locator('[data-upgrade=sniper]').click();
  assert.equal(await inspection.isVisible(), false, 'arming an upgrade closes the mission inspection');
  await clickSoldier();
  assert.ok(await desktopPage.evaluate(() => window.__mission.sim.totalUpgrades > 0));
  assert.equal(await inspection.isVisible(), false, 'a mission upgrade tap does not inspect soldiers');
  await desktopPage.locator('[data-upgrade=sniper]').click();
  await clickSoldier();
  assert.equal(await inspection.isVisible(), true, 'inspection resumes after toggling off');
  await desktopPage.locator('[data-upgrade=smoke]').click();
  assert.equal(await inspection.isVisible(), false);
  await clickSoldier();
  assert.equal(await inspection.isVisible(), false, 'an active mission ability blocks soldier inspection');

  // Leave a gesture unfinished as the playtest closes, then switch the saved style.
  await desktopPage.mouse.move(point.x, point.y);
  await desktopPage.mouse.down();
  await desktopPage.waitForFunction(() => window.__mission.renderer.zoneFill.visible);
  await desktopPage.locator('[data-pause]').evaluate(button => button.click());
  await desktopPage.locator('[data-back]').evaluate(button => button.click());
  await desktopPage.locator('[data-leave]').evaluate(button => button.click());
  await desktopPage.getByRole('button', { name: 'Game settings', exact: true }).click();
  await desktopPage.getByLabel('Mobile control style').selectOption({ label: 'Just Tap' });
  await desktopPage.getByLabel('Desktop control style').selectOption({ label: 'Just Tap' });
  await desktopPage.getByRole('button', { name: 'Activated abilities', exact: true }).click();
  const abilitySettings = [
    ['Smoke radius (u)', '3.5'], ['Smoke duration (s)', '12.5'],
    ['Reinforcement radius (u)', '4'], ['Reinforcement soldiers', '12'],
  ];
  for (const [label, value] of abilitySettings) {
    const input = desktopPage.getByRole('spinbutton', { name: label, exact: true });
    await input.fill(value);
    await input.press('Tab');
  }
  await desktopPage.locator('[data-action=save]').click();
  await desktopPage.waitForFunction(() => document.querySelector('[data-editor-status]').textContent === 'Saved.');
  assert.deepEqual(files['game-settings'].touchControlStyles, { mobile: 'just-tap', desktop: 'just-tap' });
  assert.deepEqual(files['game-settings'].justTapAbilities, { smokeRadius: 3.5, smokeDuration: 12.5, reinforceRadius: 4, reinforceCount: 12 });

  async function checkJustTap(view, mobile) {
    const tap = ({ x, y }) => mobile ? view.touchscreen.tap(x, y) : view.mouse.click(x, y);
    const position = await openMission(view);
    const allies = () => view.evaluate(() => window.__mission.sim.alive[0]);
    if (mobile) {
      await touch('touchStart', [{ ...position, id: 0 }]);
      await touch('touchCancel', []);
      await pinch(position, 26, 48);
      // Return the camera to the field framing used to find the open spot.
      await view.keyboard.press('c');
    } else {
      await view.mouse.up();
      await view.mouse.move(position.x, position.y);
      await view.mouse.down();
      await view.mouse.move(position.x + 30, position.y, { steps: 3 });
      await view.mouse.up();
      await view.keyboard.press('c');
    }
    assert.equal(await allies(), 0);
    // Each tap places five soldiers. A placed group carries its remove button, so later taps go on open ground nearby
    // (taps that land on rock or a cliff are refused and place no one).
    const offsets = [[0, 0]];
    for (let ring = 1; ring <= 4; ring++) for (let k = 0; k < 8; k++) offsets.push([Math.round(Math.cos(k * Math.PI / 4) * ring * 45), Math.round(Math.sin(k * Math.PI / 4) * ring * 45)]);
    for (const [dx, dy] of offsets) {
      const at = { x: position.x + dx, y: position.y + dy }, before = await allies();
      if (before >= 20) break;
      if (!await view.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', at)) continue;
      await tap(at);
      const placed = await allies() - before;
      assert.ok(placed === 0 || placed === 5, `a Just Tap places five soldiers, not ${placed}`);
    }
    assert.equal(await allies(), 20);
    assert.equal(await view.locator('[data-remaining]').textContent(), '80');
    assert.equal(await view.locator('[data-cancel-zone]').isVisible(), false);
    assert.equal(await view.locator('.scale-zone-cue').count(), 0);
    await view.locator('[data-deploy]').click();
    await view.waitForFunction(() => window.__mission && !window.__mission.deploying);
    await checkBattlePause(view, mobile);

    await view.evaluate(() => {
      const { sim } = window.__mission;
      const queue = sim.queue.bind(sim);
      window.tapCommands = [];
      sim.queue = command => { window.tapCommands.push(command); queue(command); };
    });
    const arm = id => view.locator(`[data-upgrade=${id}]`).click();
    const actions = () => view.evaluate(() => window.tapCommands);
    await arm('sniper');
    await tap(position);
    const equipment = (await actions()).at(-1);
    assert.equal(equipment?.type, 'upgrade');
    assert.equal(equipment.ids.length, 3);
    assert.equal(await view.evaluate(() => window.__mission.sim.totalUpgrades), 3);
    const sniper = view.locator('[data-upgrade=sniper]');
    assert.equal(await sniper.getAttribute('aria-pressed'), 'true');
    await tap(position);
    await tap(position);
    assert.equal(await view.evaluate(() => window.__mission.sim.totalUpgrades), 9, 'successive taps upgrade more soldiers without reselecting');
    assert.equal(await view.locator('#soldier-card').isVisible(), false, 'Just Tap upgrades do not inspect soldiers');
    assert.equal(await sniper.getAttribute('aria-pressed'), 'true');
    await arm('sniper');
    assert.equal(await sniper.getAttribute('aria-pressed'), 'false', 'clicking the selected upgrade turns it off');
    await tap(position);
    assert.equal((await actions()).length, 3, 'an unarmed tap issues no upgrade');
    await arm('sniper');
    await arm('truck');
    assert.equal(await sniper.getAttribute('aria-pressed'), 'false', 'another upgrade replaces the selection');
    await tap(position);
    const vehicle = (await actions()).at(-1);
    assert.equal(vehicle?.type, 'deployVehicleCrew');
    assert.equal(vehicle.ids.length, 3);
    assert.equal(await view.locator('[data-upgrade=truck]').getAttribute('aria-pressed'), 'true');
    assert.equal(await view.locator('[data-upgrade=smoke] small').textContent(), '8 cr');
    const status = view.locator('#upgrade-status');
    await arm('smoke');
    assert.equal(await status.count(), 0, 'selecting a Just Tap ability leaves the battlefield clear');
    await tap(position);
    await view.waitForFunction(() => window.__mission.sim.abilities.totalCasts === 1);
    assert.equal(await status.count(), 0, 'casting a Just Tap ability leaves the battlefield clear');
    const smoke = (await actions()).at(-1);
    assert.equal(smoke.radius, 3.5);
    assert.equal(smoke.strength, 12.5);
    assert.equal(await view.locator('[data-aim]').isVisible(), false);
    assert.equal(await view.locator('#soldier-card').isVisible(), false, 'Just Tap abilities do not inspect soldiers');
    const smokeButton = view.locator('[data-upgrade=smoke]');
    assert.equal(await smokeButton.getAttribute('aria-pressed'), 'true');
    assert.equal(await smokeButton.isEnabled(), true, 'a cooling selected ability can still be toggled off');
    await arm('smoke');
    assert.equal(await smokeButton.getAttribute('aria-pressed'), 'false');
    await arm('reinforce');
    await tap(position);
    await view.waitForFunction(() => window.__mission.sim.abilities.totalCasts === 2);
    const drop = (await actions()).at(-1);
    assert.equal(drop.radius, 4);
    assert.equal(drop.drop.length, 12);
    const commandsBeforeCooldownTap = (await actions()).length;
    await tap(position);
    assert.equal((await actions()).length, commandsBeforeCooldownTap, 'cooldown prevents another cast while the ability remains selected');
    assert.equal(await view.locator('[data-upgrade=reinforce]').getAttribute('aria-pressed'), 'true');
  }

  await checkJustTap(desktopPage, false);
  await page.reload();
  await settingsButton.tap();
  assert.equal(await mobileStyle.inputValue(), 'just-tap');
  await page.getByRole('button', { name: 'Activated abilities', exact: true }).tap();
  for (const [label, value] of abilitySettings) assert.equal(await page.getByRole('spinbutton', { name: label, exact: true }).inputValue(), value);
  await checkJustTap(page, true);
  assert.deepEqual(errors, []);
  console.log('Tap to Scale, Tap to Hold, and Just Tap passed in the Editor playtest.');
} finally {
  await browser.close();
}
