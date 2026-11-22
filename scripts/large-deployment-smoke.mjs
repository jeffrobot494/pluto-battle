import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const candidate = `${process.env.USERPROFILE}/AppData/Local/ms-playwright/chromium-1169/chrome-win/chrome.exe`;
const browser = await chromium.launch({
  executablePath: process.env.BATTLE_CHROMIUM ?? (existsSync(candidate) ? candidate : undefined),
  args: ['--use-angle=d3d11', '--force_high_performance_gpu'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.BATTLE_URL ?? 'http://127.0.0.1:5193/?sandbox=1');
  await page.waitForFunction(() => window.__battle?.ready);
  await page.evaluate(() => window.__battle.setPaused(true));
  await page.click('#tuning-toggle');
  async function tune(key, value) {
    const group = await page.locator(`[data-control="${key}"]`).getAttribute('data-group');
    await page.click(`[data-tab="${group}"]`);
    await page.locator(`[data-tuning-key="${key}"]`).fill(String(value));
  }
  assert.equal(await page.locator('[data-tuning-key="count"]').getAttribute('max'), '5000');
  assert.equal(await page.locator('[data-tuning-range="count"]').getAttribute('max'), '5000');
  const fits = [];
  for (const count of [501, 1000, 2500, 5000]) {
    await tune('count', count);
    assert.equal(await page.locator('#deploy-tuning').isDisabled(), false);
    fits.push(await page.evaluate(() => window.__battle.tuning));
  }
  assert.ok(fits.at(-1).columns > 10);
  assert.ok(fits.at(-1).halfWidth > 28 && fits.at(-1).halfDepth > 34);
  await page.click('#deploy-tuning');
  await page.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await page.evaluate(() => Array.from(window.__battle.sim.alive)), [5000, 5000]);
  // Explicitly choose a bigger level too; no formation edits should be necessary.
  for (const key of ['halfWidth', 'halfDepth']) await tune(key, 128);
  await page.click('#deploy-tuning');
  await page.evaluate(() => window.__battle.setPaused(true));
  const deployed = await page.evaluate(() => {
    const { sim, renderer } = window.__battle;
    for (let n = 0; n < 3; n++) sim.step();
    renderer.update(sim, 1, sim.time);
    const last = sim.used - 1;
    return {
      alive: Array.from(sim.alive), used: sim.used, capacity: sim.capacity,
      bodies: renderer.bodies.count, shadows: renderer.shadows.count,
      halfWidth: sim.grid.halfWidth, halfDepth: sim.grid.halfDepth,
      viewDistance: renderer.camera.far, maxZoomDistance: renderer.controls.maxDistance,
      cameraDistance: renderer.camera.position.distanceTo(renderer.controls.target),
      lastBodyPosition: Array.from(renderer.bodies.instanceMatrix.array.slice(last * 16 + 12, last * 16 + 15)),
      lastPosition: [sim.x[last], sim.y[last], sim.z[last]],
    };
  });
  assert.deepEqual(deployed.alive, [5000, 5000]);
  assert.equal(deployed.used, 10000); assert.ok(deployed.capacity > 10000);
  assert.equal(deployed.bodies, 10000); assert.equal(deployed.shadows, 10000);
  assert.equal(deployed.halfWidth, 128); assert.equal(deployed.halfDepth, 128);
  assert.ok(deployed.cameraDistance > 150);
  assert.ok(deployed.maxZoomDistance > deployed.cameraDistance);
  assert.ok(deployed.viewDistance > deployed.cameraDistance + Math.hypot(128, 128));
  assert.ok(deployed.lastBodyPosition.every(Number.isFinite));
  assert.ok(Math.abs(deployed.lastBodyPosition[0] - deployed.lastPosition[0]) < 0.001);
  assert.ok(Math.abs(deployed.lastBodyPosition[2] - deployed.lastPosition[2]) < 0.001);
  await tune('count', 5001);
  assert.equal(await page.locator('#deploy-tuning').isDisabled(), true);
  await tune('count', 5000);
  await page.reload(); await page.waitForFunction(() => window.__battle?.ready);
  await page.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await page.evaluate(() => Array.from(window.__battle.sim.alive)), [5000, 5000]);
  assert.deepEqual(errors, []);
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/large-deployment-browser.json', JSON.stringify({ passed: true, fits, deployed, persistence: true, errors }, null, 2));
  console.log(JSON.stringify({ passed: true, deployed, persistence: true, errors }, null, 2));
} finally { await browser.close(); }
