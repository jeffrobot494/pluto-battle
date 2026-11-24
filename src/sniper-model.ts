import * as THREE from 'three';
import {
  sniperBodyGeometry, sniperBodyMaterial, sniperLaserGeometry, sniperLaserMaterial, sniperLaserPose,
  sniperLensGeometry, sniperLensMaterial,
} from './soldier-model.ts';

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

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
