import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { launchBattleBrowser, serveBattleBuild } from './battle-browser.mjs';

const browser = await launchBattleBrowser();
const reports = [], errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const url = 'http://localhost:5181/?sandbox=1&flat=1';
  await serveBattleBuild(context, url);
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.goto(url); await page.waitForFunction(() => window.__battle?.ready);
  for (const count of [1, 12, 24, 48]) {
    const opening = await page.evaluate(count => {
      const api = window.__battle; api.setPaused(true); api.restart(1);
      const s = api.sim, f = s.vehicles;
      for (let i = 0; i < s.used; i++) if (s.hp[i] > 0) s.withdraw(i);
      s.tuning.speed = 1.5;
      for (const team of [0, 1]) {
        const sign = team ? -1 : 1; let added = 0;
        for (let n = 0; n < count; n++) {
          // Rows 4.4 apart: at 3.2 the 48-per-team case packs walkers too tightly to place them all (some crews never find room).
          const x = (n % 12 - 5.5) * 3.2, z = sign * (4 + Math.floor(n / 12) * 4.4), ids = [];
          for (const side of [-1, 1]) { const id = s.spawn(team, x + side * .6, z); if (!id) throw Error('Walker crew placement failed'); ids.push(id); f.crewRank[s.byId.get(id)] = 10; added++; }
          f.deployCrews([ids], undefined, 1);
        }
        for (let n = 0; n < 4; n++) {
          const ids = [];
          for (let k = 0; k < 3; k++) { const id = s.spawn(team, 21 + (k - 1) * .7, sign * (4 + n * 3.2)); if (!id) throw Error('Truck crew placement failed'); ids.push(id); added++; }
          f.deployCrews([ids]);
        }
        for (let n = 0; added < 500; n++, added++) if (!s.spawn(team, (n % 40 - 19.5) * .65, sign * (24 + Math.floor(n / 40) * .7))) throw Error('Infantry placement failed');
      }
      for (let n = 0; n < 12; n++) f.place(true);
      f.prepareWalkers();
      s.hp.fill(10000, 0, s.used); for (let n = 0; n < f.count; n++) f.hp[f.active[n]] = 10000;
      api.renderer.setQuality('low'); api.renderer.camera.position.set(32, 38, 42); api.renderer.controls.target.set(0, 0, 0); api.renderer.controls.update();
      const walkers = Array.from(f.active.subarray(0, f.count)).filter(v => f.type[v] === 1).length;
      const mounted = Array.from(f.ride.subarray(0, s.used)).filter(v => v >= 0).length;
      api.setPaused(false);
      return { walkers, mounted, onFoot: 1000 - mounted, tick: s.tick };
    }, count);
    assert.equal(opening.walkers, count * 2);
    await page.waitForTimeout(1200);
    const start = await page.evaluate(() => ({ time: performance.now(), tick: window.__battle.sim.tick, dropped: window.__battle.performance().droppedSimulationSeconds }));
    await page.waitForTimeout(4000);
    const report = await page.evaluate(start => {
      const api = window.__battle, s = api.sim, f = s.vehicles, stats = api.performance();
      api.setPaused(true);
      return { ...stats, measuredHz: (s.tick - start.tick) * 1000 / (performance.now() - start.time), droppedDuringSample: stats.droppedSimulationSeconds - start.dropped,
        walkerBatches: [api.renderer.walkers.hulls, api.renderer.walkers.feet, api.renderer.walkers.legs, api.renderer.walkers.guns, api.renderer.walkers.windows, api.renderer.walkers.markers].map(mesh => mesh.count), walkerWork: f.walker.metrics };
    }, start);
    reports.push({ count, ...opening, report }); console.log(JSON.stringify({ count, fps: report.fps, p95: report.p95, p99: report.p99, measuredHz: report.measuredHz, drawCalls: report.drawCalls, dropped: report.droppedDuringSample }));
    if (count === 48) { await mkdir('artifacts', { recursive: true }); await page.screenshot({ path: 'artifacts/walkers-desktop.png' }); }
  }
  await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: 'artifacts/walkers-mobile.png' });
  assert.deepEqual(errors, []);
  await writeFile('artifacts/walker-browser-benchmark.json', JSON.stringify({ note: 'Headless desktop Chromium at low visual quality. Not physical mobile acceptance. Four-second samples after warmup; no matched baseline speedup claim.', reports, errors }, null, 2));
} finally { await browser.close(); }
