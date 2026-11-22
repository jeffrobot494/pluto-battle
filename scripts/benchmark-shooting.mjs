import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join, dirname, relative, isAbsolute, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const project = resolve(import.meta.dirname, '..');
const median = values => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
const average = values => values.reduce((a, b) => a + b, 0) / values.length;
const percentile = (values, q) => values.slice().sort((a, b) => a - b)[Math.floor(values.length * q)];
if (process.argv[2] === '--cpu-worker') {
  const { BattleSimulation } = await import(pathToFileURL(join(process.argv[3], 'src/simulation.ts')));
  const rows = [];
  for (const [count, weapons] of [[100, 'rifle'], [250, 'rifle'], [500, 'rifle'], [500, 'shotgun']]) {
    const equipment = weapons === 'shotgun' ? [0, 1].map(() => ({ rifle: 0, sniper: 0, shotgun: 100, rocket: 0 })) : undefined;
    const sim = new BattleSimulation(count, 74319, 2048, undefined, undefined, undefined, equipment);
    sim.hp.fill(1e9, 0, sim.used);
    for (let n = 0; n < 600; n++) sim.step();
    const shots = sim.totalShots, samples = [];
    for (let n = 0; n < 1200; n++) { const at = performance.now(); sim.step(); samples.push(performance.now() - at); }
    rows.push({ soldiers: count * 2, weapons, meanMs: average(samples), p95: percentile(samples, .95), p99: percentile(samples, .99),
      volleys: sim.totalShots - shots, peakProjectiles: sim.projectiles?.highWater ?? 0, saturation: sim.projectiles?.saturated ?? 0, alive: Array.from(sim.alive) });
  }
  console.log(JSON.stringify(rows)); process.exit(0);
}
const runs = Number(process.env.COMPARE_RUNS ?? 3);
const output = join(project, 'artifacts/shooting-performance');
const sides = [
  { key: 'hitscan', revision: 'fab571c', source: join(output, 'hitscan'), port: 5294 },
  { key: 'projectiles', revision: '210a564', source: join(output, 'projectiles'), port: 5295 },
];
let report = { note: 'Desktop flat-map comparison, extra health retains every soldier. No physical-phone acceptance claim.',
  cpuWarmupTicks: 600, cpuMeasuredTicks: 1200, runs, cpu: { hitscan: [], projectiles: [] }, browser: { hitscan: [], projectiles: [] }, capped: {} };
await mkdir(output, { recursive: true });
const browserOnly = process.env.BROWSER_ONLY === '1';
if (browserOnly) report = JSON.parse(await readFile(join(output, 'comparison.json'), 'utf8'));
// Export immutable sources into ignored artifacts. This avoids changing either live checkout.
for (const side of sides) {
  if (!existsSync(join(side.source, 'src/simulation.ts'))) {
    const names = execFileSync('git', ['ls-tree', '-r', '--name-only', side.revision, '--', 'src', 'content', 'ai/weights', 'ai/skills', 'index.html', 'package.json', 'vite.config.ts', 'tsconfig.json'], { cwd: project, encoding: 'utf8' }).trim().split(/\r?\n/);
    for (const name of names) {
      const target = resolve(side.source, name);
      const within = relative(side.source, target);
      if (isAbsolute(within) || within === '..' || within.startsWith('..' + sep)) throw new Error('Invalid snapshot path');
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, execFileSync('git', ['show', side.revision + ':' + name], { cwd: project, maxBuffer: 8 * 1024 * 1024 }));
    }
  }
  for (const folder of ['node_modules', 'public']) if (!existsSync(join(side.source, folder))) symlinkSync(join(project, folder), join(side.source, folder), 'junction');
}
report.cappedRuns = { hitscan: [], projectiles: [] };
if (!browserOnly) for (let run = 0; run < runs; run++) for (const side of run % 2 ? sides.slice().reverse() : sides) {
  const result = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', fileURLToPath(import.meta.url), '--cpu-worker', side.source], { cwd: project, encoding: 'utf8' }));
  report.cpu[side.key].push(result);
  console.log('CPU ' + (run + 1) + '/' + runs + ' ' + side.key + ': ' + result.map(r => r.soldiers + ' ' + r.weapons + ' ' + r.meanMs.toFixed(3) + 'ms').join(', '));
}
const { createServer } = await import('vite');
const { chromium } = await import('playwright');
const servers = [];
const candidate = process.env.USERPROFILE + '/AppData/Local/ms-playwright/chromium-1169/chrome-win/chrome.exe';
const executablePath = process.env.BATTLE_CHROMIUM ?? (existsSync(candidate) ? candidate : undefined);
async function browserSample(browser, side) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto('http://127.0.0.1:' + side.port + '/?sandbox=1&flat=1', { waitUntil: 'commit', timeout: 120000 });
    await page.waitForFunction(() => window.__battle?.ready, null, { timeout: 120000 });
    await page.evaluate(() => {
      const g = window.__battle;
      g.renderer.setQuality('low'); g.renderer.adapt = () => {};
      g.restart(500, 74319, 189423); g.setPaused(true); g.sim.hp.fill(1e9, 0, g.sim.used); g.step(600); g.setPaused(false);
    });
    const data = await page.evaluate(async () => {
      const g = window.__battle;
      await new Promise(resolve => setTimeout(resolve, 2500));
      const frame = [], simulation = [], render = [];
      const start = performance.now(), startTick = g.sim.tick, startDropped = g.performance().droppedSimulationSeconds, startShots = g.sim.totalShots;
      let previous = start;
      await new Promise(resolve => {
        function sample(now) {
          frame.push(now - previous); previous = now; simulation.push(g.timings.lastSimMs); render.push(g.timings.lastRenderMs);
          if (now - start < 6000) requestAnimationFrame(sample); else resolve();
        }
        requestAnimationFrame(sample);
      });
      const sorted = frame.slice().sort((a, b) => a - b), avg = a => a.reduce((x, y) => x + y, 0) / a.length;
      const gl = g.renderer.webgl.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
      return { renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable',
        fps: 1000 / avg(frame), p95: sorted[Math.floor(sorted.length * .95)], p99: sorted[Math.floor(sorted.length * .99)],
        framesOver33ms: frame.filter(v => v > 33.4).length, meanSimulationPerFrameMs: avg(simulation), meanRenderSubmissionMs: avg(render),
        simulationHz: (g.sim.tick - startTick) / ((previous - start) / 1000),
        droppedSimulationSeconds: g.performance().droppedSimulationSeconds - startDropped,
        volleys: g.sim.totalShots - startShots, alive: Array.from(g.sim.alive), peakProjectiles: g.sim.projectiles?.highWater ?? 0,
        saturation: g.sim.projectiles?.saturated ?? 0, pixelRatio: g.renderer.webgl.getPixelRatio() };
    });
    if (errors.length) throw new Error(errors.join('; '));
    return data;
  } finally { await page.close(); }
}
try {
  for (const side of sides) {
    const server = await createServer({ root: side.source, configFile: join(side.source, 'vite.config.ts'), logLevel: 'error',
      cacheDir: join(output, 'vite-cache-' + side.key), server: { host: '127.0.0.1', port: side.port, strictPort: true, fs: { strict: false }, hmr: false, watch: null } });
    await server.listen(); servers.push(server);
  }
  for (const capped of process.env.CAPPED_ONLY === '1' ? [true] : [false, true]) {
    const args = ['--use-angle=d3d11', '--force_high_performance_gpu'];
    if (!capped) args.push('--disable-frame-rate-limit', '--disable-gpu-vsync');
    const browser = await chromium.launch({ executablePath, args });
    try {
      for (let run = 0; run < runs; run++) for (const side of run % 2 ? sides.slice().reverse() : sides) {
        const result = await browserSample(browser, side);
        if (capped) { report.capped[side.key] = result; report.cappedRuns[side.key].push(result); } else report.browser[side.key].push(result);
        console.log((capped ? 'Normal pacing ' : 'Uncapped ') + (run + 1) + ' ' + side.key + ': ' + result.fps.toFixed(1) + ' FPS, p95 ' + result.p95.toFixed(2) + 'ms, sim ' + result.simulationHz.toFixed(1) + 'Hz');
      }
    } finally { await browser.close(); }
  }
} finally { for (const server of servers) await server.close(); }
report.cpuSummary = report.cpu.hitscan[0].map((row, index) => {
  const old = report.cpu.hitscan.map(r => r[index].meanMs), current = report.cpu.projectiles.map(r => r[index].meanMs);
  const base = median(old), head = median(current);
  return { soldiers: row.soldiers, weapons: row.weapons, hitscanMeanMs: base, projectileMeanMs: head, extraMs: head - base,
    changePercent: (head / base - 1) * 100, hitscanRange: [Math.min(...old), Math.max(...old)], projectileRange: [Math.min(...current), Math.max(...current)],
    hitscanP95: median(report.cpu.hitscan.map(r => r[index].p95)), projectileP95: median(report.cpu.projectiles.map(r => r[index].p95)) };
});
report.browserSummary = sides.map(side => ({ side: side.key, revision: side.revision,
  fps: median(report.browser[side.key].map(r => r.fps)), fpsRange: [Math.min(...report.browser[side.key].map(r => r.fps)), Math.max(...report.browser[side.key].map(r => r.fps))],
  p95: median(report.browser[side.key].map(r => r.p95)), p99: median(report.browser[side.key].map(r => r.p99)) }));
report.cappedSummary = sides.map(side => ({ side: side.key,
  fps: median(report.cappedRuns[side.key].map(r => r.fps)),
  fpsRange: [Math.min(...report.cappedRuns[side.key].map(r => r.fps)), Math.max(...report.cappedRuns[side.key].map(r => r.fps))],
  p95: median(report.cappedRuns[side.key].map(r => r.p95)), p99: median(report.cappedRuns[side.key].map(r => r.p99)),
  simulationHz: median(report.cappedRuns[side.key].map(r => r.simulationHz)),
  droppedSeconds: median(report.cappedRuns[side.key].map(r => r.droppedSimulationSeconds)) }));
await writeFile(join(output, 'comparison.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ cpu: report.cpuSummary, browser: report.browserSummary, capped: report.cappedSummary }, null, 2));
