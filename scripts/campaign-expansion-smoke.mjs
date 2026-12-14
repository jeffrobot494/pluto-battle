import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import { groundPoint } from './cockpit-browser.mjs';

const out = resolve('artifacts/campaign-expansion-browser');
await mkdir(out, { recursive: true });
const library = JSON.parse(await readFile('content/library.json', 'utf8'));
const starter = library.campaigns.find(campaign => campaign.id === '3771915158-661579380-3118479143-1294242304');
const first = library.levels.find(level => level.name === 'Editor-Test-11-23');
const second = library.levels.find(level => level.id === starter.levels[0]);
assert.ok(first.emptyVehicles.length && first.weaponRacks.length);
const origin = 'http://campaign-expansion.test';
const browser = await launchBattleBrowser();
try {
  for (const plan of [false, true]) {
    const bundle = resolve(out, plan ? 'plan' : 'cockpit');
    await build({ configFile: false, mode: 'browser-test', base: './', logLevel: 'warn',
      define: { 'import.meta.env.DEV': 'true', 'import.meta.env.VITE_PLAN_DEPLOYMENT': JSON.stringify(plan ? '1' : ''),
        __BUILD_ID__: JSON.stringify('campaign-expansion-smoke') },
      build: { outDir: bundle, target: 'es2022' } });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
    await context.addInitScript(() => localStorage.setItem('pluto-dev-persist-expansion', '1'));
    await context.route(origin + '/**', route => {
      const { pathname } = new URL(route.request().url());
      const file = resolve(bundle, '.' + (pathname === '/' ? '/index.html' : pathname));
      return file.startsWith(bundle + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
    });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(45000);
    page.on('pageerror', error => errors.push(error.message));
    const open = async level => {
      await page.locator('[data-destination="campaign"]').first().tap();
      await page.locator(`[data-campaign="${starter.id}"]`).tap();
      await page.locator(`[data-mission="${level.id}"][data-mode="live"]`).tap();
      await page.waitForFunction(() => Boolean(window.__mission));
    };
    await page.goto(origin + '/?frontend=buttons&catalog=campaign-expansion');
    await open(first);
    assert.equal(await page.evaluate(() => window.__mission.sim.vehicles.authoredIds.size), 1);
    if (plan) {
      const point = await page.evaluate(({ x, z }) => {
        const { sim, renderer } = window.__mission, wx = sim.grid.halfWidth * (x / 50 - 1), wz = sim.grid.halfDepth * (z / 50 - 1);
        const point = renderer.worldScreen(wx, sim.terrain.heightAt(wx, wz), wz);
        const rect = renderer.webgl.domElement.getBoundingClientRect();
        return { x: point.x + rect.left, y: point.y + rect.top };
      }, first.spawn);
      await page.touchscreen.tap(point.x, point.y);
      await page.locator('[data-deploy]:enabled').tap();
      await page.waitForFunction(() => !window.__mission.deploying);
    } else {
      await page.waitForFunction(() => window.__mission.hatch?.ready);
      const point = await groundPoint(page);
      assert.ok(point);
      await page.touchscreen.tap(point.x, point.y);
      await page.locator('[data-hatch-buzzer]').tap();
      await page.waitForFunction(() => window.__mission.sim.alive[0] > 0);
    }
    await page.evaluate(() => {
      const { sim } = window.__mission;
      for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1 && sim.hp[i] > 0) sim.damage(sim.id[i], 1e9);
      sim.step();
    });
    const acquisitions = page.getByRole('group', { name: 'New acquisitions' });
    await acquisitions.waitFor();
    assert.match(await acquisitions.textContent(), /×1/);
    await page.waitForFunction(() => {
      const save = JSON.parse(localStorage.getItem('pluto-dev-campaign-expansion'));
      return save?.army.vehicles.some(vehicle => vehicle.type === 'zenobian-tank' && vehicle.active);
    });
    if (!plan) await page.screenshot({ path: resolve(out, 'recovery-results.png') });
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('pluto-dev-campaign-expansion')));
    const [tank] = saved.army.vehicles;
    assert.equal(saved.equipmentStock.sniper, 3);
    await page.reload();
    await open(second);
    await page.waitForFunction(id => {
      const f = window.__mission?.sim.vehicles;
      return f && [...f.byId.values()].some(v => f.origin[v] === 'owned' && f.persistentId[v] === id
        && f.hp[v] === 900 && f.seat(v, 0) < 0 && f.team[v] === 2);
    }, tank.id);
    if (!plan) {
      await page.goto(origin + '/?frontend=ship&catalog=campaign-expansion');
      await page.getByRole('button', { name: 'Start', exact: true }).tap();
      await page.locator('[data-station="hangar"]:not([data-off])').press('Enter');
      await page.locator('[data-fleet-stage] canvas').waitFor();
      await page.waitForFunction(() => {
        const cover = document.querySelector('.ship-cover');
        return (!cover || Number(getComputedStyle(cover).opacity) < .02) && !document.querySelector('.fleet-hangar .hangar-status');
      });
      const deactivate = page.getByRole('button', { name: 'Deactivate Zenobian light tank #' + tank.id });
      await deactivate.tap();
      await page.getByRole('button', { name: 'Activate Zenobian light tank #' + tank.id }).waitFor();
      await page.screenshot({ path: resolve(out, 'fleet-hangar.png') });
      await page.reload();
      await page.getByRole('button', { name: 'Start', exact: true }).tap();
      await page.locator('[data-station="hangar"]:not([data-off])').press('Enter');
      await page.getByRole('button', { name: 'Activate Zenobian light tank #' + tank.id }).waitFor();
    }
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Campaign expansion: ${plan ? 'planned' : 'cockpit'} victory, recovery and reload passed.`);
  }
} finally { await browser.close(); }
