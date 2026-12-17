// The player on the bridge: a Plutonian soldier walking the Command & Control room in first person.
//
// createBridgePlayer holds where he stands and where he looks (x, z, yaw, pitch; model space of the ship, metres and
// radians), eases his walking, keeps him out of everything (bridge-collision.js) and plays scripted walks (to a
// workstation, back to the spawn). createBridgeGestures turns pointer events into look, walk and tap. Both are pure
// logic, no DOM and no rendering, so Node tests drive them (tests/bridge-player.test.ts); ship-scene.js wires them up.
//
// Yaw 0 faces +Z (the windows); forward is (sin yaw, cos yaw) on the floor. Pitch 0 is level, positive looks up.
import { EYE_HEIGHT, SPAWN, SPAWN_LOOK, STATIONS, findPath, groundAt, move, nearestFree, pathLength } from './bridge-collision.js';

const DEG = Math.PI / 180;
/**
 * Look: one full-width swipe turns 180 degrees, one full-height swipe tilts 100 degrees. FOLLOW 1: the room follows the
 * finger (drag left to turn right, drag up to look down); -1 flips both.
 */
export const LOOK = { yawPerWidth: Math.PI, pitchPerHeight: 100 * DEG, maxPitch: 80 * DEG, FOLLOW: 1 };
/** Walk: doubling the fingers' spread walks 3 m (halving it walks 3 m back), eased over about 0.1 s. */
export const WALK = { metresPerDoubling: 3, easeSeconds: 0.1, substep: 0.1 };
/** Keys (desktop, WASD): held keys walk and strafe at this speed, reaching it (and stopping) over about easeSeconds. */
export const KEYS = { metresPerSecond: 3, easeSeconds: 0.08 };
/** Taps: a still, short touch. */
export const TAP = { maxMove: 10, maxSeconds: 0.8 };
/** Scripted walks take this long, from short to long routes. */
export const WALK_SECONDS = { min: 0.4, max: 0.9, perMetre: 0.05 };

const wrap = (a) => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (x) => x * x * (3 - 2 * x);

/** Yaw and pitch that look from an eye at (x, eyeY, z) to a point (all heights above the floor). */
export function lookAt(x, eyeY, z, target) {
  const dx = target[0] - x, dy = target[1] - eyeY, dz = target[2] - z;
  return { yaw: Math.atan2(dx, dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}
/** The spawn pose: on the dais, looking at the middle of the map. */
export function spawnPose() {
  const eye = groundAt(SPAWN.x, SPAWN.z) + EYE_HEIGHT;
  return { x: SPAWN.x, z: SPAWN.z, ...lookAt(SPAWN.x, eye, SPAWN.z, [SPAWN_LOOK.x, SPAWN_LOOK.y, SPAWN_LOOK.z]) };
}
/** Where to stand for workstation `id` (the spot nearer to `from`) and the pose facing its screen. */
export function stationPose(id, from) {
  const station = STATIONS[id];
  const [x, z] = station.spots.reduce((best, s) => Math.hypot(s[0] - from.x, s[1] - from.z) < Math.hypot(best[0] - from.x, best[1] - from.z) ? s : best);
  return { x, z, ...lookAt(x, groundAt(x, z) + EYE_HEIGHT, z, station.screen) };
}

export function createBridgePlayer(start = spawnPose()) {
  const state = { x: start.x, z: start.z, yaw: start.yaw, pitch: start.pitch };
  let pending = 0; // metres still to walk (eased out)
  const held = { forward: 0, right: 0 }; // keys held (-1..1 each)
  const speed = { forward: 0, right: 0 }; // m/s, easing towards the keys held
  const still = () => { pending = 0; held.forward = held.right = speed.forward = speed.right = 0; };
  let script = null; // { path, length, from, to, seconds, t, resolve }
  const finish = (result) => { const s = script; script = null; s?.resolve(result); };
  const player = {
    get x() { return state.x; }, get z() { return state.z; }, get yaw() { return state.yaw; }, get pitch() { return state.pitch; },
    /** Height of the ground under him, and of his eyes, above the floor. */
    get ground() { return groundAt(state.x, state.z); },
    get eye() { return groundAt(state.x, state.z) + EYE_HEIGHT; },
    get pose() { return { x: state.x, z: state.z, yaw: state.yaw, pitch: state.pitch }; },
    /** True while a scripted walk is playing; `route` is what remains of it. */
    get walking() { return !!script; },
    /** True while a pinch's walk is still easing out. */
    get easing() { return pending !== 0 || speed.forward !== 0 || speed.right !== 0 || held.forward !== 0 || held.right !== 0; },
    get route() {
      if (!script) return null;
      return [{ x: state.x, z: state.z }, ...script.path.slice(script.next ?? 1)];
    },
    /** Turn the head by (dYaw, dPitch) radians; pitch stays within +-80 degrees. Never moves the body. */
    look(dYaw, dPitch) {
      if (script) return;
      state.yaw = wrap(state.yaw + dYaw);
      state.pitch = clamp(state.pitch + dPitch, -LOOK.maxPitch, LOOK.maxPitch);
    },
    /** Walk `metres` forward (negative: back), along the floor in the facing direction, eased over WALK.easeSeconds. */
    walk(metres) { if (!script && Number.isFinite(metres)) pending += metres; },
    /**
     * Keys held: forward (+1 W, -1 S) and right (+1 D, -1 A). He walks that way, relative to where he faces, at
     * KEYS.metresPerSecond (diagonals no faster) until they change; drive(0, 0) lets him stop.
     */
    drive(forward, right) {
      held.forward = clamp(Number(forward) || 0, -1, 1); held.right = clamp(Number(right) || 0, -1, 1);
      const len = Math.hypot(held.forward, held.right);
      if (len > 1) { held.forward /= len; held.right /= len; }
    },
    /** Stop any walking still easing out and forget held keys (a scripted walk carries on). */
    halt() { still(); },
    /** Stop any walking still easing out, and any scripted walk (it resolves false). */
    stop() { still(); finish(false); },
    /** Place him (a review aid and the scene's resets); pushed to the nearest free point. */
    set(pose) {
      finish(false); still();
      const p = nearestFree(pose.x ?? state.x, pose.z ?? state.z);
      state.x = p.x; state.z = p.z;
      if (pose.yaw !== undefined) state.yaw = wrap(pose.yaw);
      if (pose.pitch !== undefined) state.pitch = clamp(pose.pitch, -LOOK.maxPitch, LOOK.maxPitch);
    },
    /**
     * Walk to `goal` ({ x, z, yaw, pitch }) round everything (`circles`: the patrols as they stand), turning the short
     * way to the goal's yaw and pitch on the way: 0.4 to 0.9 s by distance. Resolves true on arrival, false if
     * interrupted (stop, set, another walk) or if there is no way there.
     */
    walkTo(goal, circles = []) {
      finish(false); still();
      return new Promise((resolve) => {
        const path = findPath({ x: state.x, z: state.z }, { x: goal.x, z: goal.z }, circles);
        if (!path) { resolve(false); return; }
        const length = pathLength(path);
        const seconds = clamp(WALK_SECONDS.min + length * WALK_SECONDS.perMetre, WALK_SECONDS.min, WALK_SECONDS.max);
        script = { path, length, seconds, t: 0, next: 1, resolve,
          from: { yaw: state.yaw, pitch: state.pitch }, to: { yaw: state.yaw + wrap(goal.yaw - state.yaw), pitch: goal.pitch } };
      });
    },
    /** Advance by dt seconds; `circles` are moving bodies ({ x, z, r }) that block him (the patrols). */
    update(dt, circles = []) {
      if (script) {
        const s = script;
        s.t = Math.min(s.seconds, s.t + dt);
        const k = ease(s.t / s.seconds);
        // Position along the path by distance.
        let along = k * s.length, i = 1;
        for (; i < s.path.length; i++) {
          const a = s.path[i - 1], b = s.path[i], seg = Math.hypot(b.x - a.x, b.z - a.z);
          if (along <= seg || i === s.path.length - 1) {
            const u = seg ? Math.min(1, along / seg) : 1;
            state.x = a.x + (b.x - a.x) * u; state.z = a.z + (b.z - a.z) * u;
            break;
          }
          along -= seg;
        }
        s.next = Math.min(i, s.path.length - 1); // the next path point ahead
        state.yaw = wrap(s.from.yaw + (s.to.yaw - s.from.yaw) * k);
        state.pitch = s.from.pitch + (s.to.pitch - s.from.pitch) * k;
        if (s.t >= s.seconds) { const end = s.path.at(-1); state.x = end.x; state.z = end.z; state.yaw = wrap(s.to.yaw); state.pitch = s.to.pitch; finish(true); }
        return;
      }
      const k = 1 - Math.exp(-dt / KEYS.easeSeconds);
      for (const axis of ['forward', 'right']) {
        const target = held[axis] * KEYS.metresPerSecond;
        speed[axis] += (target - speed[axis]) * k;
        if (Math.abs(target - speed[axis]) < 1e-3) speed[axis] = target;
      }
      let step = 0;
      if (pending) {
        step = pending * (1 - Math.exp(-dt / WALK.easeSeconds));
        if (Math.abs(pending - step) < 1e-3) step = pending;
        pending -= step;
      }
      const ahead = step + speed.forward * dt, side = speed.right * dt;
      if (!ahead && !side) return;
      // Forward is (sin yaw, cos yaw); right of it is (-cos yaw, sin yaw) (yaw 0 faces +Z, +X is on his left).
      const sin = Math.sin(state.yaw), cos = Math.cos(state.yaw);
      const p = move(state.x, state.z, sin * ahead - cos * side, cos * ahead + sin * side, circles, WALK.substep);
      state.x = p.x; state.z = p.z;
    },
  };
  return player;
}

/**
 * Touch and mouse gestures for the bridge (on desktop the keys walk: KEYS, player.drive). Feed it pointer events ({ id, x, y, t }: client px and seconds) and the view's
 * size; each call returns the actions it caused:
 * - { kind: 'look', yaw, pitch }: radians to turn the head (in control only);
 * - { kind: 'walk', metres } (in control only);
 * - { kind: 'tap', x, y }: one still, short touch, never part of a pinch;
 * - { kind: 'drag', id, dx, dy, x, y, t } and { kind: 'dragEnd', id, cancelled }: a one-finger drag while out of control
 *   (the scene lets a drag that starts on the globe turn it), in fractions of the view's width and height.
 * One finger looks, two fingers walk. When a pinch ends with one finger still down, nothing more happens until every
 * finger has lifted. Taking or losing control does the same to fingers already down, so they never move anything.
 */
export function createBridgeGestures(size = () => ({ width: 1, height: 1 })) {
  const pointers = new Map(); // id -> { x, y, x0, y0, t0 }
  let control = false, dead = false, mode = 'none', drag = null, lastSpread = 0, pair = null;
  const spread = () => { const [a, b] = pair.map((id) => pointers.get(id)); return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)); };
  const reset = () => { mode = 'none'; drag = null; pair = null; };
  return {
    get control() { return control; },
    get active() { return pointers.size > 0; },
    setControl(on) {
      on = !!on;
      if (on === control) return [];
      control = on;
      const out = drag?.moved ? [{ kind: 'dragEnd', id: drag.id, cancelled: true }] : [];
      if (pointers.size) { dead = true; reset(); }
      return out;
    },
    down(e) {
      pointers.set(e.id, { x: e.x, y: e.y, x0: e.x, y0: e.y, t0: e.t });
      if (dead) return [];
      if (pointers.size === 1) { mode = 'one'; drag = { id: e.id, moved: false }; return []; }
      if (pointers.size === 2) {
        const out = drag?.moved ? [{ kind: 'dragEnd', id: drag.id, cancelled: true }] : [];
        mode = 'pinch'; drag = null; pair = [...pointers.keys()]; lastSpread = spread();
        return out;
      }
      return []; // a third finger changes nothing
    },
    move(e) {
      const p = pointers.get(e.id);
      if (!p) return [];
      const lastX = p.x, lastY = p.y;
      p.x = e.x; p.y = e.y;
      if (dead) return [];
      if (mode === 'pinch' && pair.includes(e.id)) {
        const now = spread(), metres = Math.log(now / lastSpread) / Math.LN2 * WALK.metresPerDoubling;
        lastSpread = now;
        return control && metres ? [{ kind: 'walk', metres }] : [];
      }
      if (mode !== 'one' || drag?.id !== e.id) return [];
      if (!drag.moved && Math.hypot(p.x - p.x0, p.y - p.y0) < TAP.maxMove) return [];
      // The drag starts once the finger has moved a tap's limit; it turns the view from there by what it moved since.
      const fromX = drag.moved ? lastX : p.x0, fromY = drag.moved ? lastY : p.y0;
      drag.moved = true;
      const { width, height } = size(), fx = (p.x - fromX) / width, fy = (p.y - fromY) / height;
      if (!control) return [{ kind: 'drag', id: e.id, dx: fx, dy: fy, x: p.x, y: p.y, t: e.t }];
      return [{ kind: 'look', yaw: fx * LOOK.yawPerWidth * LOOK.FOLLOW, pitch: fy * LOOK.pitchPerHeight * LOOK.FOLLOW }];
    },
    up(e) { return end(e, false); },
    /** A pointercancel: the gesture ends without a tap. */
    cancel(e) { return end(e, true); },
  };
  function end(e, cancelled) {
    const p = pointers.get(e.id);
    if (!p) return [];
    pointers.delete(e.id);
    const out = [];
    if (!dead && mode === 'one' && drag?.id === e.id) {
      if (drag.moved) out.push({ kind: 'dragEnd', id: e.id, cancelled });
      else if (!cancelled && Math.hypot(e.x - p.x0, e.y - p.y0) < TAP.maxMove && e.t - p.t0 < TAP.maxSeconds) out.push({ kind: 'tap', x: e.x, y: e.y });
      reset();
    } else if (!dead && mode === 'pinch' && pointers.size) dead = true; // a pinch's leftover finger does nothing
    if (!pointers.size) { dead = false; reset(); }
    return out;
  }
}
