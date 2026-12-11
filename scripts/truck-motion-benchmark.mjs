import { CONFIG } from '../src/config.ts';
import { prepareTerrain } from '../src/navigation.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';

// Headless fixed-tick CPU check. Keep both armies alive and measure only after deployment and warm-up.
function measure(map, count) {
  const tuning = { ...DEFAULT_TUNING, count, columns: Math.ceil(Math.sqrt(count)), halfWidth: 40, halfDepth: 52 };
  const world = map === 'flat' ? undefined : prepareTerrain(tuning, CONFIG.seed, map);
  const sim = new BattleSimulation(count, CONFIG.seed, CONFIG.capacity, tuning, world?.terrain, world?.navigation);
  const f = sim.vehicles, steps = [], plans = [];
  sim.hp.fill(1e8, 0, sim.used);
  for (const teams of [1, 2]) sim.queue({ type: 'deployTrucks', x: 0, z: 0, radius: 100, teams, limit: 24 });
  let ticks = 0, fast = 0, slow = 0, speed = 0, peakDecisions = 0, startContacts = 0;
  for (let n = 0; n < 900; n++) {
    for (let j = 0; j < f.count; j++) f.hp[f.active[j]] = tuning.truckHealth;
    const before = f.metrics.planningMs, decisions = f.metrics.decisions;
    const start = performance.now();
    sim.step();
    const elapsed = performance.now() - start;
    if (n < 300) { startContacts = f.metrics.contacts; continue; }
    steps.push(elapsed);
    plans.push(f.metrics.planningMs - before);
    peakDecisions = Math.max(peakDecisions, f.metrics.decisions - decisions);
    for (let j = 0; j < f.count; j++) {
      const v = f.active[j], actual = Math.hypot(f.x[v] - f.previousX[v], f.z[v] - f.previousZ[v]) / CONFIG.step;
      ticks++; speed += actual; fast += actual >= 7; slow += actual < 2;
    }
  }
  const stats = values => {
    values.sort((a, b) => a - b);
    return { mean: values.reduce((a, b) => a + b, 0) / values.length, p95: values[Math.floor(values.length * 0.95)], p99: values[Math.floor(values.length * 0.99)] };
  };
  return { map, soldiers: sim.used, trucks: f.count, foot: f.ride.subarray(0, sim.used).filter(v => v < 0).length,
    speed: speed / ticks, fastPct: fast * 100 / ticks, slowPct: slow * 100 / ticks, contacts: f.metrics.contacts - startContacts,
    peakDecisions, planningMs: stats(plans), simulationMs: stats(steps) };
}

for (const count of [250, 600, 1100]) for (const map of ['flat', 'canyon']) {
  console.log(JSON.stringify(measure(map, count), (_, v) => typeof v === 'number' ? +v.toFixed(3) : v));
}
