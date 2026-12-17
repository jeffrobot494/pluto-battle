import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { BODY_RADIUS, DAIS_HEIGHT, FLOOR_Y, FOOTPRINTS, ROOM_OUTLINE, SPAWN, STATIONS, STEP_CORRIDOR, clearLine, findPath, groundAt, isFree,
  move, nearestFree, patrolMustWait, pathLength, resolve, type Footprint } from '../src/menu-ship/bridge-collision.js';
import { FRONT_STATIONS, FRONT_STATION_Z, OPERATOR_BEHIND } from '../src/menu-ship/station-screens.js';
import { compose, nodes, positions, readGlb } from './glb-reader.ts';

const ROOM_GLB = fileURLToPath(new URL('../art/command-control-interior/model/cc-room.glb', import.meta.url));

// The room as the game shows it: Armory and Hangar moved to the front wall (station-screens.js placeFrontStations).
function roomVertices() {
  const glb = readGlb(ROOM_GLB);
  const all = nodes(glb, (node) => {
    const name = node.name ?? '';
    if (name in FRONT_STATIONS) return compose([FRONT_STATIONS[name], node.translation![1], FRONT_STATION_Z]);
    const station = `workstation${name.slice(-1)}`;
    if (/^operator\d$/.test(name) && station in FRONT_STATIONS) return compose([FRONT_STATIONS[station], node.translation![1], FRONT_STATION_Z - OPERATOR_BEHIND]);
    return undefined;
  });
  return { glb, all };
}

function sourceBounds(footprint: Footprint, room = roomVertices()) {
  const { glb, all } = room;
  const parts = 'parts' in footprint ? footprint.parts : undefined;
  let points: [number, number, number][] = [];
  for (const source of footprint.source) {
    for (const n of all) {
      if (n.node.mesh === undefined) continue;
      const path = n.path.join('/');
      if (!(path.endsWith(source) || n.path.includes(source))) continue;
      const mesh = n.path.at(-1)!;
      if (parts === 'console' && mesh.startsWith('ccws_chair')) continue;
      if (parts === 'chair' && mesh.startsWith('ccws_') && !mesh.startsWith('ccws_chair')) continue;
      points.push(...positions(glb, n.node.mesh, n.world));
    }
  }
  assert.ok(points.length, `${footprint.id}: its model parts (${footprint.source.join(', ')}) are in cc-room.glb`);
  // Only what is inside the room's walls can be walked into.
  points = points.filter(p => p[2] >= ROOM_OUTLINE[0][1] - 0.01);
  // Two mirrored footprints share one mesh: each takes its own side.
  if (footprint.kind === 'polygon') {
    const side = Math.sign(footprint.points.reduce((s, p) => s + p[0], 0));
    points = points.filter(p => Math.sign(p[0]) === side);
  }
  const xs = points.map(p => p[0]), zs = points.map(p => p[2]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}
function footprintBounds(f: Footprint) {
  if (f.kind === 'circle') return { x0: f.x - f.r, x1: f.x + f.r, z0: f.z - f.r, z1: f.z + f.r };
  if (f.kind === 'box') return f;
  const xs = f.points.map(p => p[0]), zs = f.points.map(p => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

test('the footprint table matches cc-room.glb', () => {
  const room = roomVertices();
  for (const f of FOOTPRINTS) {
    if (f.id === 'mapwatcher') { // a standing soldier: a body-sized circle where he stands
      const node = room.all.find(n => n.path.at(-1) === 'mapwatcher')!;
      assert.ok(Math.hypot(node.world[12] - (f as { x: number }).x, node.world[14] - (f as { z: number }).z) < 0.05, 'the map-watcher circle is where he stands');
      continue;
    }
    const model = sourceBounds(f, room), ours = footprintBounds(f);
    for (const side of ['x0', 'x1', 'z0', 'z1'] as const) {
      assert.ok(Math.abs(model[side] - ours[side]) <= 0.15, `${f.id}.${side}: footprint ${ours[side].toFixed(2)}, model ${model[side].toFixed(2)}`);
    }
  }
});

test('the dais is 0.68 up, its steps ease down to the floor, the floor is flat', () => {
  assert.equal(groundAt(SPAWN.x, SPAWN.z), DAIS_HEIGHT);
  assert.equal(groundAt(1, 19.2), DAIS_HEIGHT);
  assert.equal(groundAt(6, 25), 0);
  assert.equal(groundAt(0, 21), 0);
  let last = groundAt(0, 19.6);
  for (let z = 19.6; z <= 20.9; z += 0.01) {
    const h = groundAt(0, z);
    assert.ok(h <= last + 1e-9 && last - h < 0.05, `the steps go down smoothly (z ${z.toFixed(2)})`);
    last = h;
  }
  assert.equal(groundAt(0, 20.9), 0);
  assert.equal(FLOOR_Y, 22.7);
});

test('the spawn and every workstation spot are free', () => {
  assert.ok(isFree(SPAWN.x, SPAWN.z), 'spawn');
  for (const [id, station] of Object.entries(STATIONS)) for (const [x, z] of station.spots) assert.ok(isFree(x, z), `${id} spot (${x}, ${z})`);
});

test('the dais is only reached by its steps, within the corridor', () => {
  assert.ok(!isFree(STEP_CORRIDOR + 0.05, 20.2), 'off-centre on the steps is blocked');
  assert.ok(isFree(STEP_CORRIDOR - 0.02, 20.2), 'within the corridor');
  assert.ok(!isFree(1.4, 20.4), 'beside the dais front');
  // Walking at the dais side from the floor goes nowhere near its top.
  const p = move(2.5, 19.3, -3, 0);
  assert.ok(p.x >= 1.75 + BODY_RADIUS - 0.01 && groundAt(p.x, p.z) === 0, 'the dais side is a wall');
});

test('every workstation is reachable from the spawn, and no route enters a footprint', () => {
  for (const [id, station] of Object.entries(STATIONS)) for (const [x, z] of station.spots) {
    const path = findPath(SPAWN, { x, z });
    assert.ok(path, `a route to ${id} (${x}, ${z})`);
    assert.deepEqual(path!.at(-1), { x, z });
    for (let i = 1; i < path!.length; i++) assert.ok(clearLine(path![i - 1], path![i]), `${id}: leg ${i} is clear`);
    assert.ok(pathLength(path!) < 25);
    // And back.
    assert.ok(findPath({ x, z }, SPAWN), `${id} back to the spawn`);
  }
});

test('a huge move cannot cross the table or a wall; a glancing one slides', () => {
  const table = move(0, 20.9, 0, 30); // straight at the projector
  assert.ok(table.z < 24.41 - 2.75 - BODY_RADIUS + 0.01, `stopped at the table (z ${table.z.toFixed(2)})`);
  const wall = move(6, 25, 30, 0);
  assert.ok(wall.x <= 10.1 - BODY_RADIUS + 1e-6, `stopped at the wall (x ${wall.x.toFixed(2)})`);
  const slide = move(8, 25, 2, 2); // 45 degrees into the starboard wall
  assert.ok(slide.x <= 10.1 - BODY_RADIUS + 1e-6 && slide.z > 26.5, `slid along it (${slide.x.toFixed(2)}, ${slide.z.toFixed(2)})`);
});

test('a body inside a footprint is pushed out to the nearest free point', () => {
  for (const [x, z] of [[0, 24.41], [3.75, 28.4], [9.3, 23], [0.9, 19.3], [30, 30], [-9.5, 28.5]]) {
    const p = resolve(x, z);
    assert.ok(isFree(p.x, p.z), `(${x}, ${z}) -> (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
  }
  const p = nearestFree(0, 23.0);
  assert.ok(Math.abs(Math.hypot(p.x, p.z - 24.41) - (2.75 + BODY_RADIUS)) < 0.08, 'out of the table at its edge');
});

test('moving bodies block, and a patrol waits rather than walk into the player', () => {
  const patrol = { x: 6, z: 24, r: BODY_RADIUS };
  const p = move(6, 22, 0, 4, [patrol]);
  assert.ok(p.z <= 24 - 2 * BODY_RADIUS + 0.01, 'the player stops at a patrol');
  assert.ok(patrolMustWait({ x: 6, z: 23.4 }, { x: 6, z: 23.3 }, { x: 6, z: 22.5 }), 'approaching the player: wait');
  assert.ok(!patrolMustWait({ x: 6, z: 23.4 }, { x: 6, z: 23.5 }, { x: 6, z: 22.5 }), 'walking away: go on');
  assert.ok(!patrolMustWait({ x: 6, z: 26 }, { x: 6, z: 25.9 }, { x: 6, z: 22.5 }), 'far away: go on');
  assert.ok(patrolMustWait({ x: 4, z: 25 }, { x: 4.1, z: 25 }, { x: 0, z: 20 }, [{ x: 0, z: 20 }, { x: 4.6, z: 25 }]), 'across the player\'s walk: wait');
});
