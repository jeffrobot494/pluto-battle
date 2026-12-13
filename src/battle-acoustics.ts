import { Frustum, Matrix4, Vector3, type PerspectiveCamera } from 'three';

export const VOICE_LIMIT = 24;
export const DISTINCTIVE_HEADROOM = 4;

export type SoundPoint = { x: number; y: number; z: number };

export function distanceGain(distance: number, range: number) {
  const relative = distance / range;
  const fade = Math.max(0, Math.min(1, (3 - relative) / 1.5));
  return fade * fade * (3 - 2 * fade) / (1 + relative * relative);
}

export function vocalLimit(visible: number) {
  return visible >= 100 ? 4 : visible >= 15 ? 3 : 2;
}

export class BattleListener {
  private readonly position = new Vector3();
  private readonly right = new Vector3();
  private readonly point = new Vector3();
  private readonly projection = new Matrix4();
  private readonly frustum = new Frustum();
  private distanceScale = 1;

  update(camera: PerspectiveCamera, referenceFov: number) {
    camera.updateWorldMatrix(true, false);
    this.position.setFromMatrixPosition(camera.matrixWorld);
    this.right.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    this.distanceScale = Math.tan(camera.getEffectiveFOV() * Math.PI / 360) / Math.tan(referenceFov * Math.PI / 360);
    this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  }

  visible(x: number, y: number, z: number) {
    return this.frustum.containsPoint(this.point.set(x, y, z));
  }

  gain(x: number, y: number, z: number, range: number) {
    return distanceGain(Math.hypot(x - this.position.x, y - this.position.y, z - this.position.z) * this.distanceScale, range);
  }

  pan(x: number, y: number, z: number) {
    const delta = this.point.set(x, y, z).sub(this.position);
    return 0.48 * delta.dot(this.right) / Math.max(1, delta.length());
  }
}

type Pocket = SoundPoint & { energy: number; at: number };
const POCKET_SIZE = 13;
const DECAY_SECONDS = 1.6;

/** Recent combat in world-space cells. One burst can contribute to a bed but cannot start it on its own. */
export class CombatPockets {
  private readonly pockets = new Map<string, Pocket>();
  private readonly frame = new Map<string, Pocket>();

  add(x: number, y: number, z: number, energy: number) {
    const key = `${Math.round(x / POCKET_SIZE)},${Math.round(z / POCKET_SIZE)}`;
    const cell = this.frame.get(key);
    if (cell) {
      cell.x += x * energy; cell.y += y * energy; cell.z += z * energy; cell.energy += energy;
    } else {
      this.frame.set(key, { x: x * energy, y: y * energy, z: z * energy, energy, at: 0 });
    }
  }

  update(now: number, listener: BattleListener) {
    for (const [key, cell] of this.pockets) {
      cell.energy *= Math.exp(-(now - cell.at) / DECAY_SECONDS); cell.at = now;
      if (cell.energy < 0.1) this.pockets.delete(key);
    }
    for (const [key, frame] of this.frame) {
      const x = frame.x / frame.energy, y = frame.y / frame.energy, z = frame.z / frame.energy;
      const energy = Math.min(2, frame.energy), cell = this.pockets.get(key);
      if (!cell) this.pockets.set(key, { x, y, z, energy, at: now });
      else {
        const mix = energy / (cell.energy + energy);
        cell.x += (x - cell.x) * mix; cell.y += (y - cell.y) * mix; cell.z += (z - cell.z) * mix;
        cell.energy = Math.min(40, cell.energy + energy);
      }
    }
    this.frame.clear();
    const candidates = Array.from(this.pockets, ([key, point]) => {
      const level = Math.min(1, Math.max(0, (point.energy - 4) / 27)) * 0.34;
      return { key, point, level, score: level * listener.gain(point.x, point.y, point.z, 35) };
    }).filter(cell => cell.score >= 0.008).sort((a, b) => b.score - a.score);
    const first = candidates[0];
    if (!first) return [];
    const second = candidates.find(({ point }) => Math.hypot(point.x - first.point.x, point.z - first.point.z) > POCKET_SIZE);
    return second ? [first, second] : [first];
  }

  clear() { this.frame.clear(); this.pockets.clear(); }
}
