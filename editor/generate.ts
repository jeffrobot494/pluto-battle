import { makeLevel, makeGroup, type Level, type EnemyGroup, type DailySetup } from '../src/content.ts';
import { random } from '../src/random.ts';
import { levelTerrain, largestRegion, missionTuning } from '../src/mission.ts';
import { vehiclePlacementIssue } from '../src/battlefield-placement.ts';
import { coverPlacementIssue } from '../src/navigation.ts';
import { vehicleKeyOf, VEHICLE_TYPES } from '../src/vehicle-types.ts';
import type { TuningDefaults } from '../src/tuning.ts';

export function battleDate(now = new Date(), offset = 0) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23' }).formatToParts(now);
  const get = (key: string) => Number(parts.find(p => p.type === key)!.value);
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day') + offset - Number(get('hour') < 7))).toISOString().slice(0, 10);
}

export function seeded(seed: number) {
  const rng = random(seed);
  const count = () => 25 + Math.floor(976 * rng());
  const a = count(), b = count();
  return {
    seed, a, b, size: Math.max(96, Math.ceil(Math.sqrt(a + b) * 4)), vehicles: 35, strength: 60, weapons: 45,
    terrain: 'canyon', biome: 'canyon', density: 65, hills: 25, style: 'human' as DailySetup['style'], piece: 'barricade' as DailySetup['piece']
  };
}
export type Controls = ReturnType<typeof seeded>;
export const total = (groups: EnemyGroup[]) => groups.reduce((n, g) => n + g.count, 0);
export function asSide(source: Level, side: 'A' | 'B') {
  const level = structuredClone(source), d = level.daily!;
  if (side === 'B') [level.groups, d.friendly] = [d.friendly, level.groups];
  level.zones = d.friendly.map(g => g.position);
  level.spawn = level.zones[0];
  level.testArmy.count = total(d.friendly);
  return level;
}

export function generate(c: Controls, defaults: TuningDefaults = {}) {
  const rng = random(c.seed ^ 0x589a);
  const l = makeLevel(), size = c.size;
  l.id = 'daily-' + c.seed;
  l.name = ['Lorem', 'Dolor', 'Magna', 'Amet'][Math.floor(rng() * 4)] + ' ' + ['Ipsum', 'Sit', 'Elit', 'Porta'][Math.floor(rng() * 4)] + ' · ' + c.seed;
  l.description = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.';
  l.terrain = c.terrain; l.biome = c.biome; l.width = l.length = size; l.seed = c.seed;
  l.spawnMode = 'choice'; l.testArmy.count = c.a; l.testArmy.credits = 0;
  l.cover = { density: c.density / 100, hills: c.hills / 100, placements: [] };
  const { vehicles, strength, weapons, style, piece } = c;
  l.daily = { friendly: [], limits: { A: [50, 10], B: [50, 10] }, vehicles, strength, weapons, style, piece };
  const ground = () => levelTerrain(l, defaults);
  // Find the connected approaches through the middle third. Favor narrow lanes
  // with room for a defensive line on both banks.
  function lanes() {
    const { navigation: nav } = ground(), region = largestRegion(nav);
    const points: { x: number; z: number }[] = [];
    for (let i = 0; i < nav.regions.length; i++) if (nav.regions[i] === region) points.push({ x: nav.x(i), z: nav.z(i) });
    if (!points.length) throw Error('No connected ground. Increase map size.');
    return { nav, region, points };
  }
  let land = lanes();
  const nearest = (x: number, z: number) => land.points.reduce((best, p) =>
    (p.x - x) ** 2 + (p.z - z) ** 2 < (best.x - x) ** 2 + (best.z - z) ** 2 ? p : best);
  const fronts = [-.27, 0, .27].map(f => {
    const lane = land.points.filter(p => Math.abs(p.x - size * f) < size * .13);
    const rows = [-.1, -.05, 0, .05, .1].map(z => lane.filter(p => Math.abs(p.z - size * z) < size * .025));
    const row = rows.filter(r => r.length > 2).sort((a, b) => a.length - b.length)[0];
    return row?.[Math.floor(row.length / 2)] ?? nearest(size * f, 0);
  });
  if (c.density) {
    for (const sign of [1, -1]) for (const front of fronts) {
      const x = front.x, z = front.z + sign * size * .13;
      const candidates = land.points.filter(p => Math.abs(p.x - x) < 7 && Math.abs(p.z - z) < 7);
      candidates.sort((a, b) => (a.x - x) ** 2 + (a.z - z) ** 2 - (b.x - x) ** 2 - (b.z - z) ** 2);
      for (const p of candidates) {
        const placement = { ...p, kind: piece, style, version: 1 as const, id: l.cover.placements.length + 1, angle: 0 };
        if (l.cover.placements.some(q => Math.hypot(p.x - q.x, p.z - q.z) < 8) || coverPlacementIssue(land.nav.terrain, placement)) continue;
        l.cover.placements.push(placement);
        break;
      }
    }
    // Recheck connectivity after the entire line has been placed.
    for (; ;) {
      try { land = lanes(); break; }
      catch (e) {
        if (!l.cover.placements.length || !(e instanceof Error)) throw e;
        const id = Number(/^Cover (\d+):/.exec(e.message)?.[1]);
        if (id) l.cover.placements = l.cover.placements.filter(p => p.id !== id);
        else if (e.message.startsWith('Authored cover')) l.cover.placements.pop();
        else throw e;
      }
    }
  }
  const taken: { x: number; z: number; radius: number }[] = [];
  l.emptyVehicles = [];
  const slope = missionTuning(l, defaults).truckSlope;
  function army(count: number, sign: number) {
    const side = sign === 1 ? 'A' : 'B';
    const n = Math.min(8, Math.max(2, Math.ceil(count / 55)));
    const groups = Array.from({ length: n }, (_, i) => {
      const target = fronts[i % 3], g = makeGroup(i);
      const x = target.x * .8 + (rng() - .5) * size * .08;
      const p = nearest(x, sign * size * (.22 + .085 * Math.floor(i / 3)) + target.z * .3);
      g.id = side + i; g.name = side + ' · ' + (i + 1);
      g.position = { x: Math.round(50 + 100 * p.x / size), z: Math.round(50 + 100 * p.z / size) };
      g.count = Math.floor(count / n) + Number(i < count % n);
      const special = Math.round(weapons * (.35 + .3 * rng()));
      g.equipment.sniper = Math.round(special * (.4 + .4 * rng()));
      g.equipment.rocket = special - g.equipment.sniper;
      return g;
    });
    const wanted = Math.round(count * vehicles / 1000);
    const candidates = land.points.filter(p => sign * p.z > size * .16 && sign * p.z < size * .45);
    const nearby = groups.map(g => {
      const x = (g.position.x / 100 - .5) * size, z = (g.position.z / 100 - .5) * size + sign * 5;
      return candidates.filter(p => Math.hypot(p.x - x, p.z - z) < size * .18)
        .sort((a, b) => (a.x - x) ** 2 + (a.z - z) ** 2 - (b.x - x) ** 2 - (b.z - z) ** 2);
    });
    for (let i = 0; i < wanted; i++) {
      const type = Math.floor((rng() * .55 + strength * .0045) * VEHICLE_TYPES.length);
      const kind = VEHICLE_TYPES[type], yaw = sign === 1 ? Math.PI : 0;
      const spot = nearby[i % n].find(p => groups.every(g => Math.hypot(p.x - (g.position.x / 100 - .5) * size, p.z - (g.position.z / 100 - .5) * size) > kind.reach + 2) && !vehiclePlacementIssue(land.nav, { ...p, yaw }, type, slope, taken, land.region));
      if (!spot) continue;
      taken.push({ ...spot, radius: kind.reach });
      l.emptyVehicles!.push({ ...spot, yaw, kind: vehicleKeyOf(type), id: side + '-v' + i });
    }
    return groups;
  }
  l.daily.friendly = army(c.a, 1); l.groups = army(c.b, -1);
  return asSide(l, 'A');
}
