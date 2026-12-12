import * as THREE from 'three';

/**
 * Heavy, hovering-dropship feel for the battlefield camera (dev prototype, deployment screen with ?ramp only).
 *
 * The camera's controls (OrbitControls, CameraTwist, zoom buttons) keep moving the camera as before, but what they set
 * is now only the goal: where the ship wants to be. The view actually drawn is the ship, which chases that goal like a
 * heavy body: it speeds up gently, cruises at a capped top speed however far the goal is, and brakes to a stop on it.
 * Distance never shortens the trip; a long pan simply takes longer. It banks into sideways acceleration,
 * dips its nose when speeding forward and lifts it when braking, and bobs gently while hovering.
 *
 * Between frames the camera object holds the drawn pose, so taps, labels and anything else that projects through the
 * camera match what is on screen. Each frame the renderer calls restore() before the controls update, which swaps the
 * goal back in (carrying over anything that moved the camera meanwhile, such as a zoom button or a resize), then fly()
 * after it, which saves the new goal and puts the drawn pose in its place.
 *
 * The chase is done on the target and on the camera's offset from it in spherical form (log distance, azimuth, polar
 * angle), so twisting or zooming swings the ship around its target rather than cutting across the arc.
 */

/**
 * The ship's limits, per kind of motion: top speed and acceleration (braking uses the same). Moving is in views (the
 * camera's distance to its target) so it feels the same at any zoom; zooming is in log distance (0.47 is a 1.6x zoom
 * step); turning (twist and tilt) is in radians. BRAKE_MARGIN (under 1) plans the stop at a little less than full
 * braking, so the ship has acceleration to spare and stops on the goal instead of past it.
 */
const MOVE_SPEED = 0.25, MOVE_ACCEL = 0.4;
const ZOOM_SPEED = 0.3, ZOOM_ACCEL = 0.6;
const TURN_SPEED = 0.45, TURN_ACCEL = 0.9;
const BRAKE_MARGIN = 0.6;
/**
 * The goal is kept within LEASH seconds of travel from where the ship is, at its current speed and acceleration, so a
 * big pinch or flick does not queue up a long flight (user, 2026-12-12: cap it at 2 seconds' worth). The cap is written
 * back to the controls, so the controls never hold a goal further off than that.
 */
const LEASH = 2;
/**
 * Bank and nose: radians of roll per view/s² of sideways acceleration and of pitch per view/s² forward (views being the
 * camera's distance to its target), each softly capped at TILT_MAX. ACCEL_SMOOTH (seconds) takes the edge off.
 */
const BANK = 0.1, NOSE = 0.07, TILT_MAX = THREE.MathUtils.degToRad(6), ACCEL_SMOOTH = 0.25;
/** Hover: vertical bob (fraction of the view distance) and roll wobble (radians), with their slow periods (seconds). */
/**
 * Throttle (for the thruster sound): how hard the engines work, 0 hovering to 1 full. Mostly the speed as a fraction of
 * the top speed, plus a share of the acceleration as a fraction of the most the ship can do; the busiest kind of motion
 * sets it. THROTTLE_SMOOTH (seconds) eases it.
 */
const THROTTLE_SPEED = 0.75, THROTTLE_ACCEL = 0.45, THROTTLE_SMOOTH = 0.15;
const BOB = 0.004, BOB_PERIOD = 4.3, WOBBLE = THREE.MathUtils.degToRad(0.35), WOBBLE_PERIOD = 6.1;

const TAU = Math.PI * 2;
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);

/** Channels: target x, y, z, log distance, azimuth, polar; grouped by the kind of motion that limits them. */
const CHANNELS = 6;
const GROUPS = [
  { channels: [0, 1, 2], speed: MOVE_SPEED, accel: MOVE_ACCEL, inViews: true },
  { channels: [3], speed: ZOOM_SPEED, accel: ZOOM_ACCEL, inViews: false },
  { channels: [4, 5], speed: TURN_SPEED, accel: TURN_ACCEL, inViews: false },
];
/** Closer than this (in the group's units) and slower than ARRIVED_SPEED, the ship is on the goal. */
const ARRIVED = 1e-4, ARRIVED_SPEED = 1e-3;

export class ShipCamera {
  /** Where the drawn view looks (its orbit target); the foreground ramp reads its motion from this. */
  readonly target = new THREE.Vector3();
  private readonly goalPosition = new THREE.Vector3();
  /** The pose last left on the camera, to tell what moved it between frames. */
  private readonly drawnPosition = new THREE.Vector3();
  private readonly state = new Float64Array(CHANNELS);
  private readonly rate = new Float64Array(CHANNELS);
  private readonly goal = new Float64Array(CHANNELS);
  private readonly offset = new THREE.Vector3();
  private readonly spherical = new THREE.Spherical();
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly roll = new THREE.Quaternion();
  private readonly tilt = new THREE.Quaternion();
  private readonly lastVelocity = new THREE.Vector3();
  private accelRight = 0; private accelForward = 0;
  /** How hard the engines are working: 0 hovering, 1 full thrust (see THROTTLE_SPEED). */
  throttle = 0;
  private readonly groupSpeed = new Float64Array(GROUPS.length);
  private lastTime = 0;
  private holding = false;
  private snapNext = true;

  /**
   * One step of a group toward its goal: the speed wanted is the top speed, or less where braking at the group's
   * acceleration must begin (and never more than reaches the goal this step); the velocity turns toward it no faster
   * than that acceleration.
   */
  private arrive(group: typeof GROUPS[number], h: number) {
    const { channels } = group, scale = group.inViews ? Math.exp(this.state[3]) : 1;
    let gap = 0, speed = 0;
    for (const i of channels) { gap += ((this.goal[i] - this.state[i]) / scale) ** 2; speed += (this.rate[i] / scale) ** 2; }
    gap = Math.sqrt(gap); speed = Math.sqrt(speed);
    if (gap < ARRIVED && speed < ARRIVED_SPEED) { for (const i of channels) { this.state[i] = this.goal[i]; this.rate[i] = 0; } return; }
    const wanted = Math.min(group.speed, Math.sqrt(2 * group.accel * BRAKE_MARGIN * gap), gap / h) / Math.max(gap, 1e-9);
    let change = 0;
    for (const i of channels) change += ((this.goal[i] - this.state[i]) / scale * wanted - this.rate[i] / scale) ** 2;
    change = Math.sqrt(change);
    const limit = group.accel * h, k = change > limit ? limit / change : 1;
    for (const i of channels) {
      this.rate[i] += ((this.goal[i] - this.state[i]) * wanted - this.rate[i]) * k;
      this.state[i] += this.rate[i] * h;
    }
  }

  /**
   * Pulls a group's goal in to the distance the ship can cover in LEASH seconds: from its current speed, speeding up at
   * the group's acceleration until the top speed, then cruising. Returns whether it moved the goal.
   */
  private leash(group: typeof GROUPS[number]) {
    const { channels } = group, scale = group.inViews ? Math.exp(this.state[3]) : 1;
    let gap = 0, speed = 0;
    for (const i of channels) { gap += ((this.goal[i] - this.state[i]) / scale) ** 2; speed += (this.rate[i] / scale) ** 2; }
    gap = Math.sqrt(gap); speed = Math.min(group.speed, Math.sqrt(speed));
    const rise = Math.min(LEASH, (group.speed - speed) / group.accel);
    const reach = (speed + group.accel * rise / 2) * rise + Math.min(group.speed, speed + group.accel * rise) * (LEASH - rise);
    if (gap <= reach) return false;
    for (const i of channels) this.goal[i] = this.state[i] + (this.goal[i] - this.state[i]) * reach / gap;
    return true;
  }

  /** Throttle from each group's speed and its change over the frame; the busiest group sets it. */
  private updateThrottle(dt: number) {
    let wanted = 0;
    GROUPS.forEach((group, g) => {
      const scale = group.inViews ? Math.exp(this.state[3]) : 1;
      let speed = 0;
      for (const i of group.channels) speed += (this.rate[i] / scale) ** 2;
      speed = Math.sqrt(speed);
      const accel = Math.abs(speed - this.groupSpeed[g]) / dt;
      this.groupSpeed[g] = speed;
      wanted = Math.max(wanted, THROTTLE_SPEED * speed / group.speed + THROTTLE_ACCEL * accel / group.accel);
    });
    this.throttle += (Math.min(1, wanted) - this.throttle) * (1 - Math.exp(-dt / THROTTLE_SMOOTH));
  }

  /** Scales the ship's distance from its target along with a reframed goal (a resize), so it is not flown or leashed. */
  rescale(factor: number) { if (factor > 0) this.state[3] += Math.log(factor); }

  /** The next frame jumps straight to the goal (a reset or reframe, not flight). */
  snap() { this.snapNext = true; }

  /** Puts the goal pose back on the camera before the controls update it. Call once per frame. */
  restore(camera: THREE.PerspectiveCamera) {
    if (!this.holding) return;
    // Whatever moved the camera since fly() (zoom buttons, resize, a twist gesture) moved the goal by as much.
    camera.position.sub(this.drawnPosition).add(this.goalPosition);
    this.holding = false;
  }

  /**
   * Takes the camera's pose (set by the controls) as the goal, steps the ship toward it and leaves the drawn pose on the
   * camera. `goalTarget` is the controls' orbit target; a goal beyond the leash (LEASH) is pulled in, on it and on the
   * camera's goal pose alike.
   */
  fly(camera: THREE.PerspectiveCamera, goalTarget: THREE.Vector3) {
    const now = performance.now() / 1000, dt = Math.min(0.1, now - this.lastTime);
    this.lastTime = now;
    this.goalPosition.copy(camera.position);
    this.offset.subVectors(camera.position, goalTarget);
    this.spherical.setFromVector3(this.offset);
    const g = this.goal;
    g[0] = goalTarget.x; g[1] = goalTarget.y; g[2] = goalTarget.z;
    g[3] = Math.log(Math.max(1e-3, this.spherical.radius)); g[5] = this.spherical.phi;
    // Azimuth unwrapped to the turn nearest the ship's, so it never spins the long way round.
    g[4] = this.state[4] + Math.atan2(Math.sin(this.spherical.theta - this.state[4]), Math.cos(this.spherical.theta - this.state[4]));
    if (this.snapNext || dt <= 0) {
      this.state.set(g); this.rate.fill(0); this.lastVelocity.set(0, 0, 0); this.accelRight = this.accelForward = 0;
      this.snapNext = false; this.throttle = 0; this.groupSpeed.fill(0);
    } else {
      let pulled = false;
      for (const group of GROUPS) pulled = this.leash(group) || pulled;
      if (pulled) {
        goalTarget.set(g[0], g[1], g[2]);
        this.spherical.set(Math.exp(g[3]), g[5], g[4]);
        this.goalPosition.setFromSpherical(this.spherical).add(goalTarget);
      }
      // Steps of at most 1/120 s, so a slow frame flies the same path.
      const steps = Math.ceil(dt * 120), h = dt / steps;
      for (let n = 0; n < steps; n++) for (const group of GROUPS) this.arrive(group, h);
      this.updateThrottle(dt);
    }
    const s = this.state, distance = Math.exp(s[3]);
    this.target.set(s[0], s[1], s[2]);
    this.spherical.set(distance, s[5], s[4]);
    camera.position.setFromSpherical(this.spherical).add(this.target);
    // Hover: the whole view rises and falls together, so the bob shows as drift, not as a nod.
    const bob = BOB * distance * (Math.sin(TAU * now / BOB_PERIOD) + 0.4 * Math.sin(TAU * now / (BOB_PERIOD * 0.37) + 1.3));
    camera.position.y += bob;
    camera.lookAt(this.target.x, this.target.y + bob, this.target.z);

    // Acceleration in views/s², on the ground: sideways (screen right) and into the screen.
    this.offset.setFromSpherical(this.spherical);
    this.forward.set(-this.offset.x, 0, -this.offset.z).normalize();
    this.right.set(-this.forward.z, 0, this.forward.x);
    if (dt > 0) {
      const vx = this.rate[0] / distance, vz = this.rate[2] / distance;
      // Orbiting sweeps the ship sideways too: a growing azimuth carries the camera to its right, by the ground radius.
      const orbit = this.rate[4] * Math.sin(s[5]);
      const velocityRight = vx * this.right.x + vz * this.right.z + orbit;
      const velocityForward = vx * this.forward.x + vz * this.forward.z - this.rate[3];
      const blend = 1 - Math.exp(-dt / ACCEL_SMOOTH);
      this.accelRight += ((velocityRight - this.lastVelocity.x) / dt - this.accelRight) * blend;
      this.accelForward += ((velocityForward - this.lastVelocity.z) / dt - this.accelForward) * blend;
      this.lastVelocity.set(velocityRight, 0, velocityForward);
    }
    // Bank right (right side down) into sideways acceleration; nose down when speeding forward.
    const soft = (v: number) => TILT_MAX * Math.tanh(v / TILT_MAX);
    const roll = soft(this.accelRight * BANK) + WOBBLE * Math.sin(TAU * now / WOBBLE_PERIOD);
    this.roll.setFromAxisAngle(Z, -roll);
    this.tilt.setFromAxisAngle(X, -soft(this.accelForward * NOSE));
    camera.quaternion.multiply(this.tilt).multiply(this.roll);
    camera.updateMatrixWorld();
    this.drawnPosition.copy(camera.position);
    this.holding = true;
  }
}
