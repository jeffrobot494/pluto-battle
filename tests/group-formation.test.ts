import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLibrary, sampleLibrary } from '../src/content.ts';
import { enemyClearance, prepareMission } from '../src/mission.ts';
import { formationCircles, formationFacing, formationPoints, formationUnits, insideFormation, validFormation, type GroupFormation } from '../src/group-formation.ts';
import { WALKER_TYPE } from '../src/vehicle-types.ts';

test('formation points spread evenly inside the area, one soldier stands at the centre', () => {
  const circle: GroupFormation = { shape: 'circle', radius: 20 }, rect: GroupFormation = { shape: 'rect', width: 40, depth: 10, angle: 30 };
  assert.deepEqual(formationPoints(circle, 1, 5, -3), [{ x: 5, z: -3 }]);
  assert.deepEqual(formationPoints(rect, 1, 5, -3), [{ x: 5, z: -3 }]);
  for (const f of [circle, rect]) {
    const points = formationPoints(f, 60, 5, -3);
    assert.equal(points.length, 60);
    assert.ok(points.every(p => insideFormation(f, 5, -3, p.x, p.z, 1e-9)));
    // Evenly spread: no two soldiers bunched together.
    const closest = Math.min(...points.flatMap((p, i) => points.slice(i + 1).map(q => Math.hypot(p.x - q.x, p.z - q.z))));
    assert.ok(closest > 2, `${f.shape}: closest pair ${closest}`);
  }
  // The rectangle is rotated: 30° clockwise on the map puts its far end down and to the right.
  assert.ok(insideFormation(rect, 0, 0, Math.cos(Math.PI / 6) * 19, Math.sin(Math.PI / 6) * 19));
  assert.ok(!insideFormation(rect, 0, 0, 19, 0));
});

test('a rectangle no-deploy zone stays close to a long thin line', () => {
  const circles = formationCircles({ shape: 'rect', width: 60, depth: 6, angle: 90 }, 2);
  assert.equal(circles.length, 10);
  assert.ok(circles.every(c => c.radius < 7 && Math.abs(c.dx) < 1e-9), 'a 90° line runs down the map');
});

test('formations are validated, and crews come first in soldier order', () => {
  assert.ok(validFormation({ shape: 'circle', radius: 12 }));
  assert.ok(validFormation({ shape: 'rect', width: 30, depth: 8, angle: 45 }));
  assert.ok(!validFormation({ shape: 'circle', radius: 0 }));
  assert.ok(!validFormation({ shape: 'rect', width: 30, depth: 8, angle: 180 }));
  assert.ok(!validFormation({ shape: 'hex', radius: 4 }));
  const library = sampleLibrary();
  library.levels[0].groups[0].formation = { shape: 'triangle' } as never;
  assert.throws(() => parseLibrary(JSON.stringify(library)));
  assert.deepEqual(formationUnits(10, 4, 5), [3, 1, 2, 2, 1, 1]);
});

test('a group spread over a formation finds room for every walker, around cover', () => {
  const { levels: [level] } = sampleLibrary();
  level.width = 80; level.length = 100;
  level.groups = [{ ...level.groups[0], count: 60, walkers: 50, trucks: 10, position: { x: 50, z: 30 }, formation: { shape: 'circle', radius: 16 } }];
  const { sim } = prepareMission(level);
  const f = sim.vehicles;
  let walkers = 0, trucks = 0;
  for (let n = 0; n < f.count; n++) f.type[f.active[n]] === WALKER_TYPE ? walkers++ : trucks++;
  assert.equal(sim.alive[1], 60);
  assert.equal(walkers, 15);
  assert.equal(trucks, 2);
  // Free deployment keeps the player outside the formation and its margin.
  level.spawnMode = 'free';
  const [zone] = enemyClearance(level);
  assert.equal(zone.radius, 16 + 8);
});

test('a rotated rectangle faces its long side nearer the player, and so do its walkers and trucks', () => {
  const rect = (angle: number): GroupFormation => ({ shape: 'rect', width: 30, depth: 6, angle });
  const near = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 1e-6;
  assert.ok(near(formationFacing(rect(0), 0, 0, { x: 0, z: 20 })!, 0), 'player below: face down the map');
  assert.ok(near(formationFacing(rect(0), 0, 0, { x: 0, z: -20 })!, Math.PI), 'player above: face up the map');
  assert.ok(near(formationFacing(rect(90), 0, 0, { x: 20, z: 0 })!, Math.PI / 2), 'a line down the map faces the player to its right');
  assert.equal(formationFacing({ shape: 'circle', radius: 5 }, 0, 0, { x: 0, z: 20 }), undefined);

  const { levels: [level] } = sampleLibrary();
  level.width = 80; level.length = 100; level.spawnMode = 'fixed'; level.spawn = { x: 90, z: 30 };
  level.groups = [{ ...level.groups[0], count: 40, walkers: 50, trucks: 15, position: { x: 30, z: 30 }, formation: { shape: 'rect', width: 50, depth: 16, angle: 90 } }];
  const { sim } = prepareMission(level), f = sim.vehicles;
  // The player is to the right (+x): soldiers face +x, atan2(1, 0) = π/2.
  for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1 && f.onFoot(i)) assert.ok(near(sim.facing[i], Math.PI / 2), `soldier ${i} faces ${sim.facing[i]}`);
  assert.ok(f.count >= 8, `${f.count} vehicles`);
  for (let n = 0; n < f.count; n++) {
    const v = f.active[n], off = Math.abs(Math.atan2(Math.sin(f.yaw[v] - Math.PI / 2), Math.cos(f.yaw[v] - Math.PI / 2)));
    assert.ok(off < 0.6, `vehicle ${v} yaw ${f.yaw[v]}`);
  }
});
