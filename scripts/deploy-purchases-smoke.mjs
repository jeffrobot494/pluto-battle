// Deploy-screen purchases: equipment bought for placed soldiers (floating cost, credit flash, refund when they are
// cleared or the screen is left) and command abilities queued for mission start (marker cancels), all carried into the
// battle as tick-0 commands.
// Screenshots go to the folder given as the first argument (default: test-results/deploy-purchases).
// Run from the repo root: node scripts/deploy-purchases-smoke.mjs [outDir]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import library from '../content/library.json' with { type: 'json' };

const out = process.argv[2] ?? 'test-results/deploy-purchases';
mkdirSync(out, { recursive: true });
const server = await createServer({ server: { host: '127.0.0.1', port: 5187, strictPort: false }, logLevel: 'error' });
await server.listen();
const browser = await launchBattleBrowser();
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await page.addInitScript(() => localStorage.setItem('pluto-battle-controls-mobile-v1', 'tap-to-hold'));
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = name => page.screenshot({ path: `${out}/${name}.png` });
  const tap = name => page.getByRole('button', { name, exact: true }).click();
  const shown = () => page.locator('.deploy-remaining [data-credit-amount]').textContent().then(text => Number(text.replace(/\D/g, '')));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?frontend=ship`);
  await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 60000 });
  await tap('Start');
  await page.getByRole('button', { name: 'Attack' }).waitFor({ timeout: 30000 });
  await page.keyboard.press('Backquote');
  for (const command of ['complete epsilon', 'all']) {
    await page.locator('.pdc input').fill(command);
    await page.locator('.pdc input').press('Enter');
    await page.waitForTimeout(300);
  }
  await page.keyboard.press('Escape');
  await tap('Attack');
  const candidates = page.locator('[data-campaign]:not([disabled])');
  const ids = await candidates.evaluateAll(buttons => buttons.map(button => button.dataset.campaign));
  const id = ids.find(id => library.campaigns.find(item => item.id === id)?.levels.length > 1) ?? ids[0];
  const level = library.levels.find(item => item.id === library.campaigns.find(item => item.id === id).levels[0]);
  const openDeploy = async () => {
    await page.locator('[data-mission]:not([disabled])').first().click();
    await page.locator('[data-launch="live"]').click();
    await page.waitForFunction(() => window.__mission?.deploying, null, { timeout: 60000 });
    await page.waitForTimeout(1500);
  };
  await candidates.and(page.locator(`[data-campaign="${id}"]`)).first().click();
  await page.locator('[data-mission]').first().waitFor();
  await openDeploy();
  const place = async () => {
    for (const dz of [0, -4, 4]) for (const dx of [0, -4, 4]) {
      if (await page.evaluate(() => window.__mission.records.size) >= 10) return;
      const point = await page.evaluate(({ level, dx, dz }) => {
        const { renderer, sim } = window.__mission, spawn = level.zones?.[0] ?? level.spawn;
        const x = ((spawn.x + dx) / 50 - 1) * level.width / 2, z = ((spawn.z + dz) / 50 - 1) * level.length / 2;
        const screen = renderer.worldScreen(x, sim.terrain.heightAt(x, z), z), bounds = renderer.webgl.domElement.getBoundingClientRect();
        return { x: bounds.left + screen.x, y: bounds.top + screen.y };
      }, { level, dx, dz });
      await page.touchscreen.tap(point.x, point.y);
    }
  };
  /** Screen point of the placed soldier nearest the middle of the screen that can still take `weapon`. */
  const soldierPoint = weapon => page.evaluate(weapon => {
    const { renderer, sim, records } = window.__mission, bounds = renderer.webgl.domElement.getBoundingClientRect();
    // Map pins (remove ×, queued orders) sit above soldiers: tap well clear of them (mobile taps snap to nearby buttons).
    const pins = [...document.querySelectorAll('.deploy-labels button, .deploy-orders button')].map(b => b.getBoundingClientRect());
    let best, score = Infinity;
    for (const id of records.keys()) {
      const slot = sim.byId.get(id);
      if (sim.inventory[slot] & 1 << weapon || sim.vehicles.ride[slot] >= 0 || sim.vehicles.paintFor[slot]) continue;
      const p = renderer.worldScreen(sim.x[slot], sim.y[slot] + .5, sim.z[slot]);
      if (!p || pins.some(b => bounds.left + p.x > b.left - 30 && bounds.left + p.x < b.right + 30 && bounds.top + p.y > b.top - 30 && bounds.top + p.y < b.bottom + 30)) continue;
      const d = Math.hypot(p.x - bounds.width / 2, p.y - bounds.height / 2);
      if (p && d < score) { score = d; best = { x: bounds.left + p.x, y: bounds.top + p.y, id }; }
    }
    return best;
  }, weapon);
  const equipped = weapon => page.evaluate(weapon => {
    const { sim, records } = window.__mission;
    return [...records.keys()].filter(id => sim.inventory[sim.byId.get(id)] & 1 << weapon).map(id => records.get(id).id).sort((a, b) => a - b);
  }, weapon);
  const SNIPER = 2, JUMPJETS = 6;

  await place();
  const start = await shown();
  assert.ok(await page.locator('.mission-equipment [data-upgrade="sniper"]').isVisible(), 'Equipment shows on the deploy screen.');
  assert.ok(await page.locator('.mission-abilities [data-upgrade="plasma"]').isVisible(), 'Command abilities show on the deploy screen.');
  await shot('01-deploy-menus');

  // Buy sniper rifles for the soldiers around one placed soldier.
  const before = await equipped(SNIPER);
  await page.locator('[data-upgrade="sniper"]').click();
  const target = await soldierPoint(SNIPER);
  await page.touchscreen.tap(target.x, target.y);
  await page.waitForTimeout(150);
  const bought = (await equipped(SNIPER)).length - before.length;
  assert.ok(bought > 0, 'Tapping a placed soldier buys the item.');
  assert.equal(await page.locator('.credit-float[data-tone="spend"]').count(), bought, 'One floating cost per soldier equipped.');
  assert.equal(await page.locator('.deploy-remaining .mission-credits[data-flash]').count(), 1, 'The credit total flashes.');
  assert.equal(await shown(), start - 30 * bought, 'The cost leaves the shown total at once.');
  await shot('02-bought-snipers');
  await page.waitForTimeout(1300);

  // Clearing the troops refunds what they carried.
  await page.locator('[data-upgrade="sniper"]').click();
  await page.locator('[data-clear-all]').click();
  await page.waitForTimeout(300);
  assert.equal(await shown(), start, 'Clear All refunds the cleared soldiers\' equipment.');
  assert.equal(await page.locator('.credit-float[data-tone="gain"]').count(), 1, 'The refund floats under the total.');
  await shot('03-cleared-refund');

  // Command abilities: queue one for mission start, cancel it from its marker.
  const field = { x: 195, y: 330 };
  const order = page.locator('.deploy-order');
  const full = await shown();
  await page.locator('[data-upgrade="plasma"]').click();
  await page.touchscreen.tap(field.x, field.y);
  await page.waitForTimeout(150);
  assert.equal(await order.count(), 1, 'A queued command shows its marker.');
  const plasmaCost = full - await shown();
  assert.ok(plasmaCost > 0, 'Queuing a command takes its price off the total.');
  assert.equal(await page.locator('[data-upgrade="plasma"] small').textContent(), 'Queued');
  assert.equal(await page.locator('[data-upgrade="plasma"]').getAttribute('aria-pressed'), 'false', 'Queuing disarms the ability.');
  await page.waitForTimeout(400); await shot('04-queued-plasma');
  await order.click();
  await page.waitForTimeout(150);
  assert.equal(await order.count(), 0, 'Tapping the marker cancels the order.');
  assert.equal(await shown(), full, 'Cancelling returns the credits.');
  assert.notEqual(await page.locator('[data-upgrade="plasma"] small').textContent(), 'Queued');
  await page.waitForTimeout(1300);

  // Buy again, then leave: nothing is spent.
  await place();
  await page.locator('[data-upgrade="jumpjets"]').click();
  const jets = await soldierPoint(JUMPJETS);
  await page.touchscreen.tap(jets.x, jets.y);
  await page.waitForTimeout(150);
  await page.locator('[data-upgrade="smoke"]').click();
  await page.touchscreen.tap(field.x, field.y);
  await page.waitForTimeout(150);
  assert.equal(await order.count(), 1);
  assert.ok(await shown() < start);
  // Clear All cancels queued orders too, with the troops' equipment (queuing already disarmed the ability).
  assert.equal(await page.locator('[aria-pressed="true"].upgrade-button').count(), 0);
  await page.locator('[data-clear-all]').click();
  await page.waitForTimeout(300);
  assert.equal(await order.count(), 0, 'Clear All cancels every queued order.');
  assert.equal(await shown(), start, 'Clear All returns the credits held for the orders.');
  await page.waitForTimeout(300); await shot('04b-clear-all-orders');
  await place();
  await page.locator('[data-upgrade="smoke"]').click();
  await page.touchscreen.tap(field.x, field.y);
  await page.waitForTimeout(150);
  assert.equal(await order.count(), 1);
  assert.ok(await shown() < start);
  await page.locator('[data-deploy-back]').click();
  await page.locator('[data-mission]').first().waitFor();
  await openDeploy();
  assert.equal(await shown(), start, 'Leaving the deploy screen returns every purchase and order.');
  assert.equal(await order.count(), 0);

  // Buy and start: the battle charges the same soldiers at tick 0.
  await place();
  // Vehicles are available before battle: their orders reserve crews/credits and can be cancelled.
  assert.equal(await page.locator('[data-upgrade="truck"]').getAttribute('aria-disabled'), 'false');
  await page.locator('[data-upgrade="truck"]').click();
  const truckTarget = await soldierPoint(5), truckOpening = await shown();
  await page.touchscreen.tap(truckTarget.x, truckTarget.y);
  await page.waitForTimeout(150);
  const truckOrder = page.getByRole('button', { name: 'Cancel queued Armored truck', exact: true });
  assert.equal(await truckOrder.count(), 1, 'Deploy-screen trucks get a cancellable crew order.');
  assert.equal(await shown(), truckOpening - 80, 'One truck price is reserved.');
  await truckOrder.click();
  assert.equal(await shown(), truckOpening, 'Cancelling refunds the truck.');
  await page.locator('[data-upgrade="truck"]').click();
  await page.locator('[data-upgrade="jumpjets"]').click();
  const again = await soldierPoint(JUMPJETS);
  await page.touchscreen.tap(again.x, again.y);
  await page.waitForTimeout(150);
  const buyers = await equipped(JUMPJETS), before2 = await shown();
  assert.ok(buyers.length > 0);
  await page.locator('[data-upgrade="jumpjets"]').click();
  await page.locator('[data-upgrade="truck"]').click();
  await page.touchscreen.tap(truckTarget.x, truckTarget.y);
  assert.equal(await truckOrder.count(), 1);
  await page.locator('[data-upgrade="truck"]').click();
  await page.locator('[data-upgrade="plasma"]').click();
  await page.touchscreen.tap(field.x, field.y);
  await page.locator('[data-upgrade="smoke"]').click();
  await page.touchscreen.tap(field.x + 60, field.y + 40);
  await page.waitForTimeout(150);
  assert.equal(await order.count(), 3);
  await page.waitForTimeout(300); await shot('05-deploy-orders');
  const before3 = await shown();
  await page.locator('[data-deploy]:enabled').click();
  await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
  await page.waitForTimeout(300);
  const battle = await page.evaluate(() => {
    const { sim, records, credits, recorder } = window.__mission, a = sim.abilities, zones = [];
    for (let n = 0; n < a.capacity; n++) if (a.state[n]) zones.push({ kind: a.kind[n], startAt: a.startAt[n], resolveAt: a.resolveAt[n] });
    const commands = recorder?.events.filter(e => e.kind === 'command').map(e => ({ at: e.at, type: e.command.type, ...(e.command.ability ? { ability: e.command.ability } : {}) }));
    return { tick: sim.tick, shown: credits.value, zones, commands, plasmaDelay: sim.tuning.plasmaDelay, smokeDelay: sim.tuning.smokeDelay,
      equipped: [...records.keys()].filter(id => sim.inventory[sim.byId.get(id)] & 64).map(id => records.get(id).id) };
  });
  console.log('Battle start:', JSON.stringify({ zones: battle.zones, commands: battle.commands }));
  for (const id of buyers) assert.ok(battle.equipped.includes(id), `Soldier ${id} starts the battle with the jumpjets bought for them.`);
  assert.ok(battle.shown <= before3, 'The battle starts with the purchases charged.');
  assert.deepEqual(battle.zones.map(z => [z.kind, z.startAt]), [[0, 0], [1, 0]], 'Queued plasma and smoke are cast at 0:00.');
  assert.deepEqual(battle.zones.map(z => z.resolveAt), [battle.plasmaDelay, battle.smokeDelay], 'Their delays run from mission start.');
  if (battle.commands) assert.deepEqual(battle.commands, [{ at: 0, type: 'upgrade' }, { at: 0, type: 'deployVehicleCrew' }, { at: 0, type: 'ability', ability: 'plasma' }, { at: 0, type: 'ability', ability: 'smoke' }],
    'The replay records the deploy orders as tick-0 commands.');
  assert.ok(await page.evaluate(() => window.__mission.sim.vehicles.count > 0 || window.__mission.sim.vehicles.pendingCrews > 0), 'The queued truck is deployed or waiting for clearance.');
  await page.waitForFunction(() => !window.__mission.sim.vehicles.pendingCrews);
  await page.getByRole('button', { name: 'Pause battle', exact: true }).click();
  assert.notEqual(await page.locator('[data-upgrade="truck"] small').textContent(), 'Paused', 'Pausing keeps vehicles available.');
  await page.locator('[data-upgrade="truck"]').click();
  const pausedTarget = await soldierPoint(5);
  assert.ok(pausedTarget, 'There are unmounted soldiers for another truck.');
  const beforeTruckCommands = await page.evaluate(() => window.__mission.recorder.events.filter(e => e.kind === 'command' && e.command.type === 'deployVehicleCrew').length);
  await page.touchscreen.tap(pausedTarget.x, pausedTarget.y);
  assert.equal(await page.evaluate(() => window.__mission.recorder.events.filter(e => e.kind === 'command' && e.command.type === 'deployVehicleCrew').length), beforeTruckCommands + 1, 'A vehicle command is accepted while paused.');
  await page.getByRole('button', { name: 'Resume battle', exact: true }).click();
  await shot('06-battle');
} finally {
  await browser.close();
  await server.close();
  console.log(errors.length ? `Errors:\n${errors.join('\n')}` : 'No page errors.');
}
if (errors.length) process.exitCode = 1;
