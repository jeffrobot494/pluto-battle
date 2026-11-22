import test from 'node:test';
import assert from 'node:assert/strict';
import { COVER_KINDS, coverPieces, validCoverSettings, type CoverKind, type CoverStyle } from '../src/cover.ts';
import { Terrain } from '../src/terrain.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { prepareTerrain } from '../src/navigation.ts';
import { stateHash, ReplayPlayer, ReplayRecorder, type ReplayHeader } from '../src/replay.ts';
import { CoverRenderer } from '../src/cover-renderer.ts';
import * as THREE from 'three';
import { sampleLibrary, parseLibrary } from '../src/content.ts';
import { TruckGraph, needsTruckGraph } from '../src/truck-navigation.ts';

function fixture(kind: CoverKind = 'barricade', style: CoverStyle = 'human') {
  const terrain = Terrain.flat();
  terrain.rebuild();
  terrain.cover.add({ id: 1, kind, style, x: 0, z: 0, angle: 0, version: 1 });
  const sim = new BattleSimulation(0, 74319, 64, undefined, terrain);
  sim.spawn(0, -12, -12); sim.spawn(1, 12, 12); sim.weaponsEnabled = false;
  return sim;
}

test('both cover kits use real shared geometry for infantry, vehicles and line of sight', () => {
  for (const style of ['human', 'sectoid'] as const) for (const kind of COVER_KINDS) {
    const sim = fixture(kind, style), t = sim.terrain;
    assert.ok(coverPieces(kind, style, 0).some(p => p.solid));
    assert.equal(t.canStand(0, 0, 0.29), false, `${style} ${kind}`);
    assert.equal(t.canTraverse(0, -4, 0, 4, 0.29), false);
    assert.equal(t.driveClear(0, -4, 0, 4, 0.8, 1), false);
    assert.ok(t.raycast(0, 0.5, -4, 0, 0, 1, 8) < 4.5);
    assert.equal(t.visible(0, 3, -4, 0, 3, 4), true);
    assert.equal(t.canTraverse(5, -4, 5, 4, 0.29), true);
  }
});

test('cover absorbs actual bolts; destruction publishes collision and navigation at the tick boundary', () => {
  const sim = fixture('cargo');
  const center = sim.terrain.cell(0, 0);
  assert.equal(sim.navigation!.walkable[center], 0);
  sim.projectiles.add(0, 0.5, -3, 0, 0, 1, 120, 10, 210, sim.id[0], 0, 0);
  for (let tick = 0; tick < 3; tick++) sim.step();
  assert.equal(sim.terrain.cover.objects[0].state, 2);
  assert.equal(sim.projectiles.count, 0);
  assert.equal(sim.terrain.canStand(0, 0, 0.29), true);
  assert.equal(sim.navigation!.walkable[center], 1);
});

test('Sectoid reflector normals curve no rays: a straight bolt gets one physical bounce', () => {
  const sim = fixture('spire', 'sectoid');
  sim.projectiles.add(0, 0.6, -3, 0, 0, 1, 120, 12, 9, sim.id[0], 0, 0);
  for (let tick = 0; tick < 2; tick++) sim.step();
  assert.equal(sim.projectiles.count, 1);
  assert.equal(sim.projectiles.bounces[0], 1);
  assert.ok(sim.projectiles.dz[0] < 0);
  assert.ok(Math.abs(Math.hypot(sim.projectiles.dx[0], sim.projectiles.dy[0], sim.projectiles.dz[0]) - 1) < 1e-6);
  assert.equal(sim.projectiles.owner[0], sim.id[0]);
  assert.ok(Math.abs(sim.projectiles.damage[0] - 9 * 0.65) < 1e-6);
  for (let tick = 0; tick < 20; tick++) sim.step();
  assert.equal(sim.projectiles.count, 0);
});

test('shield damage flickers without opening collision, then field off is a real gap', () => {
  const sim = fixture('barricade', 'sectoid'), c = sim.terrain.cover;
  c.damage(0, 240); c.commit();
  assert.equal(c.objects[0].state, 1);
  assert.equal(sim.terrain.visible(0, 0.5, -3, 0, 0.5, 3), false);
  c.damage(0, 240); c.commit();
  assert.equal(c.objects[0].state, 2);
  assert.equal(sim.terrain.visible(0, 0.5, -3, 0, 0.5, 3), true);
  assert.equal(sim.terrain.canTraverse(0, -3, 0, 3, 0.29), true);
});

test('explosions destroy fragile cover, preserve rocks/wrecks, and reset in independent battles', () => {
  const sim = fixture('cargo'), pristine = fixture('cargo');
  const hash = stateHash(sim);
  sim.queue({ type: 'explode', x: 0, y: 0.5, z: 0, radius: 4, damage: 100, impulse: 0 }); sim.step();
  assert.equal(sim.terrain.cover.objects[0].state, 2);
  assert.equal(pristine.terrain.cover.objects[0].state, 0);
  assert.notEqual(hash, stateHash(sim));
  for (const kind of ['boulder', 'spire', 'wreck'] as const) {
    const t = fixture(kind); t.terrain.cover.blast(0, 0.5, 0, 10, 999); t.terrain.cover.commit();
    assert.equal(t.terrain.cover.objects[0].state, 0);
  }
});

test('seeded mixed cover preserves deployment and connected paths and supports cover-free old fixtures', () => {
  const a = prepareTerrain(DEFAULT_TUNING, 2, 'canyon');
  const b = prepareTerrain(DEFAULT_TUNING, 2, 'canyon');
  assert.ok(a.terrain.cover.objects.length >= 12);
  assert.deepEqual(a.terrain.cover.objects, b.terrain.cover.objects);
  assert.deepEqual([...new Set(a.terrain.cover.objects.map(p => p.style))].sort(), ['human', 'sectoid']);
  assert.ok(a.navigation.findPath(0, DEFAULT_TUNING.frontline, 0, -DEFAULT_TUNING.frontline));
  assert.ok(a.terrain.cover.anchors.length > 0);
  const sim = new BattleSimulation(100, 74319, 256, DEFAULT_TUNING, a.terrain, a.navigation);
  assert.deepEqual(Array.from(sim.alive), [100, 100]);
  const clear = prepareTerrain(DEFAULT_TUNING, 2, 'canyon', { density: 0, placements: [] });
  assert.equal(clear.terrain.cover.objects.length, 0);
  assert.deepEqual(a.terrain.heights, clear.terrain.heights);
  assert.equal(validCoverSettings({ density: 1, placements: [] }), true);
  assert.equal(validCoverSettings({ density: 1, placements: [{ id: 1, kind: 'cargo', style: 'sectoid', x: 0, z: 0, angle: 0, version: 2 }] }), false);
});

test('rendered triangles and physical cover agree at rotated edges and different shot heights', () => {
  const renderer = new CoverRenderer(), ray = new THREE.Raycaster();
  for (const style of ['human', 'sectoid'] as const) for (const kind of COVER_KINDS) for (const angle of [0, 0.67, 2.35]) {
    const t = Terrain.flat(); t.rebuild(); t.cover.add({ id: 1, kind, style, angle, x: 0, z: 0, version: 1 });
    renderer.update(t, 0); renderer.group.updateMatrixWorld(true);
    const solids = renderer.group.children.filter(o => o instanceof THREE.Mesh && o.name !== 'cover-batch-3');
    for (const y of [0.25, 0.55, 1, 1.65]) for (const side of [-1, 1]) {
      ray.set(new THREE.Vector3(0.17, y, side * 6), new THREE.Vector3(0, 0, -side)); ray.far = 12;
      const meshDistance = ray.intersectObjects(solids)[0]?.distance ?? 12;
      const physical = t.cover.raycast(0.17, y, side * 6, 0, 0, -side, 12);
      assert.ok(Math.abs(meshDistance - physical) < 1e-5, `${style} ${kind} angle ${angle}: mesh ${meshDistance}, physics ${physical}`);
    }
  }
  renderer.dispose();
});

test('a rocket reacts to cover during flight, including a gap opened after launch', () => {
  const closed = fixture('barricade', 'sectoid'), open = fixture('barricade', 'sectoid');
  for (const s of [closed, open]) s.rockets.add(0, 0.5, -3, 0, 0, 1, 20, false, s.id[0], 0);
  for (let tick = 0; tick < 2; tick++) { closed.step(); open.step(); }
  open.queue({ type: 'explode', x: 0, y: 0.5, z: 0, radius: 1, damage: 300, impulse: 0 }); open.step();
  for (let tick = 0; tick < 12; tick++) { closed.step(); open.step(); }
  assert.equal(closed.rockets.count, 0);
  assert.equal(open.rockets.count, 1); assert.ok(open.rockets.z[0] > 0);
});

test('cover persists with a versioned level and bad prefab versions are rejected', () => {
  const library = sampleLibrary();
  library.levels[0].cover = { density: 0.5, placements: [{ id: 12, kind: 'wall', style: 'sectoid', x: -10, z: 2, angle: 0.5, version: 1 }] };
  assert.deepEqual(parseLibrary(JSON.stringify(library)).levels[0].cover, library.levels[0].cover);
  library.levels[0].cover.placements[0].version = 2 as 1;
  assert.throws(() => parseLibrary(JSON.stringify(library)), /could not be read/);
});

test('truck graphs rebuild when a destroyed prop opens a driveable lane', () => {
  const s = fixture('cargo'), t = s.terrain, graph = new TruckGraph(t);
  assert.equal(needsTruckGraph(t), true);
  const node = t.cell(0, 0);
  assert.equal(graph.finish(1).walkable[node], 0);
  assert.equal(graph.stale(1), false);
  t.cover.damage(0, 300); t.cover.commit();
  assert.equal(graph.stale(1), true);
  assert.equal(graph.finish(1).walkable[node], 1);
  assert.equal(t.driveClear(0, -4, 0, 4, 0.8, 1), true);
});

test('recorded destruction rebuilds cover and navigation identically during playback', () => {
  const live = fixture('cargo'), recorder = new ReplayRecorder({ version: 1 } as ReplayHeader, live);
  for (let tick = 0; tick < 120; tick++) {
    if (tick === 10) live.queue({ type: 'explode', x: 0, y: 0.5, z: 0, radius: 1, damage: 100, impulse: 0 });
    live.step();
  }
  assert.equal(live.terrain.cover.objects[0].state, 2);
  const copy = fixture('cargo'), player = new ReplayPlayer(recorder.finish(), copy, () => {});
  while (copy.tick < 120) copy.step();
  player.feed();
  assert.equal(player.desyncTick, null);
  assert.equal(copy.terrain.cover.objects[0].state, 2);
  assert.equal(stateHash(live), stateHash(copy));
});

test('cached piece transforms match a fresh build after add, remove, damage, destruction and reset', () => {
  // Every query must answer exactly as a freshly indexed copy of the same objects would.
  const a = Terrain.flat().cover, kinds = COVER_KINDS;
  for (let n = 0; n < 24; n++) a.add({ id: n + 1, kind: kinds[n % kinds.length], style: n % 3 ? 'human' : 'sectoid', x: -20 + (n % 6) * 8, z: -24 + Math.floor(n / 6) * 12, angle: n * 0.7 - 3, version: 1 });
  const fresh = () => {
    const b = Terrain.flat().cover;
    for (const o of a.objects) { const copy = b.add({ id: o.id, kind: o.kind, style: o.style, x: o.x, z: o.z, angle: o.angle, version: 1 }); copy.hp = o.hp; copy.state = o.state; copy.pieces = coverPieces(o.kind, o.style, o.state); }
    b.reindex(); return b;
  };
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
  const same = (label: string) => {
    const b = fresh();
    for (let n = 0; n < 400; n++) {
      const x = rand() * 50 - 25, y = rand() * 2, z = rand() * 60 - 30, yaw = rand() * Math.PI * 2, pitch = rand() * 0.6 - 0.3, padding = n % 2 ? 0.025 : 0;
      const dx = Math.cos(yaw) * Math.cos(pitch), dy = Math.sin(pitch), dz = Math.sin(yaw) * Math.cos(pitch);
      assert.equal(a.raycast(x, y, z, dx, dy, dz, 30, padding), b.raycast(x, y, z, dx, dy, dz, 30, padding), `${label} ray ${n}`);
      assert.equal(a.hit, b.hit, `${label} ray ${n} hit`); assert.equal(a.reflective, b.reflective);
      if (a.hit >= 0) assert.deepEqual([a.normalX, a.normalY, a.normalZ], [b.normalX, b.normalY, b.normalZ], `${label} ray ${n} normal`);
      const tx = x + rand() * 6 - 3, tz = z + rand() * 6 - 3;
      assert.equal(a.clearSweep(x, z, tx, tz, 0.29), b.clearSweep(x, z, tx, tz, 0.29), `${label} sweep ${n}`);
      assert.equal(a.blockerId, b.blockerId);
      const blasts = [[], []] as [number, number, number][][];
      a.blastContacts(x, y, z, 3, { push: (k, i, d) => blasts[0].push([k, i, d]) });
      b.blastContacts(x, y, z, 3, { push: (k, i, d) => blasts[1].push([k, i, d]) });
      assert.deepEqual(blasts[0], blasts[1], `${label} blast ${n}`);
    }
  };
  same('initial');
  a.remove(5); a.add({ id: 99, kind: 'wall', style: 'human', x: 3, z: 3, angle: 1.1, version: 1 });
  same('after remove and add');
  for (let i = 0; i < a.objects.length; i++) if (Number.isFinite(a.objects[i].hp)) a.damage(i, a.objects[i].maxHp * (i % 2 ? 0.6 : 1.2));
  a.commit();
  assert.ok(a.objects.some(o => o.state === 1) && a.objects.some(o => o.state === 2), 'damaged and destroyed cover');
  same('after damage and destruction');
  a.reset();
  same('after reset');
});
