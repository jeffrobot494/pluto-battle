import * as THREE from 'three';

/**
 * Heavy, hovering-dropship feel for the battlefield camera (dev prototype, deployment screen with ?ramp only).
 *
 * The camera's controls (OrbitControls, CameraTwist, zoom buttons) keep moving the camera as before, but what they set
 * is now only the goal: where the ship wants to be. The view actually drawn is the ship, which chases that goal like a
 * heavy body on springs (it spins up, coasts and settles with a little overshoot), banks into sideways acceleration,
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

/** How fast the ship chases the goal (Hz) and how springy it is (fraction of critical damping; under 1 overshoots). */
const CHASE_FREQUENCY = 0.85, CHASE_DAMPING = 0.72;
/**
 * Bank and nose: radians of roll per view/s² of sideways acceleration and of pitch per view/s² forward (views being the
 * camera's distance to its target), each softly capped at TILT_MAX. ACCEL_SMOOTH (seconds) takes the edge off.
 */
const BANK = 0.1, NOSE = 0.07, TILT_MAX = THREE.MathUtils.degToRad(6), ACCEL_SMOOTH = 0.08;
/** Hover: vertical bob (fraction of the view distance) and roll wobble (radians), with their slow periods (seconds). */
const BOB = 0.004, BOB_PERIOD = 4.3, WOBBLE = THREE.MathUtils.degToRad(0.35), WOBBLE_PERIOD = 6.1;

const TAU = Math.PI * 2;
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);

/** One damped spring per channel: target x, y, z, log distance, azimuth, polar. */
const CHANNELS = 6;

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
  private lastTime = 0;
  private holding = false;
  private snapNext = true;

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
   * camera. `goalTarget` is the controls' orbit target; it is not changed.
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
      this.snapNext = false;
    } else {
      // Semi-implicit steps of at most 1/120 s keep the springs stable through a slow frame.
      const w = TAU * CHASE_FREQUENCY, k = w * w, c = 2 * CHASE_DAMPING * w, steps = Math.ceil(dt * 120), h = dt / steps;
      for (let n = 0; n < steps; n++) for (let i = 0; i < CHANNELS; i++) {
        this.rate[i] += (k * (g[i] - this.state[i]) - c * this.rate[i]) * h;
        this.state[i] += this.rate[i] * h;
      }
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
