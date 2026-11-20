// Soldier-AI cost at army scale: per-step time for legacy vs model control, with the model's time split into
// shared summaries (threat map), per-soldier observation (candidates, raycasts), inference, and everything else
// (navigation, steering, combat — the game itself).
//   node --experimental-strip-types --no-warnings scripts/ai-bench.ts [--count 500] [--weights ai/weights/v4.json] [--ticks 900] [--seeds 3,11]
import { INFANTRY_ITEM_ID } from '../src/equipment.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { prepareTerrain } from '../src/navigation.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { loadModel } from '../src/ai/model-file.ts';
import { ModelController } from '../src/ai/model-controller.ts';

const arg = (name: string, fallback: string) => { const n = process.argv.indexOf(`--${name}`); return n > 0 ? process.argv[n + 1] : fallback; };
const count = Number(arg('count', '500')), ticks = Number(arg('ticks', '900'));
const seeds = arg('seeds', '3,11').split(',').map(Number), modes = arg('modes', '0,1,3').split(',').map(Number);
const model = await loadModel(arg('weights', 'ai/weights/v4.json'), arg('skills', '').split(',').filter(Boolean));
const inventory = arg('weapons', '').split(',').filter(Boolean).reduce((mask, name) => {
  if (!(name in INFANTRY_ITEM_ID)) throw new Error(`Unknown item ${name}`);
  return mask | (1 << INFANTRY_ITEM_ID[name as keyof typeof INFANTRY_ITEM_ID]);
}, 0);
const every = Number(arg('every', '3'));
if (!Number.isInteger(every) || every < 1) throw new Error('--every must be a positive integer');

const stat = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y), mean = s.reduce((x, y) => x + y, 0) / (s.length || 1);
  return { mean: +mean.toFixed(3), p50: +(s[Math.floor(s.length / 2)] ?? 0).toFixed(3), p99: +(s[Math.floor(s.length * 0.99)] ?? 0).toFixed(3), max: +(s.at(-1) ?? 0).toFixed(3) };
};

/** Mode: which teams the model controls (0 = none, legacy everywhere; 1 = team 0; 3 = both). */
function run(teams: number) {
  const steps: number[] = [], worst: { ms: number; tick: number; decisions: number; raysPerDecision: number; decideMs: number; observeMs: number }[] = [];
  let shared = 0, observe = 0, decide = 0, decisions = 0, raycasts = 0, wide = 0, cells = 0, total = 0, measured = 0;
  for (const seed of seeds) {
    const tuning = { ...DEFAULT_TUNING, count, columns: Math.ceil(Math.sqrt(count)) };
    const { terrain, navigation } = prepareTerrain(tuning, seed);
    const sim = new BattleSimulation(count, seed, count * 2 + 64, tuning, terrain, navigation);
    if (inventory) for (let i = 0; i < sim.used; i++) if (i % every === 0) { sim.inventory[i] |= inventory; sim.skills[i] |= inventory; }
    let controller: ModelController | null = null;
    if (teams) {
      controller = new ModelController(model);
      // Time decide() by wrapping it; the Battlefield's own profile splits out shared summaries and observation.
      const rawDecide = controller.decide.bind(controller), rawPrepare = controller.prepare.bind(controller);
      controller.decide = (s, id) => { const t = performance.now(); const r = rawDecide(s, id); decide += performance.now() - t; return r; };
      controller.prepare = (s) => { rawPrepare(s); controller!.field!.profile = true; };
      sim.setInfantryController(controller, teams);
    }
    for (let n = 0; n < ticks && sim.result === 'running'; n++) {
      const before = sim.totalDecisions, d0 = decide, o0 = controller?.field?.cost.candidates ?? 0, rays = controller?.field?.cost.raycasts ?? 0, t = performance.now(); sim.step(); const ms = performance.now() - t;
      if (n >= 60) { steps.push(ms); total += ms; measured++; worst.push({ ms: +ms.toFixed(1), tick: sim.tick, decisions: sim.totalDecisions - before, decideMs: +(decide - d0).toFixed(1), observeMs: +((controller?.field?.cost.candidates ?? 0) - o0).toFixed(1), raysPerDecision: Math.round(((controller?.field?.cost.raycasts ?? 0) - rays) / Math.max(1, sim.totalDecisions - before)) }); worst.sort((a, b) => b.ms - a.ms); worst.length = Math.min(worst.length, 5); }
    }
    if (controller?.field) {
      const c = controller.field.cost;
      shared += c.shared; observe += c.candidates; decisions += c.decisions; raycasts += c.raycasts; wide += c.wideScans; cells += c.cells;
    }
  }
  const perStep = (ms: number) => +(ms / (steps.length + 60 * seeds.length)).toFixed(3);
  return {
    mode: teams === 0 ? 'legacy both' : teams === 1 ? 'model team 0' : 'model both',
    step: stat(steps), worst,
    ...(teams ? {
      perStepMs: { shared: perStep(shared), observe: perStep(observe), inference: perStep(decide - observe), game: +((total / measured) - perStep(shared + decide)).toFixed(3) },
      perDecisionUs: { observe: +(observe / decisions * 1000).toFixed(1), inference: +((decide - observe) / decisions * 1000).toFixed(1) },
      decisionsPerStep: +(decisions / (steps.length + 60 * seeds.length)).toFixed(1), raycastsPerDecision: +(raycasts / decisions).toFixed(1), cellsPerDecision: Math.round(cells / decisions), wideScanShare: +(wide / decisions).toFixed(3),
    } : {}),
  };
}

console.log(`ai-bench: ${count} vs ${count}, ${ticks} ticks, seeds ${seeds.join(',')}, ${model.name}`);
for (const teams of modes) console.log(JSON.stringify(run(teams)));
