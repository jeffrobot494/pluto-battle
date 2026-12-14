import type { BattleSimulation } from './simulation.ts';
import { TUNING, type TuningValues } from './tuning.ts';
import type { DeploymentReport } from './vehicles.ts';
import { MAX_REACH, vehicleTypeOf } from './vehicle-types.ts';
import { vehiclePlacementIssue } from './battlefield-placement.ts';

export const BENCHMARK_SCENARIOS = [
  { id: 'infantry', label: 'Infantry baseline' },
  { id: 'packed', label: 'Packed trucks · both armies' },
  { id: 'infantry-spread', label: 'Infantry baseline · spread' },
  { id: 'sparse', label: 'Solo trucks · both armies' },
  { id: 'mixed', label: 'Mixed · trucks versus infantry' },
  { id: 'tanks', label: 'Contested racks and mixed tanks' },
] as const;
export type BenchmarkScenario = typeof BENCHMARK_SCENARIOS[number]['id'];
export function usesTrucks(mode: BenchmarkScenario) { return mode !== 'infantry' && mode !== 'infantry-spread'; }

const AREA_KEYS = new Set<string>(['halfWidth', 'halfDepth', 'frontline']);
const baseLimits = new Map(TUNING.filter(d => AREA_KEYS.has(d.key)).map(d => [d.key, d.max]));
/** Capture fixture only: lets a benchmark battlefield exceed the Tuning size limits by `area` (1 restores them). */
export function liftBenchmarkLimits(area: number) {
  for (const definition of TUNING) if (AREA_KEYS.has(definition.key)) definition.max = baseLimits.get(definition.key)! * Math.sqrt(area);
}

/** Keep matching formations for each infantry comparison. Use enough room to pull 1,000 separate trucks away. */
export function benchmarkTuning(tuning: TuningValues, mode: BenchmarkScenario, area = 1): TuningValues {
  const spread = mode === 'sparse' || mode === 'infantry-spread', side = Math.sqrt(area);
  return { ...tuning, count: 500, columns: 23, halfWidth: 42 * side, halfDepth: 54 * side, frontline: 8 * side, radius: Math.min(0.45, tuning.radius),
    columnSpacing: spread ? 2.35 : 1.4, rowSpacing: spread ? 1.88 : 1.16, jitterX: Math.min(0.04, tuning.jitterX), jitterZ: Math.min(0.06, tuning.jitterZ) };
}

/** Capture fixture only. Deployments, contact, turret fire, and destruction use the gameplay paths. */
export class VehicleBenchmark {
  private nextPaint = 0;
  private nextBlast = 12;
  private vulnerabilityEnds = 0;
  private readonly vulnerable = new Set<number>();
  private assetsPlaced = false;
  openingDeployment: DeploymentReport | null = null;

  readonly mode: BenchmarkScenario;
  constructor(mode: BenchmarkScenario) { this.mode = mode; }

  beforeStep(sim: BattleSimulation) {
    if (!usesTrucks(this.mode)) return;
    if (this.mode === 'tanks') {
      if (!this.assetsPlaced) this.placeAssets(sim);
      return;
    }
    const f = sim.vehicles, t = sim.tuning;
    if (!this.openingDeployment && f.lastDeployment?.id === 1) this.openingDeployment = f.lastDeployment;
    if (this.vulnerable.size && sim.time >= this.vulnerabilityEnds) this.vulnerable.clear();
    for (let n = 0; n < f.count; n++) {
      const v = f.active[n];
      if (f.hp[v] < t.truckHealth && !this.vulnerable.has(f.id[v])) f.hp[v] = t.truckHealth;
    }
    if (sim.time >= this.nextPaint && !f.pendingCrews) {
      sim.queue({ type: 'deployVehicles', vehicle: 0, x: 0, z: 0, radius: Math.hypot(sim.grid.halfWidth, sim.grid.halfDepth) + 1,
        teams: this.mode === 'mixed' ? 1 : 3, solo: this.mode === 'sparse' });
      this.nextPaint = sim.time + 25;
    }
    if (sim.time < this.nextBlast || f.count < 2 || t.truckBlastDamage <= 0) return;
    this.nextBlast = sim.time + 10;
    const reach = t.truckBlastRadius * 0.9, g = f.grid;
    let center = -1, best = -1;
    // Find a cluster without an all-pairs scan. Only nearby hulls are made vulnerable to the chain.
    for (let n = 0; n < Math.min(64, f.count); n++) {
      const v = f.active[(sim.tick + n * 17) % f.count], x = f.x[v], z = f.z[v];
      let neighbors = 0;
      for (let row = g.row(z - reach); row <= g.row(z + reach); row++) for (let col = g.column(x - reach); col <= g.column(x + reach); col++) {
        for (let j = g.heads[row * g.columns + col]; j >= 0; j = g.next[j]) {
          if ((f.x[j] - x) ** 2 + (f.z[j] - z) ** 2 < reach * reach && Math.abs(f.y[j] - f.y[v]) < reach * 0.4) neighbors++;
        }
      }
      if (neighbors > best) { center = v; best = neighbors; }
    }
    if (center < 0) return;
    const x = f.x[center], y = f.y[center], z = f.z[center];
    const neighbors: number[] = [];
    for (let row = g.row(z - reach); row <= g.row(z + reach); row++) for (let col = g.column(x - reach); col <= g.column(x + reach); col++) {
      for (let v = g.heads[row * g.columns + col]; v >= 0; v = g.next[v]) {
        if ((f.x[v] - x) ** 2 + (f.z[v] - z) ** 2 < reach * reach && Math.abs(f.y[v] - y) < reach * 0.4) neighbors.push(v);
      }
    }
    for (const v of [center, ...neighbors.filter(v => v !== center).slice(0, 9)]) {
      f.hp[v] = Math.min(f.hp[v], t.truckBlastDamage * 0.8);
      this.vulnerable.add(f.id[v]);
    }
    this.vulnerabilityEnds = sim.time + 0.65;
    sim.queue({ type: 'explode', x, y: y + 0.46, z, radius: 0.5, damage: t.truckBlastDamage, impulse: 0 });
  }

  private placeAssets(sim: BattleSimulation) {
    this.assetsPlaced = true;
    const kinds = ['zenobian-tank', 'sectoid-tank', 'terran-tank'] as const;
    const racks: { id: string; kind: 'rocket'; x: number; z: number; count: number }[] = [];
    for (const [n, key] of kinds.entries()) for (const side of [0, 1]) {
      const type = vehicleTypeOf(key), x = (n - 1) * 12, z = side ? -3.8 : 3.8;
      for (const dx of [0, -2, 2, -4, 4]) {
        const pose = { x: x + dx, z, yaw: side ? 0 : Math.PI };
        if (!sim.collision.clearVehicleFootprint(pose.x, pose.z, MAX_REACH) ||
          sim.navigation && vehiclePlacementIssue(sim.navigation, pose, type, sim.tuning.truckSlope)) continue;
        sim.vehicles.spawnEmpty(pose.x, pose.z, pose.yaw, type, { localId: `bench-${key}-${side}` });
        break;
      }
      const rx = x + 5;
      if (sim.collision.static.canOccupy(rx, z, sim.tuning.radius))
        racks.push({ id: `bench-rack-${n}-${side}`, kind: 'rocket', x: rx, z, count: 12 });
    }
    sim.enableBattleAssets(racks);
  }
}
