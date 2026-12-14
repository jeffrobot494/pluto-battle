import { mkdir, writeFile } from 'node:fs/promises';
import { BattleSimulation } from '../src/simulation.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { WEAPON_ID } from '../src/config.ts';
import { vehicleTypeOf } from '../src/vehicle-types.ts';
import { NEUTRAL_VEHICLE } from '../src/vehicles.ts';

const count = 20, seeds = Array.from({ length: 12 }, (_, n) => 74319 + n * 139);
const kinds = ['zenobian-tank', 'sectoid-tank', 'terran-tank'];
const reports = [];
for (const seed of seeds) for (const encounter of ['infantry', 'mixed', 'siege']) {
  const sim = new BattleSimulation(count, seed, 100, {
    ...DEFAULT_TUNING, seed, count, columns: 5, frontline: 8, columnSpacing: 1.23, rowSpacing: 1.18,
  });
  // Matched opponents bring launchers. In the siege stress case one army fights with rifles alone.
  if (encounter !== 'siege') {
    for (let i = 0; i < sim.used; i++) if (i % count < 2) sim.inventory[i] |= 1 << WEAPON_ID.rocket;
  }
  const racks = [];
  if (encounter === 'mixed') for (const [n, kind] of kinds.entries()) {
    const z = (n + seed) % 2 ? 6 : -6, x = (n - 1) * 8;
    sim.vehicles.spawnEmpty(x, z, z > 0 ? Math.PI : 0, vehicleTypeOf(kind), { localId: kind });
    racks.push({ id: `rack-${n}`, x: x + 3.3, z, kind: n % 2 ? 'sniper' : 'rocket', count: 2 });
  }
  if (encounter === 'siege') {
    const z = seed % 2 ? -5.7 : 5.7;
    sim.vehicles.spawnEmpty(0, z, z > 0 ? Math.PI : 0, vehicleTypeOf('terran-tank'), { localId: 'siege' });
  }
  sim.enableBattleAssets(racks);
  const boarded = new Map(), destroyed = new Set();
  let firstBoarding = null;
  const start = performance.now();
  for (let n = 0; n < 3600 && sim.result === 'running'; n++) {
    sim.step();
    const f = sim.vehicles;
    for (const id of f.authoredIds.values()) {
      const v = f.byId.get(id);
      if (v === undefined) { destroyed.add(id); continue; }
      if (!boarded.has(id) && f.team[v] !== NEUTRAL_VEHICLE) {
        boarded.set(id, f.team[v]);
        firstBoarding ??= sim.time;
      }
    }
  }
  reports.push({ seed, encounter, outcome: sim.result, casualties: [count - sim.alive[0], count - sim.alive[1]], firstBoarding,
    boarded: boarded.size, destroyed: destroyed.size, uncrewed: sim.vehicles.authoredIds.size - boarded.size - [...destroyed].filter(id => !boarded.has(id)).length,
    rocketsSpent: sim.totalRockets, stallEvents: sim.vehicles.metrics.stuck, tickMs: (performance.now() - start) / sim.tick });
}
const summary = ['infantry', 'mixed', 'siege'].map(encounter => {
  const rows = reports.filter(row => row.encounter === encounter), boarded = rows.filter(row => row.firstBoarding !== null);
  const mean = (field, source = rows) => source.length ? source.reduce((sum, row) => sum + row[field], 0) / source.length : null;
  return { encounter, runs: rows.length, casualties: rows.reduce((sum, row) => sum + row.casualties[0] + row.casualties[1], 0) / rows.length,
    averageFirstBoarding: mean('firstBoarding', boarded), boardingsPerBattle: mean('boarded'), uncrewedPerBattle: mean('uncrewed'),
    rocketsPerBattle: mean('rocketsSpent'), stallEventsPerBattle: mean('stallEvents'), averageTickMs: mean('tickMs'),
    resolved: rows.filter(row => row.outcome !== 'running').length };
});
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/campaign-expansion-balance.json', JSON.stringify({ summary, reports }, null, 2) + '\n');
console.table(summary);
