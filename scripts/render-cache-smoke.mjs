import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const url = process.env.BATTLE_URL ?? 'http://127.0.0.1:5193/?sandbox=1&flat=1';
const candidate = process.env.USERPROFILE + '/AppData/Local/ms-playwright/chromium-1169/chrome-win/chrome.exe';
const browser = await chromium.launch({ executablePath: process.env.BATTLE_CHROMIUM ?? (existsSync(candidate) ? candidate : undefined), args: ['--use-angle=d3d11', '--force_high_performance_gpu'] });
try {
  await mkdir('artifacts', { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(url); await page.waitForFunction(() => window.__battle?.ready);
  const reuse = await page.evaluate(() => {
    const g = window.__battle; g.restart(500, 74319, 189423); g.setPaused(true);
    const r = g.renderer, s = g.sim; s.tuning.speed = 0; r.update(s, 1, s.time);
    let colorWrites = 0, groundReads = 0;
    for (const mesh of [r.bodies, r.guns, r.visors]) {
      const set = mesh.setColorAt.bind(mesh); mesh.setColorAt = (...args) => { colorWrites++; return set(...args); };
    }
    const heightAt = s.terrain.heightAt.bind(s.terrain);
    s.terrain.heightAt = (x, z) => { groundReads++; return heightAt(x, z); };
    const versions = [r.bodies, r.guns, r.visors].map(m => m.instanceColor.version);
    r.update(s, 1, s.time);
    const unchanged = { colorWrites, groundReads, versions, after: [r.bodies, r.guns, r.visors].map(m => m.instanceColor.version) };
    // An upgrade changes gun color even though its soldier stays in the same slot. Snipers draw dedicated sniper
    // parts instead of the tinted gun box (8e5c5f4), so the rocket launcher's red gun tint is the recolour to check.
    s.weapon[0] = 4; r.update(s, 1, s.time);
    const rocket = Array.from(r.guns.instanceColor.array.slice(0, 3));
    // Once a corpse retires, display compaction shifts the opposing faction into a formerly friendly index.
    s.damage(s.id[0], 10000); r.update(s, 1, s.time + 3);
    const index = 499, body = Array.from(r.bodies.instanceColor.array.slice(index * 3, index * 3 + 3));
    const visor = Array.from(r.visors.instanceColor.array.slice(index * 3, index * 3 + 3));
    return { unchanged, rocket, compactedBody: body, compactedVisor: visor, visibleBodies: r.bodies.count };
  });
  assert.equal(reuse.unchanged.colorWrites, 0); assert.ok(reuse.unchanged.groundReads < 10);
  assert.deepEqual(reuse.unchanged.after, reuse.unchanged.versions);
  assert.ok(reuse.rocket[0] > reuse.rocket[2] * 4);
  assert.equal(reuse.visibleBodies, 999);
  assert.ok(reuse.compactedBody[0] > reuse.compactedBody[1]);
  assert.ok(reuse.compactedVisor[0] > reuse.compactedVisor[1] * 4);
  const pixels = await page.evaluate(() => {
    const g = window.__battle; g.restart(1, 74319, 189423); g.setPaused(true);
    const s = g.sim, r = g.renderer; s.tuning.speed = 0;
    r.camera.position.set(s.x[0], s.y[0] + 16.5, s.z[0] + 4.2);
    r.controls.target.set(s.x[0], s.y[0], s.z[0]); r.camera.zoom = 3;
    r.camera.lookAt(r.controls.target); r.camera.updateProjectionMatrix(); r.controls.update();
    r.update(s, 1, s.time + 1);
    const p = r.project(s.x[0], s.y[0] + 0.55, s.z[0]);
    const gl = r.webgl.getContext(), width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
    const x = Math.round((p.x + 1) * .5 * width), y = Math.round((1 + p.y) * .5 * height);
    function brightness() {
      const data = new Uint8Array(100); gl.readPixels(x - 2, y - 2, 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, data);
      let sum = 0; for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
      return sum / 75;
    }
    const normal = brightness(); s.damage(s.id[0], 1); r.update(s, 1, s.time); const hit = brightness();
    r.update(s, 1, s.time + .13); const restored = brightness();
    r.camera.zoom = 1; r.camera.updateProjectionMatrix();
    r.camera.position.set(0, 15, 12); r.controls.target.set(0, 0, 0); r.controls.update();
    for (let team = 0; team < 2; team++) {
      const n = s.projectiles.count; s.projectiles.add(4, .7, team * 2, 1, 0, 0, 48, 10, 9, 0, team, 0); s.projectiles.travelled[n] = 2.4;
    }
    r.update(s, 1, s.time + .01);
    const data = new Uint8Array(width * height * 4); gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    let green = 0, red = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 1] > 200 && data[i] < 150 && data[i + 2] < 100) green++;
      if (data[i] > 220 && data[i + 1] < 80 && data[i + 2] < 80) red++;
    }
    return { normal, hit, restored, green, red };
  });
  assert.ok(pixels.hit > pixels.normal + 35, 'GPU hit flash is preserved');
  assert.ok(Math.abs(pixels.restored - pixels.normal) < 3);
  assert.ok(pixels.green > 20 && pixels.red > 20, 'both factions retain their visible laser colors');
  const terrainUrl = new URL(url); terrainUrl.searchParams.delete('flat');
  await page.goto(terrainUrl.href); await page.waitForFunction(() => window.__battle?.ready);
  const supports = await page.evaluate(() => {
    const g = window.__battle, result = [];
    for (const seed of [189423, 74319, 1]) {
      g.restart(30, 74319, seed); g.setPaused(true); const s = g.sim, r = g.renderer;
      r.update(s, 1, s.time);
      let error = 0;
      for (let i = 0; i < s.used; i++) {
        const expected = s.terrain.heightAt(s.x[i], s.z[i]) + 0.025;
        error = Math.max(error, Math.abs(r.shadows.instanceMatrix.array[i * 16 + 13] - expected));
      }
      result.push({ seed, archetype: s.terrain.archetype, maxShadowHeightError: error });
    }
    return result;
  });
  assert.ok(supports.every(r => r.maxShadowHeightError < 0.00001));
  await page.screenshot({ path: 'artifacts/render-cache-terrain.png' });
  assert.deepEqual(errors, []);
  const report = { reuse, pixels, supports, errors };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/render-cache-browser.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
