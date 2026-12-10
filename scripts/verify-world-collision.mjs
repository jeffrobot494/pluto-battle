// Exact-state equivalence between two source trees, for behaviour-preserving collision refactors.
// Usage: node --experimental-strip-types --no-warnings scripts/verify-world-collision.mjs [before-root] [after-root]
// `before` defaults to the immutable world-collision baseline snapshot (see world-collision.md).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';

const before = resolve(process.argv[2] ?? 'artifacts/world-collision-baseline/source-58be67b');
const after = resolve(process.argv[3] ?? '.');
const only = process.env.SCENES?.split(',');
async function source(root) {
  const load = path => import(pathToFileURL(join(root, `src/${path}.ts`)));
  const v = { ...await load('simulation'), ...await load('navigation'), ...await load('tuning'), ...await load('config'), ...await load('equipment') };
  const { loadModel } = await load('ai/model-file');
  const { installSideModels } = await load('ai/game-controllers');
  v.model = await loadModel('ai/weights/v6.json', ['sniper-range', 'rocket-crowd']);
  v.installSideModels = installSideModels;
  return v;
}
const versions = await Promise.all([source(before), source(after)]);
const mix = { rifle: 50, sniper: 20, shotgun: 20, rocket: 30 };
const scenes = [
  // The six scenes of verify-cover-optimization.mjs.
  { id: 'rifles-cover', count: 500, map: 'canyon', immortal: true },
  { id: 'shotguns-cover', count: 100, map: 'terraces', equipment: { rifle: 0, shotgun: 100 }, immortal: true },
  { id: 'rockets-blasts-airborne', count: 100, map: 'canyon', equipment: { rocket: 100 }, blasts: true, immortal: true },
  { id: 'trucks', count: 100, map: 'canyon', trucks: true, immortal: true },
  { id: 'controlled-opposing-movement', count: 30, map: 'canyon', controlled: true, immortal: true },
  { id: 'flat-no-cover', count: 500, immortal: true },
  // Model-driven cover seeking, mixed weapons, real deaths and corpses.
  { id: 'model-cover-mixed', count: 40, map: 'canyon', equipment: mix, models: [true, true] },
  { id: 'model-vs-builtin-trucks', count: 40, map: 'terraces', equipment: mix, models: [true, false], trucks: true },
  // Smoke participates in sight, launch lanes and rocket flight, not bolt flight.
  { id: 'smoke-mixed', count: 80, map: 'terraces', equipment: mix, smoke: true },
  // Ordinary shots pass through allies; rockets still harm them.
  { id: 'friendly-pass-through', count: 150, map: 'canyon', equipment: mix, friendlyBlocking: false, blasts: true },
  { id: 'jumpjets', count: 60, map: 'canyon', equipment: { rifle: 100, jumpjets: 100 } },
  { id: 'flat-mixed-deaths', count: 200, equipment: mix },
];
function make(v, scene) {
  const tuning = { ...v.DEFAULT_TUNING, count: scene.count, columns: Math.ceil(Math.sqrt(scene.count)) };
  const world = scene.map ? v.prepareTerrain(tuning, 2, scene.map) : undefined;
  const equipment = [0, 1].map(() => ({ ...v.defaultEquipment()[0], rifle: 100, sniper: 0, shotgun: 0, rocket: 0, ...scene.equipment }));
  const sim = new v.BattleSimulation(scene.count, 74319, v.CONFIG.capacity, tuning, world?.terrain, world?.navigation, equipment);
  if (scene.immortal) sim.hp.fill(1e8, 0, sim.used);
  if (scene.friendlyBlocking === false) sim.friendlyBlocking = false;
  if (scene.trucks) sim.queue({ type: 'deployVehicles', vehicle: 0, teams: 3, x: 0, z: 0, radius: 100, limit: 12 });
  if (scene.controlled) sim.setInfantryController({ name: 'Equivalence movement', decisionInterval: 15,
    decide(s, id) { const i = s.byId.get(id); return { moveTo: { x: i % 2 ? 4 : -4, z: s.team[i] ? 8 : -8 }, aimAt: 0, fire: false }; } });
  if (scene.models) v.installSideModels(sim, scene.models.map(m => m ? v.model : null), scene.models);
  return sim;
}
function digest(s) {
  const hash = createHash('sha256');
  const arrays = (object, names, length) => { for (const name of names) {
    const a = object[name]; if (!ArrayBuffer.isView(a)) continue;
    hash.update(name); hash.update(Buffer.from(a.buffer, a.byteOffset, (length ?? a.length) * a.BYTES_PER_ELEMENT));
  } };
  arrays(s, ['id', 'x', 'y', 'z', 'hp', 'radius', 'velocityX', 'velocityY', 'velocityZ', 'target', 'weapon', 'inventory', 'facing', 'grounded', 'aimYaw', 'aimElevation', 'aimStill', 'nextFire', 'nextSearch', 'pendingDamage', 'blockedUntil', 'flankState'], s.used);
  for (const pool of [s.projectiles, s.rockets]) arrays(pool, ['x', 'y', 'z', 'dx', 'dy', 'dz', 'remaining', 'damage', 'owner', 'team', 'weapon', 'bounces', 'travelled'], pool.count);
  arrays(s.vehicles, Object.keys(s.vehicles).filter(key => ArrayBuffer.isView(s.vehicles[key])));
  arrays(s.intents, Object.keys(s.intents).filter(key => ArrayBuffer.isView(s.intents[key])));
  hash.update(JSON.stringify([s.tick, s.time, [...s.alive], s.result, s.totalShots, s.totalBlockedShots, s.totalProjectileHits, s.totalProjectileImpacts,
    s.totalExplosions, s.totalSidesteps, s.projectiles.count, s.rockets.count, s.totalDeaths, s.terrain.cover.objects.map(o => [o.id, o.hp, o.state])]));
  return hash.digest('hex');
}
const results = [];
for (const scene of scenes) {
  if (only && !only.includes(scene.id)) continue;
  const sims = versions.map(v => make(v, scene));
  let checks = 0;
  const started = performance.now();
  for (let tick = 0; tick < 1200; tick++) {
    for (const s of sims) {
      if (scene.blasts && tick % 120 === 60) {
        const o = s.terrain.cover.objects[Math.floor(tick / 120) % s.terrain.cover.objects.length];
        if (o) s.queue({ type: 'explode', x: o.x, y: o.base + 0.5, z: o.z, radius: 4, damage: 100, impulse: 10 });
      }
      if (scene.smoke && tick % 300 === 90) s.queue({ type: 'ability', ability: 'smoke', teams: tick % 600 === 90 ? 1 : 2, x: 0, z: 0, radius: 6 });
      s.step();
    }
    if (tick % 30 === 29) { assert.equal(digest(sims[1]), digest(sims[0]), `${scene.id}: exact state diverged at tick ${tick + 1}`); checks++; }
  }
  const s = sims[0];
  const result = { scene: scene.id, ticks: 1200, exactStateChecks: checks, hash: digest(s), cover: s.terrain.cover.objects.length,
    destroyed: s.terrain.cover.objects.filter(o => o.state === 2).length, deaths: s.totalDeaths, shots: s.totalShots, blocked: s.totalBlockedShots,
    explosions: s.totalExplosions, rockets: s.totalRockets, trucks: s.vehicles.count, ms: Math.round(performance.now() - started) };
  results.push(result); console.log(JSON.stringify(result));
}
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/world-collision-equivalence.json', JSON.stringify({ before, after, passed: true, results }, null, 2));
