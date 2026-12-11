import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG, WEAPON_ID } from '../src/config.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { Terrain } from '../src/terrain.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import {
  BLOCKED_SOLDIER, BLOCKED_STATIC, BLOCKED_VEHICLE, BlastContacts, COVER, MAP_EDGE, MovementResult, NONE, OBSTACLE_CATEGORIES, OK,
  OUT_OF_BOUNDS, POLICY_MATRIX, QUERY_POLICIES, SMOKE, SOLDIER, TERRAIN, VEHICLE, WALL, WorldHit, ZERO_LENGTH, staticWorld,
} from '../src/world-collision.ts';

/** Flat field with one barricade at the origin and one rock at (6, 0). Soldiers hold fire. */
function world(opts: { cover?: boolean; rock?: boolean } = {}) {
  const terrain = Terrain.flat();
  if (opts.rock !== false) terrain.rocks.push({ x: 6, z: 0, radius: 1, base: -0.1, height: 2, angle: 0 });
  terrain.rebuild();
  if (opts.cover !== false) terrain.cover.add({ id: 41, kind: 'barricade', style: 'human', x: 0, z: 0, angle: 0, version: 1 });
  const sim = new BattleSimulation(0, 74319, 64, { ...DEFAULT_TUNING, speed: 0.2 }, terrain);
  sim.weaponsEnabled = false;
  return sim;
}
function spawn(sim: BattleSimulation, team: 0 | 1, x: number, z: number) {
  const id = sim.spawn(team, x, z, WEAPON_ID.rifle);
  assert.notEqual(id, null, `spawn at ${x}, ${z}`);
  const i = sim.byId.get(id!)!;
  sim.nextFire[i] = sim.nextSearch[i] = 1e9;
  return i;
}
/** Casts smoke and runs until the zone is active across (x, z). */
function smoke(sim: BattleSimulation, teams: number, x: number, z: number, radius: number) {
  sim.queue({ type: 'ability', ability: 'smoke', teams, x, z, radius }); sim.flushCommands();
  for (let n = 0; n < 600 && sim.abilities.raycastSmoke(x - radius - 1, z, 1, 0, 2 * radius + 2) >= 2 * radius + 2; n++) sim.step();
  assert.ok(sim.abilities.raycastSmoke(x - radius - 1, z, 1, 0, 2 * radius + 2) < 2 * radius + 2, 'smoke became active');
}
/** A parked truck of team 0 crewed at (x, z); returns its slot. */
function truck(sim: BattleSimulation, x: number, z: number) {
  const slots = [spawn(sim, 0, x - 0.75, z), spawn(sim, 0, x + 0.75, z), spawn(sim, 0, x, z - 0.68)];
  sim.queue({ type: 'deployTrucks', x, z, radius: 1.1, teams: 1 }); sim.flushCommands();
  const v = sim.vehicles.ride[slots[0]];
  assert.ok(v >= 0, 'crew boarded');
  const f = sim.vehicles;
  f.setPose(v, f.x[v], f.z[v], f.yaw[v]); f.vx[v] = f.vz[v] = f.desiredSpeed[v] = 0; f.due[v] = Infinity;
  return v;
}

test('policy matrix answers every category for every query purpose', () => {
  for (const policy of QUERY_POLICIES) for (const category of OBSTACLE_CATEGORIES)
    assert.ok(POLICY_MATRIX[policy][category], `${policy} has no answer for ${category}`);
  assert.equal(Object.keys(POLICY_MATRIX).length, QUERY_POLICIES.length);
  // Spot checks of the policies the refactor must not change.
  assert.equal(POLICY_MATRIX['bolt-flight'].smoke, 'ignored');
  assert.equal(POLICY_MATRIX['rocket-flight'].smoke, 'blocks');
  assert.equal(POLICY_MATRIX['sight'].soldier, 'ignored');
  assert.equal(POLICY_MATRIX['bolt-flight'].soldier, 'friendly-policy');
  assert.equal(POLICY_MATRIX['rocket-limit'].cover, 'ignored');
});

test('vehicle clearance respects live slope limits, terrain rebuilds and cover on gentle ground', () => {
  const terrain = Terrain.flat(8, 8), view = staticWorld(terrain);
  function ramp(grade: number) {
    for (let i = 0; i < terrain.heights.length; i++) terrain.heights[i] = (i % (terrain.columns + 1)) * terrain.dx * grade;
    terrain.rebuild();
  }
  const clear = (slope: number) => view.checkDrive(-5, 0, 5, 0, 0.52, slope);
  ramp(0.55);
  assert.equal(clear(0.68), true);
  assert.equal(clear(0.5), false);
  ramp(0.8);
  assert.equal(clear(0.68), false);
  assert.equal(clear(0.9), true);
  ramp(0.1);
  terrain.cover.add({ id: 41, kind: 'barricade', style: 'human', x: 0, z: 0, angle: 0, version: 1 });
  assert.equal(clear(0.68), false);
});

test('static view: ground, rock and cover under support, occupancy, movement, sight and traces', () => {
  const sim = world(), view = sim.collision.static;
  assert.equal(view, staticWorld(sim.terrain), 'one view per terrain');
  assert.notEqual(staticWorld(Terrain.flat()), view, 'a forked or other terrain has its own view');
  // Ground.
  assert.equal(view.sampleSupport(-10, -10), 0);
  assert.ok(Math.abs(view.traceStatic(-10, 2, -10, 0, -1, 0, 10) - 2) < 1e-6, 'ground stops a downward ray');
  assert.equal(view.canOccupy(-10, -10, 0.29), true);
  // Rock: blocks with and without cover included.
  assert.equal(view.canOccupy(6, 0, 0.29), false);
  assert.equal(view.checkMovement(6, -4, 6, 4, 0.29), false);
  assert.equal(view.hasLineOfSight(6, 0.7, -4, 6, 0.7, 4), false);
  assert.ok(view.traceStatic(6, 0.7, -4, 0, 0, 1, 8, false) < 4);
  assert.equal(view.checkDrive(6, -4, 6, 4, 0.8, 1), false);
  // Cover: blocks with cover included, ignored without (rocket-limit policy).
  assert.equal(view.canOccupy(0, 0, 0.29), false);
  assert.equal(view.checkMovement(0, -4, 0, 4, 0.29), false);
  assert.equal(view.hasLineOfSight(0, 0.5, -4, 0, 0.5, 4), false);
  assert.ok(view.traceStatic(0, 0.5, -4, 0, 0, 1, 8) < 4.5);
  assert.equal(view.traceStatic(0, 0.5, -4, 0, 0, 1, 8, false), 8);
  const hit = new WorldHit();
  const d = view.traceCover(0, 0.5, -4, 0, 0, 1, 8, 0, hit);
  assert.equal(hit.kind, COVER); assert.equal(hit.id, 41); assert.equal(hit.distance, d); assert.ok(hit.nz < -0.5, 'normal faces the ray');
  assert.equal(view.traceCover(10, 0.5, -4, 0, 0, 1, 8, 0, hit), 8); assert.equal(hit.kind, NONE);
  // Clear lanes.
  assert.equal(view.checkMovement(-10, -4, -10, 4, 0.29), true);
  assert.equal(view.hasLineOfSight(-10, 0.7, -4, -10, 0.7, 4), true);
  assert.equal(view.hasLineOfSight(1, 1, 1, 1, 1, 1), true, 'zero-length sight is clear');
});

test('sight: smoke blocks battle sight but not static sight; soldiers and hulls never block sight', () => {
  const sim = world({ cover: false, rock: false });
  spawn(sim, 0, -10, 0); spawn(sim, 1, -6, 0);
  assert.equal(sim.collision.hasLineOfSight(-14, 0.7, 0, -2, 0.7, 0), true, 'a soldier on the line does not block sight');
  smoke(sim, 1, 10, 0, 2);
  assert.equal(sim.collision.hasLineOfSight(6, 0.7, 0, 14, 0.7, 0), false);
  assert.equal(sim.collision.static.hasLineOfSight(6, 0.7, 0, 14, 0.7, 0), true);
  assert.ok(sim.collision.traceSight(6, 0.7, 0, 1, 0, 0, 8) < 4);
});

test('fire lanes report the first soldier, which wins over a farther hull; friendly blocking controls allies', () => {
  const sim = world({ cover: false, rock: false });
  const shooter = spawn(sim, 1, -12, 10), ally = spawn(sim, 1, -8, 10), enemy = spawn(sim, 0, -4, 10);
  const lane = new WorldHit();
  sim.collision.checkFireLane(shooter, -12, 0.7, 10, 1, 0, 0, 12, lane);
  assert.equal(lane.kind, SOLDIER); assert.equal(lane.slot, ally); assert.equal(lane.id, sim.id[ally]);
  sim.friendlyBlocking = false;
  sim.collision.checkFireLane(shooter, -12, 0.7, 10, 1, 0, 0, 12, lane);
  assert.equal(lane.slot, enemy, 'allies are transparent without friendly blocking');
  sim.collision.checkFireLane(shooter, -12, 0.7, 10, -1, 0, 0, 5, lane);
  assert.equal(lane.kind, NONE); assert.equal(lane.distance, 5, 'an empty lane returns its length');

  sim.friendlyBlocking = true;
  const v = truck(sim, 4, -6), f = sim.vehicles;
  const tx = f.x[v], tz = f.z[v], own = spawn(sim, 0, tx, tz - 6);
  sim.collision.checkFireLane(own, tx, 0.7, tz - 6, 0, 0, 1, 12, lane);
  assert.equal(lane.kind, VEHICLE); assert.equal(lane.slot, v); assert.equal(lane.id, f.id[v]);
  const blocker = spawn(sim, 1, tx, tz - 4);
  sim.collision.checkFireLane(own, tx, 0.7, tz - 6, 0, 0, 1, 12, lane);
  assert.equal(lane.kind, SOLDIER, 'a nearer soldier wins over the hull'); assert.equal(lane.slot, blocker);
  // Picking: terrain and cover hide hulls; an open camera ray finds the truck.
  assert.equal(sim.collision.pickVehicle(f.x[v], 10, f.z[v], 0, -1, 0, 50), v);
  assert.equal(sim.collision.pickVehicle(f.x[v] + 8, 10, f.z[v], 0, -1, 0, 50), -1);
});

test('bolt flight: cover before soldiers, smoke ignored, results retained per caller', () => {
  const sim = world({ rock: false });
  const target = spawn(sim, 0, 0, 3), shooter = spawn(sim, 1, 0, -8);
  smoke(sim, 1, 0, -5, 1.5);
  const p = sim.projectiles;
  p.add(0, 0.5, -7, 0, 0, 1, 120, 30, 10, sim.id[shooter], 1, 0);
  p.add(-3, 0.7, -7, 0, 0, 1, 120, 30, 10, sim.id[shooter], 1, 0);
  const a = new WorldHit(), b = new WorldHit();
  sim.collision.beginBoltFlight();
  const da = sim.collision.traceBolt(p.count - 2, 0, 0.5, -7, 0, 0, 1, 12, 12, 12, a);
  assert.equal(a.kind, COVER, 'smoke does not stop bolts; the barricade does'); assert.equal(a.id, 41); assert.ok(da < 7);
  sim.collision.traceBolt(p.count - 1, -3, 0.7, -7, 0, 0, 1, 12, 12, 12, b);
  assert.equal(b.kind, NONE, 'a clear lane'); assert.equal(b.distance, 12);
  assert.equal(a.kind, COVER, 'a second query into another result leaves the first intact');
  const ally = spawn(sim, 1, -3, -2);
  sim.collision.traceBolt(p.count - 1, -3, 0.7, -7, 0, 0, 1, 12, 12, 12, b);
  assert.equal(b.kind, SOLDIER); assert.equal(b.slot, ally);
  sim.friendlyBlocking = false;
  sim.collision.traceBolt(p.count - 1, -3, 0.7, -7, 0, 0, 1, 12, 12, 12, b);
  assert.equal(b.kind, NONE, 'allies pass bolts without friendly blocking');
  sim.collision.traceBolt(p.count - 1, -10, 2, -7, 0, -1, 0, 12, 12, 12, b);
  assert.equal(b.kind, TERRAIN); assert.ok(Math.abs(b.distance - (2 - 0.025)) < 0.05, 'ground, padded by the bolt radius');
  assert.ok(target >= 0);
});

test('rocket flight: smoke stops rockets, allies too, the owner never', () => {
  const sim = world({ cover: false, rock: false });
  const owner = spawn(sim, 1, 0, -8), ally = spawn(sim, 1, 0, -4);
  spawn(sim, 0, -15, 15); // keeps the battle running so the smoke cast is accepted
  const r = sim.rockets, hit = new WorldHit();
  r.add(0, 0.7, -7.5, 0, 0, 1, 30, true, sim.id[owner], 1, 0);
  const n = r.count - 1;
  sim.collision.traceRocket(n, 0, 0.7, -8, 0, 0, 1, 8, hit);
  assert.equal(hit.kind, SOLDIER); assert.equal(hit.slot, ally, 'the owner is skipped, the ally is struck');
  assert.equal(hit.blocked, true);
  sim.collision.traceRocket(n, 5, 0.7, -8, 0, 0, 1, 8, hit);
  assert.equal(hit.kind, NONE); assert.equal(hit.blocked, false);
  smoke(sim, 2, 5, -4, 1.5);
  sim.collision.traceRocket(n, 5, 0.7, -8, 0, 0, 1, 8, hit);
  assert.equal(hit.kind, SMOKE);
});

test('foot movement: occupancy, steps, map edge, zero length, static walls, soldiers and hulls', () => {
  const sim = world();
  const walker = spawn(sim, 0, -10, -10), other = spawn(sim, 1, -10, -9.2);
  const out = new MovementResult();
  assert.equal(sim.collision.canOccupy(-1, -10, -9.4, 0.29, undefined, out), false); assert.equal(out.reason, BLOCKED_SOLDIER); assert.equal(out.blockerSlot, other);
  assert.equal(sim.collision.canOccupy(-1, 0, 0, 0.29, undefined, out), false); assert.equal(out.reason, BLOCKED_STATIC);
  assert.equal(sim.collision.canOccupy(walker, -10, -10, 0.29, undefined, out), true, 'a soldier does not block itself'); assert.equal(out.reason, OK);
  assert.equal(sim.collision.checkStep(walker, -10, -9.6, false, out), false); assert.equal(out.reason, BLOCKED_SOLDIER);
  assert.equal(sim.collision.checkStep(walker, -10.1, -10, false, out), true);
  assert.equal(sim.collision.checkStep(walker, -10, -10, false, out), false); assert.equal(out.reason, ZERO_LENGTH);
  assert.equal(sim.collision.checkStep(walker, -sim.grid.halfWidth, -10, false, out), false); assert.equal(out.reason, OUT_OF_BOUNDS); assert.equal(out.blockerKind, MAP_EDGE);
  const near = spawn(sim, 0, 4.5, 0);
  assert.equal(sim.collision.checkStep(near, 4.8, 0, false, out), false, 'a step into the rock'); assert.equal(out.reason, BLOCKED_STATIC);
  assert.equal(sim.collision.checkStaticStep(near, 4.8, 0), false);
  assert.equal(sim.collision.checkStaticStep(near, 4.3, 0), true);
  const v = truck(sim, -4, 10);
  assert.equal(sim.collision.canOccupy(-1, sim.vehicles.x[v], sim.vehicles.z[v], 0.29, undefined, out), false); assert.equal(out.reason, BLOCKED_VEHICLE);
});

test('body sweeps: ground, map edge, static walls and soldiers', () => {
  const sim = world();
  const body = spawn(sim, 0, -10, -10), hit = new WorldHit();
  sim.y[body] = 1;
  assert.ok(Math.abs(sim.collision.sweepBody(body, 0, -1, 0, 3, hit) - 1) < 1e-9); assert.equal(hit.kind, TERRAIN); assert.equal(hit.ny, 1);
  sim.y[body] = 0;
  const edge = sim.grid.halfWidth - sim.radius[body] - 10;
  assert.ok(Math.abs(sim.collision.sweepBody(body, -1, 0, 0, 30, hit) - edge) < 1e-9); assert.equal(hit.kind, MAP_EDGE); assert.equal(hit.nx, 1);
  const other = spawn(sim, 1, -10, -8);
  sim.collision.sweepBody(body, 0, 0, 1, 3, hit);
  assert.equal(hit.kind, SOLDIER); assert.equal(hit.slot, other); assert.ok(hit.distance < 2 - 0.5);
  const near = spawn(sim, 0, 4.5, 0);
  sim.collision.sweepBody(near, 1, 0, 0, 1, hit);
  assert.equal(hit.kind, WALL, 'a reach into the rock is refused by the static world');
  sim.collision.sweepBody(near, -1, 0, 0, 0.5, hit);
  assert.equal(hit.kind, NONE); assert.equal(hit.distance, 0.5);
});

test('blast queries report cover, living soldiers, corpses and hulls in application order', () => {
  const sim = world({ rock: false });
  const a = spawn(sim, 0, 2, 2), dead = spawn(sim, 1, -2, 2), far = spawn(sim, 1, 15, 15);
  sim.hp[dead] = 0; sim.diedAt[dead] = sim.time; sim.grid.remove(dead);
  const out = new BlastContacts();
  sim.collision.queryBlast(0, 0.5, 1.5, 4, out);
  const soldiers = () => Array.from(out.slot.subarray(0, out.count)).filter((_, n) => out.kind[n] === SOLDIER);
  const kinds = Array.from(out.kind.subarray(0, out.count)), slots = soldiers();
  assert.equal(kinds[0], COVER, 'cover first'); assert.ok(out.distance[0] >= 0 && out.distance[0] < 4);
  assert.ok(slots.includes(a) && slots.includes(dead)); assert.ok(!slots.includes(far));
  assert.ok(slots.indexOf(a) < slots.indexOf(dead), 'grid soldiers before corpses');
  sim.collision.queryBlast(0, 0.5, 1.5, 4, out, [sim.id[a]]);
  assert.ok(!soldiers().includes(a), 'excluded ids are skipped');
  const v = truck(sim, 10, -10);
  sim.collision.queryBlast(sim.vehicles.x[v], 1, sim.vehicles.z[v], 3, out);
  assert.equal(out.kind[out.count - 1], VEHICLE, 'hulls last'); assert.equal(out.slot[out.count - 1], v);
  // The contact buffer grows instead of dropping contacts.
  for (let n = 0; n < 40; n++) spawn(sim, (n % 2) as 0 | 1, -12 + (n % 8) * 0.7, -12 + Math.floor(n / 8) * 0.7);
  sim.collision.queryBlast(-10, 0.5, -10.5, 6, out);
  assert.ok(out.count >= 40);
  assert.equal(CONFIG.corpseLifetime > 0, true);
});

test('boundary: gameplay code queries collision only through world-collision.ts', () => {
  // Backend definition files are the adapters; everything else must use the API (see world-collision.md).
  const allowed = new Set(['src/world-collision.ts', 'src/terrain.ts', 'src/cover.ts', 'src/collision.ts', 'src/vehicles.ts', 'src/truck-controller.ts', 'src/walker-collision.ts', 'src/walker-controller.ts', 'src/abilities.ts']);
  const forbidden = [
    /\b(terrain|t)\.(raycast|visible)\(/, /\.cover\.(raycast|blast|clearDisk|clearSweep)\(/,
    /\.(canStand|canTraverse|driveClear|castHull|blocksFoot|sweepFoot|raycastSmoke)\(/,
    /from '(\.\.?\/)+collision\.ts'/, /\.vehicles\.blast\(/,
  ];
  const files: string[] = [];
  const walk = (dir: string) => { for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path); else if (/\.tsx?$/.test(name)) files.push(path.replace(/\\/g, '/'));
  } };
  walk('src'); walk('editor');
  const violations: string[] = [];
  for (const file of files) {
    if (allowed.has(file)) continue;
    readFileSync(file, 'utf8').split('\n').forEach((line, n) => { if (forbidden.some(re => re.test(line))) violations.push(`${file}:${n + 1}: ${line.trim().slice(0, 120)}`); });
  }
  assert.deepEqual(violations, []);
});
