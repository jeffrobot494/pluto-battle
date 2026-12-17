import test from 'node:test';
import assert from 'node:assert/strict';
import { DAIS_HEIGHT, EYE_HEIGHT, FOOTPRINTS, SPAWN, STATIONS, isFree } from '../src/menu-ship/bridge-collision.js';
import { KEYS, LOOK, createBridgeGestures, createBridgePlayer, spawnPose, stationPose } from '../src/menu-ship/bridge-player.js';

const DEG = Math.PI / 180;
const W = 390, H = 844;
const run = (player: ReturnType<typeof createBridgePlayer>, seconds = 1.5) => { for (let t = 0; t < seconds; t += 1 / 60) player.update(1 / 60); };
const player = (pose: Partial<{ x: number; z: number; yaw: number; pitch: number }> = {}) => createBridgePlayer({ ...spawnPose(), ...pose });

test('spawn: on the dais, eye 1.91 above the floor, looking at the map', () => {
  const p = player();
  assert.equal(p.x, SPAWN.x); assert.equal(p.z, SPAWN.z); assert.equal(p.yaw, 0);
  assert.ok(Math.abs(p.eye - (DAIS_HEIGHT + EYE_HEIGHT)) < 1e-9 && Math.abs(p.eye - 1.91) < 1e-9);
  assert.ok(p.pitch > 0 && p.pitch < 10 * DEG, 'a little up, at the map');
});

test('look: a full-width swipe is 180 degrees, the room follows the finger, pitch clamps at 80', () => {
  const g = createBridgeGestures(() => ({ width: W, height: H }));
  g.setControl(true);
  const p = player({ pitch: 0 });
  const apply = (actions: ReturnType<typeof g.move>) => { for (const a of actions) if (a.kind === 'look') p.look(a.yaw, a.pitch); };
  // Drag left across the screen: turn right (from facing +Z, the viewer's right is -X).
  g.down({ id: 1, x: W, y: 400, t: 0 });
  for (let x = W; x >= 0; x -= 13) apply(g.move({ id: 1, x, y: 400, t: 0.1 }));
  apply(g.move({ id: 1, x: 0, y: 400, t: 0.2 }));
  g.up({ id: 1, x: 0, y: 400, t: 0.3 });
  assert.ok(Math.abs(Math.abs(p.yaw) - Math.PI) < 1e-6, `half a turn (${p.yaw})`);
  const q = player({ pitch: 0 });
  q.look(-LOOK.yawPerWidth * 0.5 * LOOK.FOLLOW, 0); // half a screen to the left
  assert.ok(Math.sin(q.yaw) < -0.99, 'dragging left turns to the right (-X)');
  // Drag up: look down; a long drag stops at 80 degrees.
  const r = player({ pitch: 0 });
  const up = createBridgeGestures(() => ({ width: W, height: H }));
  up.setControl(true);
  up.down({ id: 2, x: 200, y: 800, t: 0 });
  for (const a of up.move({ id: 2, x: 200, y: 600, t: 0.1 })) if (a.kind === 'look') r.look(a.yaw, a.pitch);
  assert.ok(r.pitch < 0 && Math.abs(r.pitch + 200 / H * 100 * DEG) < 1e-6, 'drag up looks down');
  r.look(0, -10); assert.equal(r.pitch, -80 * DEG);
  r.look(0, 10); assert.equal(r.pitch, 80 * DEG);
  r.look(0, 0); assert.equal(r.yaw, 0, 'looking never moves the body');
  assert.equal(r.x, SPAWN.x); assert.equal(r.z, SPAWN.z);
});

test('walking at pitch +80, 0 and -80 covers the same distance and never changes height on the floor', () => {
  const ends = [];
  for (const pitch of [80 * DEG, 0, -80 * DEG]) {
    const p = player({ x: 6, z: 22, yaw: 0, pitch });
    const eye = p.eye;
    p.walk(1.5);
    for (let t = 0; t < 1; t += 1 / 60) { p.update(1 / 60); assert.equal(p.eye, eye); }
    ends.push(p.z);
    assert.equal(p.x, 6);
  }
  for (const z of ends) assert.ok(Math.abs(z - 23.5) < 1e-3, `walked 1.5 m (${z})`);
});

test('a pinch walks: doubling the spread walks 3 m forward, halving it 3 m back', () => {
  const g = createBridgeGestures(() => ({ width: W, height: H }));
  g.setControl(true);
  const p = player({ x: -6, z: 21, yaw: 0, pitch: 0 });
  const apply = (actions: ReturnType<typeof g.move>) => { for (const a of actions) if (a.kind === 'walk') p.walk(a.metres); else assert.notEqual(a.kind, 'look'); };
  g.down({ id: 1, x: 150, y: 400, t: 0 }); g.down({ id: 2, x: 250, y: 400, t: 0 });
  for (let s = 1; s <= 20; s++) apply(g.move({ id: 2, x: 150 + 100 * (1 + s / 20), y: 400, t: s / 100 }));
  run(p, 1);
  assert.ok(Math.abs(p.z - 24) < 0.01, `3 m forward (${p.z})`);
  for (let s = 1; s <= 20; s++) apply(g.move({ id: 2, x: 150 + 200 / (1 + s / 20), y: 400, t: 0.3 + s / 100 }));
  run(p, 1);
  assert.ok(Math.abs(p.z - 21) < 0.01, `and back (${p.z})`);
});

test('keys walk and strafe relative to the facing, at KEYS.metresPerSecond, diagonals no faster, and stop when let go', () => {
  const p = player({ x: -6, z: 21, yaw: 0, pitch: 0 });
  p.drive(1, 0); run(p, 0.5); p.drive(0, 0); run(p, 1);
  const ahead = p.z - 21;
  assert.ok(Math.abs(ahead - KEYS.metresPerSecond * 0.5) < 0.05 && Math.abs(p.x + 6) < 1e-9, `W walks forward (+Z) about 1.5 m (${ahead})`);
  assert.equal(p.easing, false, 'and stops');
  // Yaw 0 faces +Z; his right is -X.
  const x0 = p.x; p.drive(0, 1); run(p, 0.3); p.drive(0, 0); run(p, 1);
  assert.ok(p.x < x0 - 0.7 && Math.abs(p.z - 21 - ahead) < 1e-9, `D strafes right (${p.x})`);
  // Turned a quarter to +X, W walks +X.
  p.set({ x: -6, z: 21, yaw: Math.PI / 2 });
  p.drive(1, 0); run(p, 0.3); p.drive(0, 0); run(p, 1);
  assert.ok(p.x > -6 + 0.7 && Math.abs(p.z - 21) < 1e-9, `W follows the facing (${p.x}, ${p.z})`);
  // A diagonal is no faster than one key.
  p.set({ x: -6, z: 21, yaw: 0 });
  p.drive(1, 1); run(p, 0.3); p.drive(0, 0); run(p, 1);
  const diag = Math.hypot(p.x + 6, p.z - 21);
  assert.ok(Math.abs(diag - ahead * 0.6) < 0.05, `diagonal ${diag}`);
  // Keys held while halted, set or sent walking are forgotten.
  p.drive(1, 0); p.halt(); run(p, 1);
  assert.equal(p.easing, false);
});

test('keys walk into nothing solid', () => {
  const p = player({ pitch: 0, yaw: Math.PI }); // on the dais, backing towards the rear wall
  p.drive(1, 0); run(p, 20);
  const at = p.pose; run(p, 2);
  assert.ok(Math.hypot(p.x - at.x, p.z - at.z) < 1e-6, 'stuck against the wall, not through it');
});

test('from the spawn, walking forward goes down the steps to the floor, and back up again', () => {
  const p = player({ pitch: 0 });
  p.walk(1.3); // the table's edge is 1.44 m ahead
  let last = p.eye;
  for (let t = 0; t < 1; t += 1 / 60) { p.update(1 / 60); assert.ok(p.eye <= last + 1e-9, 'never up while walking down'); last = p.eye; }
  assert.ok(Math.abs(p.z - (SPAWN.z + 1.3)) < 0.01 && p.ground === 0 && Math.abs(p.eye - EYE_HEIGHT) < 1e-9, `on the floor (${p.z}, ${p.ground})`);
  p.walk(-1.3); run(p);
  assert.ok(Math.abs(p.z - SPAWN.z) < 0.01 && p.ground === DAIS_HEIGHT, `back on the dais (${p.z}, ${p.ground})`);
  // Coming back at a slight angle still finds the steps.
  const q = player({ x: 0.25, z: 21.6, yaw: Math.PI - 0.08, pitch: 0 });
  q.walk(2); run(q);
  assert.equal(q.ground, DAIS_HEIGHT, 'up the steps from a little off-centre');
});

test('a huge pinch cannot cross the table or a wall', () => {
  const p = player({ x: 0, z: 21, yaw: 0 });
  p.walk(200); run(p, 3);
  assert.ok(p.z < 24.41 - 2.75, `stopped at the table (${p.z})`);
  const q = player({ x: 0, z: 21, yaw: -Math.PI / 2 }); // towards -X: the port wall
  q.walk(200); run(q, 3);
  assert.ok(q.x > -10.1 && isFree(q.x, q.z), `stopped at the wall (${q.x})`);
});

test('no random walk ever ends inside a footprint', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let walkNo = 0; walkNo < 40; walkNo++) {
    const p = player();
    for (let i = 0; i < 30; i++) {
      p.look((random() - 0.5) * 4, (random() - 0.5) * 2);
      p.walk((random() - 0.3) * 6);
      for (let t = 0; t < 0.3; t += 1 / 30) {
        p.update(1 / 30);
        assert.ok(isFree(p.x, p.z), `walk ${walkNo} step ${i}: (${p.x.toFixed(3)}, ${p.z.toFixed(3)}) is clear`);
      }
    }
  }
  assert.ok(FOOTPRINTS.length > 10);
});

test('a scripted walk reaches each workstation facing its screen, round everything, in 0.4 to 0.9 s', async () => {
  for (const id of Object.keys(STATIONS) as (keyof typeof STATIONS)[]) {
    const p = player();
    const goal = stationPose(id, p);
    const done = p.walkTo(goal);
    let t = 0;
    while (p.walking && t < 2) { p.update(1 / 60); t += 1 / 60; assert.ok(isFree(p.x, p.z), `${id}: clear at (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`); }
    assert.equal(await done, true);
    assert.ok(t >= 0.4 - 1e-6 && t <= 0.9 + 1 / 60, `${id} took ${t.toFixed(2)} s`);
    assert.equal(p.x, goal.x); assert.equal(p.z, goal.z);
    assert.ok(Math.abs(p.yaw - goal.yaw) < 1e-9 && Math.abs(p.pitch - goal.pitch) < 1e-9);
    // Faces the screen: the screen is straight ahead.
    const [sx, , sz] = STATIONS[id].screen;
    assert.ok(Math.abs(Math.atan2(sx - p.x, sz - p.z) - p.yaw) < 1e-6);
  }
  // Interrupted: resolves false.
  const p = player();
  const walk = p.walkTo(stationPose('income', p));
  p.update(0.1); p.stop();
  assert.equal(await walk, false);
});

test('the scripted walk turns the short way round', async () => {
  const p = player({ x: 6, z: 25, yaw: 170 * DEG, pitch: 0 });
  const done = p.walkTo({ x: 6, z: 25.5, yaw: -170 * DEG, pitch: 0 });
  p.update(0.2);
  assert.ok(Math.abs(Math.abs(p.yaw) - Math.PI) < 25 * DEG, 'through 180, not through 0');
  run(p); assert.equal(await done, true);
});

test('a pinch followed by one remaining finger neither looks, walks nor taps', () => {
  const g = createBridgeGestures(() => ({ width: W, height: H }));
  g.setControl(true);
  g.down({ id: 1, x: 100, y: 400, t: 0 }); g.down({ id: 2, x: 200, y: 400, t: 0.01 });
  assert.ok(g.move({ id: 2, x: 260, y: 400, t: 0.05 }).some(a => a.kind === 'walk'));
  assert.deepEqual(g.up({ id: 2, x: 260, y: 400, t: 0.1 }), []);
  assert.deepEqual(g.move({ id: 1, x: 300, y: 300, t: 0.2 }), [], 'the leftover finger does not look');
  assert.deepEqual(g.up({ id: 1, x: 300, y: 300, t: 0.25 }), [], 'nor tap');
  // A still leftover finger does not tap either.
  g.down({ id: 3, x: 100, y: 400, t: 1 }); g.down({ id: 4, x: 200, y: 400, t: 1 });
  g.up({ id: 4, x: 200, y: 400, t: 1.05 });
  assert.deepEqual(g.up({ id: 3, x: 100, y: 400, t: 1.1 }), []);
  // Once every finger is up, a fresh tap works.
  g.down({ id: 5, x: 50, y: 50, t: 2 });
  assert.deepEqual(g.up({ id: 5, x: 52, y: 51, t: 2.1 }), [{ kind: 'tap', x: 52, y: 51 }]);
  // A tap is short and still.
  g.down({ id: 6, x: 50, y: 50, t: 3 });
  assert.deepEqual(g.up({ id: 6, x: 50, y: 50, t: 3.9 }), [], 'too long');
  g.down({ id: 7, x: 50, y: 50, t: 4 }); g.move({ id: 7, x: 70, y: 50, t: 4.05 });
  assert.deepEqual(g.up({ id: 7, x: 51, y: 50, t: 4.1 }).filter(a => a.kind === 'tap'), [], 'moved too far');
  // pointercancel ends a gesture without a tap, and a cancelled pinch leaves the other finger dead.
  g.down({ id: 8, x: 50, y: 50, t: 5 });
  assert.deepEqual(g.cancel({ id: 8 }), []);
  g.down({ id: 9, x: 50, y: 50, t: 6 }); g.down({ id: 10, x: 90, y: 50, t: 6 });
  g.cancel({ id: 10 });
  assert.deepEqual(g.move({ id: 9, x: 200, y: 50, t: 6.1 }), []);
  assert.deepEqual(g.up({ id: 9, x: 200, y: 50, t: 6.2 }), []);
  assert.equal(g.active, false);
});

test('locked input does nothing, and unlocking with a finger down causes no jump in position or view', () => {
  const g = createBridgeGestures(() => ({ width: W, height: H }));
  const p = player();
  const before = p.pose;
  const apply = (actions: ReturnType<typeof g.move>) => { for (const a of actions) { if (a.kind === 'look') p.look(a.yaw, a.pitch); if (a.kind === 'walk') p.walk(a.metres); } return actions; };
  // Locked (the default): no look, no walk.
  g.down({ id: 1, x: 100, y: 400, t: 0 });
  const drag = apply(g.move({ id: 1, x: 300, y: 300, t: 0.1 }));
  assert.ok(drag.every(a => a.kind === 'drag'), 'a locked drag is only offered to the globe');
  g.down({ id: 2, x: 50, y: 400, t: 0.2 });
  assert.deepEqual(apply(g.move({ id: 2, x: 0, y: 400, t: 0.3 })), []);
  run(p);
  assert.deepEqual(p.pose, before);
  // Unlock with both fingers still down, then move them: nothing.
  g.setControl(true);
  assert.deepEqual(apply(g.move({ id: 1, x: 10, y: 10, t: 1 })), []);
  assert.deepEqual(apply(g.move({ id: 2, x: 300, y: 400, t: 1 })), []);
  assert.deepEqual(g.up({ id: 1, x: 10, y: 10, t: 1.1 }), []);
  assert.deepEqual(g.up({ id: 2, x: 300, y: 400, t: 1.1 }), []);
  run(p);
  assert.deepEqual(p.pose, before);
  // A drag in progress when control is taken stops at once.
  g.down({ id: 3, x: 100, y: 400, t: 2 });
  apply(g.move({ id: 3, x: 150, y: 400, t: 2.1 }));
  const turned = p.yaw;
  g.setControl(false);
  apply(g.move({ id: 3, x: 300, y: 400, t: 2.2 }));
  assert.equal(p.yaw, turned);
  // The player's own easing stops too.
  p.walk(3); p.update(1 / 60); p.stop();
  const at = p.pose; run(p);
  assert.deepEqual(p.pose, at);
});
