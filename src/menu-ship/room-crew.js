// Life for the C&C room's crew (the soldier bodies baked into cc-room.glb by art/command-control-interior/model/cc-crew.mjs).
// Deliberately simple, no rig: every seated or standing crew member now and then turns to look around and back, and a few
// extra soldiers, copies of the standing map-watcher (the same soldier body, so CLAUDE.md's soldier rule holds), patrol
// fixed routes with a light step bob and the occasional glance left or right. All timings are randomised per soldier so
// nobody moves in sync.
//
// One more copy is the player's own soldier (the bridge is walked in first person: bridge-player.js). He stands where the
// player stands; the scene shows him only while the camera is outside his head (the dive in and out). Patrols wait
// rather than walk into him, or across a route he is walking (bridge-collision.js patrolMustWait).
import * as THREE from 'three';
import { BODY_RADIUS, patrolMustWait } from './bridge-collision.js';

const SEATED = ['commander', 'operator1', 'operator3', 'operator4'];
const STANDING = ['mapwatcher'];
// Patrol routes in ship glTF coordinates (x, z) on the room floor (y 22.70). Clear lanes, from the model's bounds: the
// projector covers |x| < 2.75, z 21.7..27.2; the command dais |x| < 1.8, z < 20.5; the side workstations |x| > 7.4, the front ones (Armory, Hangar) |x| 2.3..5.2 at z > 26.8; the
// map-watcher stands at (2.65, 21.9). Each route is walked out and back, with a pause at both ends.
// body: whose rank armour the walker wears (the GLB holds one body mesh per crew rank).
const PATROLS = [
  { body: 'operator3', speed: 1.0, route: [[-5.3, 21.8], [-6.0, 25.0], [-7.2, 28.2]] }, // port side to the empty window corner
  { body: 'operator1', speed: 1.15, route: [[5.8, 22.6], [6.0, 25.2], [7.2, 28.2]] }, // starboard side to the empty window corner
  { body: 'operator4', speed: 0.9, route: [[-9.3, 19.6], [-2.4, 19.7]] }, // along the back wall, port
  { body: 'mapwatcher', speed: 1.05, route: [[9.3, 19.6], [3.4, 19.6]] }, // along the back wall, starboard
];
const STRIDE = 0.62; // metres per step: one bob per step
const BOB = 0.035; // bob height in metres
const TURN_RATE = 3.2; // rad/s a walker turns towards its heading

const random = (a, b) => a + Math.random() * (b - a);
const smooth = (x) => x * x * (3 - 2 * x);
const yawAxis = new THREE.Vector3(0, 1, 0);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** A look-around: turn `angle` over `turn` seconds, hold, turn back. Returns the yaw offset at time t. */
function glance(state, t, { range, pause }) {
  if (t >= state.end) {
    state.start = t + random(...pause);
    state.angle = (Math.random() < 0.5 ? -1 : 1) * random(range * 0.5, range);
    state.turn = random(0.45, 0.8);
    state.hold = random(0.7, 2.2);
    state.end = state.start + state.turn * 2 + state.hold;
  }
  if (t < state.start) return 0;
  const u = t - state.start, { turn, hold, angle } = state;
  if (u < turn) return angle * smooth(u / turn);
  if (u < turn + hold) return angle;
  return angle * smooth(Math.max(0, 1 - (u - turn - hold) / turn));
}
const newGlance = (t, first) => ({ start: 0, end: t + random(...first), angle: 0, turn: 0, hold: 0 });

export function createRoomCrew(group, floorY = 22.7) {
  const crew = group.getObjectByName('crew');
  if (!crew) return { update() {}, walkers: 0 };
  const t0 = performance.now() / 1000;
  const idle = [...SEATED, ...STANDING].map(name => crew.getObjectByName(name)).filter(Boolean).map(node => ({
    node, base: node.quaternion.clone(), seated: SEATED.includes(node.name),
    look: newGlance(t0, [0.5, 6]), // staggered: the first glance of each lands somewhere in the first few seconds
  }));

  const template = crew.getObjectByName('mapwatcher');
  // A standing copy of the map-watcher wearing `rank`'s armour (the GLB holds one body mesh per crew rank).
  const standing = (name, rank) => {
    const node = template.clone(true);
    node.name = name;
    node.quaternion.identity();
    node.getObjectByName('mapwatcher_lean')?.quaternion.identity(); // stand straight, not leaning back to look up at the map
    const body = node.getObjectByName('mapwatcher_body'), source = crew.getObjectByName(`${rank}_body`);
    if (body?.isMesh && source?.isMesh) body.geometry = source.geometry;
    crew.add(node);
    return node;
  };
  const walkers = [];
  const player = template ? standing('player', 'operator4') : null;
  if (player) player.visible = false;
  const me = { x: 0, z: 0, ground: 0, yaw: 0, route: null, here: false }; // where the player is (setPlayer)
  if (template) {
    for (const [index, patrol] of PATROLS.entries()) {
      const node = standing(`patrol${index + 1}`, patrol.body);
      // Out and back: the route forwards, then its inner points in reverse.
      const points = patrol.route.map(([x, z]) => new THREE.Vector2(x, z));
      const loop = [...points, ...points.slice(1, -1).reverse()];
      const legs = loop.map((p, i) => ({ from: p, to: loop[(i + 1) % loop.length], length: p.distanceTo(loop[(i + 1) % loop.length]) }));
      const turnAround = new Set([points.length - 2, loop.length - 1]); // legs that end at a route end: pause there
      const walker = { node, legs, turnAround, speed: patrol.speed * random(0.92, 1.08), leg: Math.floor(Math.random() * legs.length),
        along: 0, wait: random(0, 2), heading: 0, walked: Math.random() * STRIDE, look: newGlance(t0, [1, 7]) };
      walker.along = Math.random() * legs[walker.leg].length;
      const { from, to } = legs[walker.leg];
      walker.heading = Math.atan2(to.x - from.x, to.y - from.y);
      walkers.push(walker);
    }
  }

  const q = new THREE.Quaternion(), point = new THREE.Vector2(), next = new THREE.Vector2(), from = { x: 0, z: 0 }, to = { x: 0, z: 0 };
  const at = (w, along, out) => { const leg = w.legs[w.leg]; return out.copy(leg.from).lerp(leg.to, leg.length ? along / leg.length : 0); };
  /** Would this frame's step take walker `w` into the player's way? */
  function inTheWay(w, dt) {
    if (!me.here) return false;
    at(w, w.along, point); at(w, w.along + w.speed * dt, next);
    from.x = point.x; from.z = point.y; to.x = next.x; to.z = next.y;
    return patrolMustWait(from, to, me, me.route);
  }
  let last = t0;
  return {
    walkers: walkers.length,
    /** The patrols as bodies on the floor plan ({ x, z, r }), for the player's collision. */
    get patrols() { return walkers.map((w) => ({ x: w.node.position.x, z: w.node.position.z, r: BODY_RADIUS })); },
    /**
     * Where the player stands ({ x, z } on the floor plan, `ground` above the floor, `yaw`; `route`: the rest of a walk
     * he is making, or null), and whether his body is shown. Null: he is not in the room.
     */
    setPlayer(state, visible = false) {
      me.here = !!state;
      if (state) Object.assign(me, state);
      if (!player) return;
      player.visible = !!state && visible;
      if (state) {
        player.position.set(state.x, floorY + state.ground, state.z);
        player.quaternion.setFromAxisAngle(yawAxis, state.yaw); // the soldier body faces +z, as yaw 0 does
      }
    },
    /** motion false (prefers-reduced-motion, review stills): everyone holds still in their rest pose. */
    update(motion = true) {
      const t = performance.now() / 1000, dt = Math.min(0.1, t - last);
      last = t;
      for (const c of idle) {
        const yaw = motion ? glance(c.look, t, c.seated ? { range: 0.45, pause: [3, 9] } : { range: 0.8, pause: [2.5, 7] }) : 0;
        c.node.quaternion.copy(c.base).multiply(q.setFromAxisAngle(yawAxis, yaw));
      }
      for (const w of walkers) {
        let leg = w.legs[w.leg], bob = 0;
        if (motion) {
          if (w.wait > 0) w.wait -= dt;
          else if (inTheWay(w, dt)) {
            // The player is in the way: hold still (no step bob) until he has moved.
          } else {
            w.along += w.speed * dt; w.walked += w.speed * dt;
            while (w.along >= leg.length) {
              w.along -= leg.length;
              if (w.turnAround.has(w.leg)) { w.wait = random(1.2, 3); w.along = 0; }
              w.leg = (w.leg + 1) % w.legs.length; leg = w.legs[w.leg];
              if (w.wait > 0) break;
            }
            bob = Math.abs(Math.sin(w.walked / STRIDE * Math.PI)) * BOB;
          }
        }
        point.copy(leg.from).lerp(leg.to, leg.length ? w.along / leg.length : 0);
        const goal = Math.atan2(leg.to.x - leg.from.x, leg.to.y - leg.from.y); // the soldier body faces +z
        w.heading += THREE.MathUtils.clamp(wrap(goal - w.heading), -TURN_RATE * dt, TURN_RATE * dt);
        const look = motion ? glance(w.look, t, { range: 0.6, pause: [2.5, 6] }) : 0;
        w.node.position.set(point.x, floorY + bob, point.y);
        w.node.quaternion.setFromAxisAngle(yawAxis, w.heading + look);
      }
    },
  };
}
