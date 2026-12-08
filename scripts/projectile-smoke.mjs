import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
const url = process.env.BATTLE_URL ?? 'http://127.0.0.1:5193/?sandbox=1&flat=1';
const candidate = process.env.USERPROFILE + '/AppData/Local/ms-playwright/chromium-1169/chrome-win/chrome.exe';
const browser = await chromium.launch({ executablePath: process.env.BATTLE_CHROMIUM ?? (existsSync(candidate) ? candidate : undefined),
  args: process.env.BATTLE_SOFTWARE === '1' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=d3d11', '--force_high_performance_gpu'] });
const errors = [], report = {};
try {
  await mkdir('artifacts', { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__battle?.ready);
  report.launch = await page.evaluate(() => {
    const g = window.__battle; g.setPaused(true); const s = g.sim;
    for (let i = 0; i < s.used; i++) if (s.hp[i] > 0) s.withdraw(i);
    s.projectiles.count = s.rockets.count = 0; s.shots.at.fill(-Infinity);
    const a = s.spawn(0, -2, 0), b = s.spawn(1, 2, 6);
    const i = s.byId.get(a), j = s.byId.get(b);
    s.inventory[j] = 0; s.tuning.speed = 0; s.target[i] = b;
    s.nextSearch.fill(10000); s.nextFire.fill(10000); s.nextFire[i] = 0;
    g.renderer.camera.position.set(9, 10, 14); g.renderer.controls.target.set(0, 0, 3); g.renderer.controls.update();
    g.step(1);
    window.__shotFixture = { i, j };
    return { hp: s.hp[j], count: s.projectiles.count, beams: g.renderer.beams.count };
  });
  assert.equal(report.launch.hp, 100); assert.equal(report.launch.count, 1); assert.equal(report.launch.beams, 1);
  await page.evaluate(() => window.__battle.step(3));
  await page.screenshot({ path: 'artifacts/shooting-desktop.png' });
  report.impact = await page.evaluate(() => {
    const g = window.__battle, s = g.sim; s.nextFire.fill(10000);
    for (let n = 0; n < 40 && s.projectiles.count; n++) g.step(1);
    return { hp: s.hp[window.__shotFixture.j], hits: s.totalProjectileHits, count: s.projectiles.count };
  });
  assert.equal(report.impact.count, 0); assert.ok(report.impact.hp < 100);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    const g = window.__battle, s = g.sim, { i, j } = window.__shotFixture;
    s.inventory[i] = 1 << 3; s.nextFire[i] = 0;
    s.grid.remove(j); s.x[j] = 0; s.z[j] = 2; s.grid.insert(j, s.x[j], s.z[j]);
    g.step(1);
  });
  await page.screenshot({ path: 'artifacts/shooting-phone.png' });
  report.mobile = await page.evaluate(() => ({ bolts: window.__battle.sim.projectiles.count, width: innerWidth }));
  assert.equal(report.mobile.bolts, 5);
  await page.setViewportSize({ width: 1440, height: 1000 });
  report.missedShot = await page.evaluate(() => {
    const g = window.__battle; g.restart(1, 8); g.setPaused(true);
    const s = g.sim;
    // Use an actual seeded rifle launch at the edge of engagement range, not a manually inserted bolt.
    s.setInfantryController(null); s.tuning.speed = 0;
    for (let i = 0; i < 2; i++) {
      s.grid.remove(i); s.x[i] = 0; s.z[i] = i ? 10.4 : 0; s.y[i] = 0;
      s.grid.insert(i, s.x[i], s.z[i]);
    }
    s.inventory[0] = 1; s.inventory[1] = 0;
    s.nextSearch.fill(10000); s.nextFire.fill(10000); s.target[0] = s.id[1]; s.nextFire[0] = 0;
    g.renderer.camera.position.set(20, 28, 32); g.renderer.controls.target.set(0, 0, 12); g.renderer.controls.update();
    g.step(1); s.nextFire[0] = 10000;
    const launch = Array.from(g.renderer.beams.instanceMatrix.array.slice(0, 16));
    const initialLength = Math.hypot(launch[8], launch[9], launch[10]);
    g.step(24);
    const m = g.renderer.beams.instanceMatrix.array;
    return { targetHp: s.hp[1], targetZ: s.z[1], count: s.projectiles.count, projectileZ: s.projectiles.z[0],
      initialLength, streakLength: Math.hypot(m[8], m[9], m[10]), streakWidth: Math.hypot(m[0], m[1], m[2]),
      tailZ: m[14] - m[10] / 2, headZ: m[14] + m[10] / 2 };
  });
  assert.equal(report.missedShot.targetHp, 100);
  assert.equal(report.missedShot.count, 1);
  assert.equal(report.missedShot.initialLength, 0, 'streak cannot extend behind the launch muzzle');
  assert.ok(report.missedShot.tailZ > report.missedShot.targetZ + 5, 'entire streak is beyond the missed soldier');
  // Rifle bolts were refined to a shorter, thinner streak in 1160939 (length min(1.6, speed * 0.032), core >= 0.045).
  assert.ok(report.missedShot.streakLength > 1.2, 'readable laser streak at battlefield zoom');
  assert.ok(report.missedShot.streakWidth >= 0.045);
  assert.ok(Math.abs(report.missedShot.headZ - report.missedShot.projectileZ) < 0.0001);
  await page.screenshot({ path: 'artifacts/shooting-miss-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'artifacts/shooting-miss-phone.png' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  report.stress = await page.evaluate(() => {
    const g = window.__battle; g.restart(500, 74319); g.setPaused(true);
    g.step(600);
    return { ...g.performance(), shots: g.sim.totalShots, hits: g.sim.totalProjectileHits };
  });
  assert.equal(report.stress.projectileSaturation, 0); assert.ok(report.stress.shots > 100); assert.ok(report.stress.hits > 0);
  assert.deepEqual(errors, []);
  report.errors = errors; await writeFile('artifacts/shooting-browser.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
