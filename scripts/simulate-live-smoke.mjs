// Browser-only fixture for the dormant Simulate action. Production keeps its current mission menu.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';

const out = resolve(process.argv[2] ?? 'artifacts/simulate-live');
await mkdir(out, { recursive: true });
const source = JSON.parse(await readFile('content/library.json', 'utf8'));
const level = source.levels.find(level => level.name === 'Editor-Test-11-23');
const campaign = source.campaigns.find(campaign => campaign.id === '3771915158-661579380-3118479143-1294242304');
const fixture = resolve(out, 'library.json'), bundle = resolve(out, 'bundle');
await writeFile(fixture, JSON.stringify({ version: 1, levels: [level],
  campaigns: [{ ...campaign, levels: [level.id] }] }));
await build({
  configFile: false, mode: 'browser-test', base: './', logLevel: 'warn',
  resolve: { alias: { '../content/library.json': fixture } },
  define: { 'import.meta.env.DEV': 'true', 'import.meta.env.VITE_PLAN_DEPLOYMENT': '"1"', __BUILD_ID__: '"simulate-live-test"' },
  plugins: [{ name: 'simulate-live-fixture', enforce: 'pre', transform(code, id) {
    return id.endsWith('/src/pluto-loop.ts') ? code.replace('simulate: false, hatchCampaign:', 'simulate: true, hatchCampaign:') : null;
  } }],
  build: { outDir: bundle, target: 'es2022' },
});
const browser = await launchBattleBrowser(), origin = 'http://simulate-live.test';
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('pluto-dev-persist', '1'));
  await page.route(origin + '/**', route => {
    const { pathname } = new URL(route.request().url());
    const file = resolve(bundle, '.' + (pathname === '/' ? '/index.html' : pathname));
    return file.startsWith(bundle + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  const selected = mode => page.locator('[data-mission][data-mode="' + mode + '"]');
  const waitDeployment = () => page.waitForFunction(() => window.__mission?.deploying);
  const deploy = async () => {
    await page.locator('[data-deploy]:enabled').tap();
    await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
  };
  const win = () => page.evaluate(() => {
    const { sim } = window.__mission;
    for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1 && sim.hp[i] > 0) sim.damage(sim.id[i], 1e9);
    sim.step();
  });
  const placements = () => page.evaluate(() => window.__mission.sim.alive[0]);
  const profile = () => page.evaluate(() => JSON.parse(localStorage.getItem('pluto-dev-campaign')));
  await page.goto(origin + '/?frontend=buttons');
  await page.locator('[data-destination="campaign"]').first().click();
  await page.locator('[data-campaign="' + campaign.id + '"]').click();
  await selected('simulate').tap();
  await waitDeployment();
  const point = await page.evaluate(({ x, z }) => {
    const { sim, renderer } = window.__mission, wx = sim.grid.halfWidth * (x / 50 - 1), wz = sim.grid.halfDepth * (z / 50 - 1);
    const point = renderer.worldScreen(wx, sim.terrain.heightAt(wx, wz), wz);
    const rect = renderer.webgl.domElement.getBoundingClientRect();
    return { x: point.x + rect.left, y: point.y + rect.top };
  }, level.spawn);
  await page.touchscreen.tap(point.x, point.y);
  const simulated = await placements();
  assert.ok(simulated > 0);
  await deploy(); await win();
  await page.locator('[data-report-action="live"]').waitFor();
  assert.equal(await page.locator('[data-report-action="retry"]').count(), 1);
  assert.equal(await page.getByRole('group', { name: 'New acquisitions' }).count(), 0);
  assert.equal((await profile())?.army.vehicles?.length ?? 0, 0);
  assert.equal((await profile())?.equipmentStock?.sniper ?? 0, 0);
  await page.locator('[data-report-action="missions"]').click();
  await selected('simulate').tap();
  await waitDeployment();
  assert.equal(await placements(), simulated, 'Simulate reuses the saved placement.');
  await deploy(); await win();
  await page.locator('[data-report-action="live"]').click();
  await waitDeployment();
  assert.equal(await placements(), simulated, 'Fight live reuses the simulated placement.');
  await deploy();
  await page.keyboard.press('Escape');
  await page.locator('.mission-retreat-warning').waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Retreat', exact: true }).click();
  await page.waitForFunction(() => !window.__mission && Boolean(JSON.parse(localStorage.getItem('pluto-dev-campaign'))));
  const retreated = await profile();
  assert.ok(retreated.army.soldiers.length <= 100 - simulated);
  assert.equal(retreated.army.vehicles.length, 0);
  assert.equal(retreated.equipmentStock?.sniper ?? 0, 0);
  assert.deepEqual(errors, []);
  console.log('Simulate/Live browser passed: placement, no simulated recovery, Fight live, permanent retreat losses.');
} finally { await browser.close(); }
