import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLibrary, sampleLibrary } from '../src/content.ts';
import { enemyClearance, prepareMission } from '../src/mission.ts';
import { formationCircles, formationPoints, formationUnits, insideFormation, validFormation, type GroupFormation } from '../src/group-formation.ts';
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
