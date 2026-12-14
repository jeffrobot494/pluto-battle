import * as THREE from 'three';
import scout from './assets/scout-jeep.json';
import armor from './assets/scout-jeep-armor.json';
import gunShield from './assets/scout-jeep-turret-shield.json';

/** Flat-shaded, linear vertex colors exported by scripts/build-scout-jeep.py.
 * Separate meshes preserve the existing two instanced draw calls and live crew.
 * +Z is forward; Y=0 is ground contact. Turret vertices are local to TRUCK.turret.
 */
export function vehicleGeometry(data: { position: number[]; normal: number[]; color: number[] }) {
  const mesh = new THREE.BufferGeometry();
  for (const attribute of ['position', 'normal', 'color'] as const) {
    mesh.setAttribute(attribute, new THREE.Float32BufferAttribute(data[attribute], 3));
  }
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  return mesh;
}

/** Chassis plus the Forma-built doors and gunner shields (art/robotic-scout-jeep/armor). */
const chassis = {
  position: [...scout.chassis.position, ...armor.position],
  normal: [...scout.chassis.normal, ...armor.normal],
  color: [...scout.chassis.color, ...armor.color],
};

/** One mesh for the wheeled chassis and one for the rotating turret, including their trim. */
export function truckGeometry() { return vehicleGeometry(chassis); }

/** Turret plus the Forma-built gun shields beside the barrel (art/robotic-scout-jeep/armor/turret-shield.forma). */
const turret = {
  position: [...scout.turret.position, ...gunShield.position],
  normal: [...scout.turret.normal, ...gunShield.normal],
  color: [...scout.turret.color, ...gunShield.color],
};

export function turretGeometry() { return vehicleGeometry(turret); }
