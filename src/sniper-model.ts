import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const BLACK = '#030405';
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

/** Sniper parts share the standard gun's local space, so a gun matrix places all of them. */
export function sniperBodyGeometry() {
  const scope = new THREE.CylinderGeometry(.085, .085, .28, 10).rotateX(Math.PI / 2).translate(0, .16, -.04);
  const barrel = new THREE.CylinderGeometry(.03, .03, .22, 8).rotateX(Math.PI / 2).translate(0, 0, .23);
  const parts = [
    new THREE.BoxGeometry(.11, .13, .46).translate(0, 0, -.11),
    barrel, scope,
    new THREE.BoxGeometry(.05, .09, .15).translate(0, .09, -.04),
    new THREE.BoxGeometry(.07, .055, .16).translate(.075, -.015, .25),
  ];
  const body = mergeGeometries(parts)!;
  parts.forEach(part => part.dispose());
  return body;
}

export function sniperLensGeometry() {
  // Slightly domed glass stays visible from oblique camera angles.
  const glass = [-.185, .105].map(z => new THREE.SphereGeometry(.074, 10, 6).scale(1, 1, .18).translate(0, .16, z));
  const lenses = mergeGeometries(glass)!;
  glass.forEach(part => part.dispose());
  return lenses;
}

export const sniperLaserGeometry = () => new THREE.BoxGeometry(.014, .014, 1).translate(0, 0, .5);
export const sniperBodyMaterial = () => new THREE.MeshStandardMaterial({ color: BLACK, roughness: .72, metalness: .2 });
export const sniperLensMaterial = () => new THREE.MeshBasicMaterial({ color: '#55ff16', toneMapped: false });
export const sniperLaserMaterial = () => new THREE.MeshBasicMaterial({ color: '#ff1828', toneMapped: false, transparent: true, opacity: .85, depthWrite: false });

/** Poses `out` as the laser beam for a gun whose matrix is up to date. */
export function sniperLaserPose(gun: THREE.Object3D, out: THREE.Object3D) {
  // Start beside the muzzle, then extend exactly one world unit along the aim.
  // Gun Z is stretched by 1.7 for snipers; only the death fade scales beam length.
  out.position.set(.075, -.015, .34).applyMatrix4(gun.matrix);
  out.quaternion.copy(gun.quaternion);
  out.scale.set(gun.scale.x, gun.scale.y, gun.scale.z / 1.7);
  out.updateMatrix();
  return out;
}

/** Shared instanced sniper parts, in the same local space as the standard gun. */
export class SniperModel {
  readonly body: THREE.InstancedMesh;
  readonly lenses: THREE.InstancedMesh;
  readonly laser?: THREE.InstancedMesh;
  private readonly beamPose = new THREE.Object3D();

  constructor(scene: THREE.Scene, capacity: number, withLaser = true) {
    this.body = this.instances(scene, 'Sniper rifles', sniperBodyGeometry(), sniperBodyMaterial(), capacity);
    this.lenses = this.instances(scene, 'Sniper green lenses', sniperLensGeometry(), sniperLensMaterial(), capacity);
    if (withLaser) this.laser = this.instances(scene, 'Sniper laser sights', sniperLaserGeometry(), sniperLaserMaterial(), capacity);
  }

  private instances(scene: THREE.Scene, name: string, geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = name;
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage).onUpload(() => mesh.instanceMatrix.clearUpdateRanges());
    scene.add(mesh);
    return mesh;
  }

  set(index: number, gun: THREE.Object3D, visible = true, laserOn = true) {
    for (const mesh of [this.body, this.lenses]) this.write(mesh, index, visible ? gun.matrix : HIDDEN);
    if (!this.laser) return;
    const beam = sniperLaserPose(gun, this.beamPose);
    this.write(this.laser, index, visible && laserOn ? beam.matrix : HIDDEN);
  }

  private write(mesh: THREE.InstancedMesh, index: number, matrix: THREE.Matrix4) {
    mesh.setMatrixAt(index, matrix);
    mesh.instanceMatrix.addUpdateRange(index * 16, 16);
    mesh.instanceMatrix.needsUpdate = true;
  }

  show(count: number, visible = true) {
    for (const mesh of [this.body, this.lenses, this.laser]) if (mesh) {
      mesh.count = count;
      mesh.visible = visible && count > 0;
    }
  }

  dispose() {
    for (const mesh of [this.body, this.lenses, this.laser]) if (mesh) {
      mesh.removeFromParent();
      mesh.dispose();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }
}
