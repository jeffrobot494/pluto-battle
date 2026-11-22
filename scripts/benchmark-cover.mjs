import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, readFileSync, symlinkSync } from 'node:fs';
import { resolve, join, dirname, relative, isAbsolute, sep } from 'node:path';

const project = resolve(import.meta.dirname, '..');
const output = join(project, 'artifacts/cover-frame-benchmark');
mkdirSync(output, { recursive: true });
const scenes = [
  { id: 'canyon-1000', count: 500, map: 'canyon', terrainSeed: 2, uncapped: true },
  { id: 'canyon-10000', count: 5000, map: 'canyon', terrainSeed: 2, uncapped: true },
  { id: 'canyon-1000-vsync', count: 500, map: 'canyon', terrainSeed: 2, uncapped: false },
  { id: 'canyon-10000-roomy', count: 5000, halfSize: 128, map: 'canyon', terrainSeed: 2, uncapped: true, requireCover: true },
];
if (process.argv[2] === '--worker') {
  if (existsSync(join(output, '.stop'))) throw new Error('Benchmark stopped before starting the next capture');
  const { createServer } = await import('vite');
  const { launchBattleBrowser } = await import('./battle-browser.mjs');
  const source = process.argv[3], scene = JSON.parse(process.argv[4]), file = process.argv[5];
  const server = await createServer({ configFile: join(source, 'vite.config.ts'), root: source, logLevel: 'error',
    server: { host: '127.0.0.1', port: 5192, strictPort: true, fs: { strict: false }, hmr: false, watch: null } });
  await server.listen();
  let browser;
  try {
    browser = await launchBattleBrowser(scene.uncapped ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : []);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:5192/?sandbox=1&map=${scene.map}&terrain=${scene.terrainSeed}`, { waitUntil: 'commit', timeout: 120000 });
    await page.waitForFunction(() => window.__battle?.ready, null, { timeout: 120000 });
    const setup = await page.evaluate(({ count, terrainSeed, halfSize }) => {
      const g = window.__battle;
      // Reset persistent tuning and profiles, then explicitly match both armies' equipment.
      document.querySelector('#reset-tuning').click();
      g.setEquipment([0, 1].map(() => ({ rifle: 100, sniper: 0, shotgun: 0, rocket: 0, jumpjets: 0 })));
      if (halfSize) for (const key of ['halfWidth', 'halfDepth']) {
        const input = document.querySelector(`[data-tuning-key="${key}"]`); input.value = String(halfSize);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const r = g.renderer; r.setQuality('low'); r.adapt = () => {};
      if (!g.restart(count, 74319, terrainSeed)) throw new Error('Benchmark deployment failed');
      g.setPaused(true); g.sim.hp.fill(1e8, 0, g.sim.used); g.step(240);
      let geometryHash = 0x811c9dc5;
      const mix = v => { geometryHash = Math.imul(geometryHash ^ v, 0x01000193); };
      for (const value of new Uint32Array(g.sim.terrain.heights.buffer)) mix(value);
      for (const rock of g.sim.terrain.rocks) for (const key of ['x', 'z', 'radius', 'base', 'height', 'angle']) mix(Math.round(rock[key] * 100000));
      const counters = { cpu: 0, ticks: 0 }, step = g.sim.step.bind(g.sim);
      g.sim.step = () => { const start = performance.now(); step(); counters.cpu += performance.now() - start; counters.ticks++; };
      window.__coverFrameCounters = counters;
      g.setPaused(false);
      return { countPerSide: count, battleSeed: 74319, terrainSeed, map: g.map, tuning: g.tuning, geometryHash: geometryHash >>> 0,
        pixelRatio: r.webgl.getPixelRatio(), resolution: [r.webgl.domElement.width, r.webgl.domElement.height] };
    }, scene);
    const result = await page.evaluate(async () => {
      const g = window.__battle, counter = window.__coverFrameCounters;
      await new Promise(r => setTimeout(r, 2000));
      const describe = () => ({ objects: g.sim.terrain.cover?.objects.length ?? 0,
        destroyed: g.sim.terrain.cover?.objects.filter(p => p.state === 2).length ?? 0,
        drawCalls: g.renderer.webgl.info.render.calls, triangles: g.renderer.webgl.info.render.triangles,
        projectiles: g.sim.projectiles.count, live: Array.from(g.sim.alive), camera: g.renderer.camera.position.toArray() });
      const before = describe(), startTick = g.sim.tick, startShots = g.sim.totalShots;
      const startCpu = counter.cpu, startSteps = counter.ticks, startDropped = g.performance().droppedSimulationSeconds;
      const frames = [], render = [], simulation = [], start = performance.now(); let previous = start;
      await new Promise(resolve => { function sample(now) {
        frames.push(now - previous); previous = now;
        render.push(g.timings.lastRenderMs); simulation.push(g.timings.lastSimMs);
        if (now - start < 10000) requestAnimationFrame(sample); else resolve();
      } requestAnimationFrame(sample); });
      const sorted = frames.slice().sort((a, b) => a - b), mean = a => a.reduce((x, y) => x + y, 0) / a.length;
      const gl = g.renderer.webgl.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
      return { fps: 1000 / mean(frames), p95: sorted[Math.floor(sorted.length * 0.95)], p99: sorted[Math.floor(sorted.length * 0.99)],
        renderMs: mean(render), simulationMsPerFrame: mean(simulation), simulationMsPerStep: (counter.cpu - startCpu) / (counter.ticks - startSteps),
        simulationRate: (g.sim.tick - startTick) / ((previous - start) / 1000),
        droppedSimulationSeconds: g.performance().droppedSimulationSeconds - startDropped,
        framesOver33ms: frames.filter(f => f > 33.4).length, framesOver50ms: frames.filter(f => f > 50).length,
        shots: g.sim.totalShots - startShots, before, after: describe(), frames,
        gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable',
        note: 'Desktop fixed-resolution browser measurement; render timing is CPU submission, not GPU completion or physical-phone acceptance.' };
    });
    if (errors.length) throw new Error(errors.join('\n'));
    writeFileSync(file, JSON.stringify({ scene, setup, ...result }, null, 2));
    // Optional diagnostic sampling happens after the FPS capture, never inside its timing window.
    if (scene.count === 500 && existsSync(join(output, '.profile'))) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
      await cdp.send('Profiler.start'); await page.waitForTimeout(5000);
      const { profile } = await cdp.send('Profiler.stop');
      writeFileSync(file.replace(/\.json$/, '.cpuprofile'), JSON.stringify(profile));
    }
  } finally { await browser?.close(); await server.close(); }
} else {
  const refs = [process.env.COVER_BASE ?? '854b940', process.env.COVER_HEAD ?? '4230626'];
  const snapshot = ref => {
    const hash = execFileSync('git', ['rev-parse', '--verify', ref], { cwd: project, encoding: 'utf8' }).trim();
    const root = join(output, 'source-' + hash.slice(0, 12));
    if (!existsSync(join(root, '.snapshot-complete'))) {
      const names = execFileSync('git', ['ls-tree', '-r', '--name-only', hash, '--', 'src', 'content', 'ai/weights', 'ai/skills', 'index.html', 'package.json', 'vite.config.ts', 'tsconfig.json'], { cwd: project, encoding: 'utf8' }).trim().split(/\r?\n/);
      for (const name of names) {
        const target = resolve(root, name), within = relative(root, target);
        if (isAbsolute(within) || within === '..' || within.startsWith('..' + sep)) throw new Error('Snapshot path escaped its root');
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, execFileSync('git', ['show', hash + ':' + name], { cwd: project, maxBuffer: 8 * 1024 * 1024 }));
      }
      writeFileSync(join(root, '.snapshot-complete'), hash);
    }
    for (const folder of ['node_modules', 'public']) if (!existsSync(join(root, folder))) symlinkSync(join(project, folder), join(root, folder), 'junction');
    return { ref: hash, source: root };
  };
  const sources = refs.map(snapshot), runs = Number(process.env.COMPARE_RUNS ?? 3);
  if (!Number.isInteger(runs) || runs < 1 || runs > 10) throw new Error('COMPARE_RUNS must be 1–10');
  const selected = process.env.BENCH_SCENES?.split(',') ?? scenes.map(s => s.id);
  if (selected.some(id => !scenes.some(s => s.id === id))) throw new Error('Unknown scene');
  const report = { sources, runs, measurements: [], summaries: [] };
  const reportName = process.env.COVER_REPORT_NAME ?? 'comparison.json';
  if (!/^[\w.-]+\.json$/.test(reportName)) throw new Error('COVER_REPORT_NAME must be a JSON filename');
  const reportFile = join(output, reportName);
  const capturePrefix = reportName.replace(/\.json$/, '');
  const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  for (const scene of selected.map(id => scenes.find(s => s.id === id))) {
    console.log(`Starting ${scene.id}: ${runs} pairs`);
    for (let pair = 0; pair < runs; pair++) for (const side of pair % 2 ? [1, 0] : [0, 1]) {
      const file = join(output, `${capturePrefix}-${scene.id}-${side ? 'after' : 'before'}-${pair}.json`);
      execFileSync(process.execPath, [import.meta.filename, '--worker', sources[side].source, JSON.stringify(scene), file],
        { cwd: project, stdio: ['ignore', 'ignore', 'inherit'], timeout: 240000 });
      const result = JSON.parse(readFileSync(file, 'utf8'));
      if (result.after.live.some(n => n !== scene.count)) throw new Error('Workload lost soldiers');
      if (side && scene.requireCover && result.before.objects === 0) throw new Error('Cover workload contains no cover');
      report.measurements.push({ side: side ? 'after' : 'before', pair, ...result });
      writeFileSync(reportFile, JSON.stringify(report, null, 2));
      console.log(`${scene.id} pair ${pair + 1} ${side ? 'after' : 'before'}: ${result.fps.toFixed(1)} FPS; p95 ${result.p95.toFixed(2)} ms; sim ${result.simulationMsPerStep.toFixed(2)} ms/tick; render ${result.renderMs.toFixed(2)} ms/frame; cover ${result.after.objects}; simulation ${result.simulationRate.toFixed(1)} Hz; lost ${result.droppedSimulationSeconds.toFixed(3)} s`);
    }
    const results = report.measurements.filter(r => r.scene.id === scene.id);
    const hashes = new Set(results.map(r => r.setup.geometryHash));
    if (hashes.size !== 1) throw new Error('Ground/rock geometry differs between matched workloads');
    const metrics = ['fps', 'p95', 'p99', 'renderMs', 'simulationMsPerStep', 'simulationRate', 'droppedSimulationSeconds'].map(key => {
      const before = results.filter(r => r.side === 'before').map(r => r[key]), after = results.filter(r => r.side === 'after').map(r => r[key]);
      const a = median(before), b = median(after);
      return { metric: key, before: a, after: b, changePercent: a ? (b / a - 1) * 100 : null,
        beforeRange: [Math.min(...before), Math.max(...before)], afterRange: [Math.min(...after), Math.max(...after)],
        rangesOverlap: Math.min(...before) <= Math.max(...after) && Math.min(...after) <= Math.max(...before) };
    });
    report.summaries.push({ scene, metrics });
    writeFileSync(reportFile, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ scene: scene.id, metrics }, null, 2));
  }
}
