import * as THREE from 'three';
import scout from './assets/scout-jeep.json';

/** Flat-shaded, linear vertex colors exported by scripts/build-scout-jeep.py.
 * Separate meshes preserve the existing two instanced draw calls and live crew.
 * +Z is forward; Y=0 is ground contact. Turret vertices are local to TRUCK.turret.
 */
function geometry(data: { position: number[]; normal: number[]; color: number[] }) {
  const mesh = new THREE.BufferGeometry();
  for (const attribute of ['position', 'normal', 'color'] as const) {
    mesh.setAttribute(attribute, new THREE.Float32BufferAttribute(data[attribute], 3));
  }
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  return mesh;
}

/** One mesh for the wheeled chassis and one for the rotating turret, including their trim. */
export function truckGeometry() { return geometry(scout.chassis); }

export function turretGeometry() { return geometry(scout.turret); }
