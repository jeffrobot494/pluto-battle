/**
 * First-person replay camera: rides one soldier's head and looks where they face and aim. Look direction is smoothed so
 * target switches turn the view instead of snapping it. The soldier's own body is hidden by the renderer.
 */
import * as THREE from 'three';
import type { BattleSimulation } from './simulation.ts';

export const POV_FOV = 72;
/** Eye height as a fraction of body height (crouching lowers the body, and so the eye). */
const EYE = 0.92;
/** Per-second smoothing rates: higher follows faster. */
const TURN_RATE = 9, PITCH_RATE = 6, EYE_RATE = 10;

const angleDelta = (to: number, from: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export class PovCamera {
  /** Simulation id of the soldier being watched. */
  readonly id: number;
  private yaw = 0; private pitch = 0; private eyeHeight = 0;
  private primed = false;
  private lastNow = 0;
  private readonly look = new THREE.Vector3();

  constructor(id: number) { this.id = id; }

  /** Places `camera` at the soldier's eye. Returns false (leaving the camera alone) when the soldier is gone or dead. */
  apply(camera: THREE.PerspectiveCamera, sim: BattleSimulation, alpha: number, groundY: (x: number, z: number) => number) {
    const i = sim.byId.get(this.id);
    if (i === undefined || sim.hp[i] <= 0) return false;
    const now = performance.now() / 1000, dt = this.primed ? Math.min(0.1, now - this.lastNow) : 0;
    this.lastNow = now;
    const x = THREE.MathUtils.lerp(sim.previousX[i], sim.x[i], alpha), z = THREE.MathUtils.lerp(sim.previousZ[i], sim.z[i], alpha);
    const feet = sim.grounded[i] && sim.vehicles.ride[i] < 0 ? groundY(x, z) : THREE.MathUtils.lerp(sim.previousY[i], sim.y[i], alpha);
    const yaw = sim.facing[i], pitch = sim.aimPitch[i], eye = sim.bodyHeight(i) * EYE;
    if (!this.primed) { this.yaw = yaw; this.pitch = pitch; this.eyeHeight = eye; this.primed = true; }
    const ease = (rate: number) => 1 - Math.exp(-rate * dt);
    this.yaw += angleDelta(yaw, this.yaw) * ease(TURN_RATE);
    this.pitch += (pitch - this.pitch) * ease(PITCH_RATE);
    this.eyeHeight += (eye - this.eyeHeight) * ease(EYE_RATE);
    camera.position.set(x, feet + this.eyeHeight, z);
    const cp = Math.cos(this.pitch);
    this.look.set(x + Math.sin(this.yaw) * cp, feet + this.eyeHeight + Math.sin(this.pitch), z + Math.cos(this.yaw) * cp);
    camera.lookAt(this.look);
    if (camera.fov !== POV_FOV) { camera.fov = POV_FOV; camera.updateProjectionMatrix(); }
    return true;
  }
}
