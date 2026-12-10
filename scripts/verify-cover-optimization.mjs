import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';

// Accept the immutable pre-optimization snapshot produced by benchmark-cover.mjs, or another checkout.
const before = resolve(process.argv[2] ?? 'artifacts/cover-frame-benchmark/source-42306263e0ea');
const after = resolve(process.argv[3] ?? '.');
async function source(root) {
  const load = name => import(pathToFileURL(join(root, `src/${name}.ts`)));
  return { ...await load('simulation'), ...await load('navigation'), ...await load('tuning'), ...await load('config') };
}
const versions = await Promise.all([source(before), source(after)]);
const scenes = [
  { id: 'rifles-cover', count: 500, map: 'canyon' },
  { id: 'shotguns-cover', count: 100, map: 'terraces', shotgun: true },
  { id: 'rockets-blasts-airborne', count: 100, map: 'canyon', rockets: true, blasts: true },
  { id: 'trucks', count: 100, map: 'canyon', trucks: true },
  { id: 'controlled-opposing-movement', count: 30, map: 'canyon', controlled: true },
  { id: 'flat-no-cover', count: 500 },
];
function make(v, scene) {
  const tuning = { ...v.DEFAULT_TUNING, count: scene.count, columns: Math.ceil(Math.sqrt(scene.count)) };
  const world = scene.map ? v.prepareTerrain(tuning, 2, scene.map) : undefined;
  const equipment = [0, 1].map(() => ({ rifle: scene.shotgun ? 0 : 100, sniper: 0, shotgun: scene.shotgun ? 100 : 0, rocket: scene.rockets ? 100 : 0 }));
  const sim = new v.BattleSimulation(scene.count, 74319, v.CONFIG.capacity, tuning, world?.terrain, world?.navigation, equipment);
  sim.hp.fill(1e8, 0, sim.used);
  if (scene.trucks) sim.queue({ type: 'deployVehicles', vehicle: 0, teams: 3, x: 0, z: 0, radius: 100, limit: 12 });
  if (scene.controlled) sim.setInfantryController({ name: 'Equivalence movement', decisionInterval: 15,
    decide(s, id) { const i = s.byId.get(id); return { moveTo: { x: i % 2 ? 4 : -4, z: s.team[i] ? 8 : -8 }, aimAt: 0, fire: false }; } });
  return sim;
}
function digest(s) {
  const hash = createHash('sha256');
  const arrays = (object, names, length) => { for (const name of names) {
    const a = object[name]; if (!ArrayBuffer.isView(a)) continue;
    hash.update(name); hash.update(Buffer.from(a.buffer, a.byteOffset, (length ?? a.length) * a.BYTES_PER_ELEMENT));
  } };
  arrays(s, ['id', 'x', 'y', 'z', 'hp', 'radius', 'velocityX', 'velocityY', 'velocityZ', 'target', 'weapon', 'inventory', 'facing', 'grounded', 'aimYaw', 'aimElevation', 'aimStill', 'nextFire', 'nextSearch'], s.used);
  for (const pool of [s.projectiles, s.rockets]) arrays(pool, ['x', 'y', 'z', 'dx', 'dy', 'dz', 'remaining', 'damage', 'owner', 'team', 'weapon', 'bounces', 'travelled'], pool.count);
  arrays(s.vehicles, Object.keys(s.vehicles).filter(key => ArrayBuffer.isView(s.vehicles[key])));
  hash.update(JSON.stringify([s.tick, s.time, [...s.alive], s.result, s.totalShots, s.projectiles.count, s.rockets.count,
    s.terrain.cover.objects.map(o => [o.id, o.hp, o.state])]));
  return hash.digest('hex');
}
const results = [];
for (const scene of scenes) {
  const sims = versions.map(v => make(v, scene));
  let checks = 0;
  for (let tick = 0; tick < 1200; tick++) {
    for (const s of sims) {
      if (scene.blasts && tick % 120 === 60) {
        const o = s.terrain.cover.objects[Math.floor(tick / 120) % s.terrain.cover.objects.length];
        if (o) s.queue({ type: 'explode', x: o.x, y: o.base + 0.5, z: o.z, radius: 4, damage: 100, impulse: 10 });
      }
      s.step();
    }
    if (tick % 30 === 29) { assert.equal(digest(sims[1]), digest(sims[0]), `${scene.id}: exact state diverged at tick ${tick + 1}`); checks++; }
  }
  const result = { scene: scene.id, ticks: 1200, exactStateChecks: checks, hash: digest(sims[0]), cover: sims[0].terrain.cover.objects.length };
  results.push(result); console.log(JSON.stringify(result));
}
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/cover-optimization-equivalence.json', JSON.stringify({ before, after, passed: true, results }, null, 2));
