// Ram appetite check: one crewed truck driving at enemy formations of different sizes and shapes.
// Reports how often the driver charges, how many it runs over, and what the crew and hull lose.
// Usage: node --experimental-strip-types --no-warnings scripts/truck-ram-scenarios.ts
import { BattleSimulation } from '../src/simulation.ts';
import { DEFAULT_TUNING, type TuningValues } from '../src/tuning.ts';
import { DRIVER, Maneuver } from '../src/vehicle-types.ts';

// Play tuning for AI baselines: health 20, range 18.
const PLAY: Partial<TuningValues> = { health: 20, range: 18 };

type Formation = { name: string; points: (z: number) => [number, number][] };
const blob = (n: number) => (z: number) => Array.from({ length: n }, (_, k) => {
  const ring = Math.floor(Math.sqrt(k)), angle = k * 2.399;
  return [Math.sin(angle) * ring * 0.9, z + Math.cos(angle) * ring * 0.9] as [number, number];
});
const line = (n: number) => (z: number) => Array.from({ length: n }, (_, k) => [(k - (n - 1) / 2) * 1.3, z] as [number, number]);
const FORMATIONS: Formation[] = [
  { name: 'single', points: z => [[0, z]] },
  { name: 'pair', points: z => [[0, z], [1, z + 0.4]] },
  { name: 'trio', points: blob(3) },
  { name: 'blob 6', points: blob(6) },
  { name: 'blob 12', points: blob(12) },
  { name: 'blob 20', points: blob(20) },
  { name: 'line 12', points: line(12) },
];

function run(formation: Formation, seed: number, lateral: number) {
  const sim = new BattleSimulation(0, seed, 256, { ...DEFAULT_TUNING, ...PLAY }), f = sim.vehicles;
  sim.weaponsEnabled = false;
  const crew = [sim.spawn(0, -0.75, -24), sim.spawn(0, 0.75, -24), sim.spawn(0, 0, -24.68)].map(id => sim.byId.get(id!)!);
  sim.queue({ type: 'deployTrucks', x: 0, z: -24, radius: 1.1, teams: 1, solo: false });
  sim.flushCommands();
  const v = f.ride[crew[0]];
  if (v === undefined || v < 0) throw new Error('crew did not board');
  f.setPose(v, lateral, -24, 0); f.vx[v] = 0; f.vz[v] = sim.tuning.truckSpeed * 0.7; f.due[v] = 0;
  const enemies = formation.points(4).map(([x, z]) => sim.spawn(1, x + lateral * 0.3, z)).filter(id => id !== null).map(id => sim.byId.get(id!)!);
  // A distant reserve keeps the battle alive after the formation falls.
  // Unarmed, so only the formation shoots at the truck.
  for (let k = 0; k < 4; k++) sim.inventory[sim.byId.get(sim.spawn(1, -12 + k * 8, 30)!)!] = 0;
  sim.weaponsEnabled = true;
  const crewHp0 = crew.reduce((s, i) => s + sim.hp[i], 0);
  let ramTicks = 0;
  for (let n = 0; n < 600 && f.hp[v] > 0; n++) {
    sim.step();
    if (f.mode[v] === Maneuver.Ram && f.seat(v, DRIVER) >= 0) ramTicks++;
  }
  const crewHp = crew.reduce((s, i) => s + Math.max(0, sim.hp[i]), 0);
  return {
    ramTicks, ramSeconds: ramTicks / 60, rams: f.metrics.rams, killed: enemies.filter(i => sim.hp[i] <= 0).length,
    crewLoss: (crewHp0 - crewHp) / crewHp0, crewDead: crew.filter(i => sim.hp[i] <= 0).length,
    hullLoss: 1 - f.hp[v] / f.maxHealth(v),
  };
}

console.log('formation  | charged | ram s | rams | killed | crew HP lost | crew dead | hull lost');
for (const formation of FORMATIONS) {
  const runs = [];
  for (const seed of [3, 11, 27, 41]) for (const lateral of [-2, 0, 2]) runs.push(run(formation, seed, lateral));
  const mean = (key: keyof typeof runs[0]) => runs.reduce((s, r) => s + r[key], 0) / runs.length;
  const charged = runs.filter(r => r.ramTicks > 0).length / runs.length;
  console.log(`${formation.name.padEnd(10)} | ${(charged * 100).toFixed(0).padStart(5)}%  | ${mean('ramSeconds').toFixed(1).padStart(5)} | ${mean('rams').toFixed(1).padStart(4)} | ${mean('killed').toFixed(1).padStart(6)} | ${(mean('crewLoss') * 100).toFixed(0).padStart(10)}%  | ${mean('crewDead').toFixed(2).padStart(9)} | ${(mean('hullLoss') * 100).toFixed(0).padStart(7)}%`);
}
