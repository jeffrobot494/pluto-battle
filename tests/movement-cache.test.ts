import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleSimulation } from '../src/simulation.ts';
import { Terrain } from '../src/terrain.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { stateHash } from '../src/replay.ts';

test('movement alternatives agree with fresh neighbor queries on every attempt', () => {
  const make = () => {
    const terrain = Terrain.flat(20, 24); terrain.rebuild();
    for (const [id, x] of [[1, -3], [2, 3]]) terrain.cover.add({ id, kind: 'barricade', style: id === 1 ? 'human' : 'sectoid', x, z: 0, angle: 0.3, version: 1 });
    return new BattleSimulation(30, 74319, 128, { ...DEFAULT_TUNING, count: 30, columns: 6, halfWidth: 20, halfDepth: 24 }, terrain);
  };
  const cached = make(), fresh = make();
  const reference = fresh as unknown as { safeMove: (...args: unknown[]) => boolean; moveCacheOwner: number };
  const move = reference.safeMove.bind(fresh);
  reference.safeMove = (...args) => { reference.moveCacheOwner = -1; return move(...args); };
  for (let tick = 0; tick < 600; tick++) {
    cached.step(); fresh.step();
    if (tick % 30 === 29) {
      assert.equal(stateHash(cached), stateHash(fresh));
      assert.deepEqual(cached.x, fresh.x); assert.deepEqual(cached.z, fresh.z);
    }
  }
});

test('a neighboring soldier moving within its cell invalidates movement candidates', () => {
  const s = new BattleSimulation(0, 74319, 8);
  const a = s.spawn(0, 0, 0)!, b = s.spawn(0, 0.65, 0)!;
  const i = s.byId.get(a)!, j = s.byId.get(b)!;
  const move = (s as unknown as { safeMove(i: number, x: number, z: number): boolean }).safeMove.bind(s);
  assert.equal(move(i, 0.1, 0), false);
  const cell = s.grid.cell[j]; s.x[j] = 0.9; s.grid.insert(j, 0.9, 0);
  assert.equal(s.grid.cell[j], cell);
  assert.equal(move(i, 0.1, 0), true);
});

test('a longer fallback includes bodies excluded by the shorter movement radius', () => {
  const s = new BattleSimulation(0, 74319, 8);
  const id = s.spawn(0, 0.3, 0)!; s.spawn(0, -0.29, 0); s.spawn(0, 1, 0);
  const i = s.byId.get(id)!;
  const move = (s as unknown as { safeMove(i: number, x: number, z: number): boolean }).safeMove.bind(s);
  // Same coarse search rectangle, different segment lengths, with a blocker on either side.
  assert.equal(move(i, 0.26, 0), false);
  assert.equal(move(i, 0.45, 0), false);
  assert.equal(s.x[i], 0.3);
});

test('empty-region cover rejection updates after additions, destruction, reset and deletion', () => {
  const t = Terrain.flat(16, 16); t.rebuild();
  const cast = () => t.cover.raycast(4, 0.5, -4, 0, 0, 1, 8, 0.01);
  assert.equal(cast(), 8);
  t.cover.add({ id: 1, kind: 'barricade', style: 'sectoid', x: 4, z: 0, angle: 0, version: 1 });
  assert.ok(cast() < 4); assert.equal(t.cover.clearDisk(4, 0, 0.3), false);
  assert.equal(t.cover.clearSweep(-12, -12, -10, -10, 0.3), true);
  assert.equal(t.cover.raycast(4, 3, -4, 0, 0, 1, 8), 8);
  assert.ok(t.cover.raycast(4, 3, 0, 0, -1, 0, 4) < 4);
  t.cover.damage(0, 1000); t.cover.commit(); assert.equal(cast(), 8);
  t.cover.reset(); assert.ok(cast() < 4);
  t.cover.remove(1); assert.equal(cast(), 8);
});
