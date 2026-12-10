import { isWalker } from './vehicle-types.ts';
import * as THREE from 'three';
import type { BattleSimulation } from './simulation.ts';
import { WALKER, WALKER_TYPE, angleDelta } from './vehicle-types.ts';
import { walkerHullGeometry, walkerFootGeometry, walkerLegGeometry, walkerLowerLegGeometry, walkerCannonGeometry, walkerCanopyGeometry, walkerMarkerGeometry } from './walker-geometry.ts';
import { walkerKnee } from './walker-leg-pose.ts';

/** Concept-grounded armor, twin crew canopy, shoulder vents and reverse-jointed legs.
 * Seven shared part/material batches, independent of fleet size. */
export class WalkerInstances {
  readonly hulls: THREE.InstancedMesh;
  readonly feet: THREE.InstancedMesh;
  readonly legs: THREE.InstancedMesh;
  readonly lowerLegs: THREE.InstancedMesh;
  readonly guns: THREE.InstancedMesh;
  readonly windows: THREE.InstancedMesh;
  readonly markers: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly delta = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly color = new THREE.Color();
  private readonly knee = { x: 0, y: 0, z: 0 };
  private readonly meshes: THREE.InstancedMesh[];
  constructor(scene: THREE.Object3D, capacity: number) {
    const make = (geometry: THREE.BufferGeometry, n = capacity, material: THREE.Material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })) => {
      const mesh = new THREE.InstancedMesh(geometry, material, n);
      mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(mesh); return mesh;
    };
    this.hulls = make(walkerHullGeometry());
    this.feet = make(walkerFootGeometry(), capacity * 2);
    this.legs = make(walkerLegGeometry(), capacity * 2);
    this.lowerLegs = make(walkerLowerLegGeometry(), capacity * 2);
    this.guns = make(walkerCannonGeometry());
    this.windows = make(walkerCanopyGeometry(), capacity, new THREE.MeshPhongMaterial({ color: '#d4b852', specular: '#e6ce83', shininess: 35, transparent: true, opacity: .66, depthWrite: false, side: THREE.DoubleSide }));
    this.windows.castShadow = false;
    this.markers = make(walkerMarkerGeometry(), capacity, new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    this.meshes = [this.hulls, this.feet, this.legs, this.lowerLegs, this.guns, this.windows, this.markers];
  }
  private link(mesh: THREE.InstancedMesh, instance: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
    const d = this.dummy;
    this.delta.set(bx - ax, by - ay, bz - az);
    d.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2); d.scale.set(1, this.delta.length(), 1);
    d.quaternion.setFromUnitVectors(this.up, this.delta.normalize()); d.updateMatrix(); mesh.setMatrixAt(instance, d.matrix);
  }
  /** Parked walkers standing square on flat ground, feet under the hips and cannon level (the squad hangar). */
  standing(walkers: readonly { x: number; z: number; yaw: number; team: number }[]) {
    const d = this.dummy;
    let n = 0;
    for (const { x, z, yaw, team } of walkers) {
      if (n >= this.hulls.instanceMatrix.count) break;
      const sn = Math.sin(yaw), cs = Math.cos(yaw);
      d.scale.setScalar(1); d.position.set(x, 0, z); d.rotation.set(0, yaw, 0); d.updateMatrix();
      this.hulls.setMatrixAt(n, d.matrix); this.windows.setMatrixAt(n, d.matrix); this.markers.setMatrixAt(n, d.matrix);
      this.color.set(team === 0 ? '#75ff32' : '#ff352b'); this.markers.setColorAt(n, this.color);
      for (let leg = 0; leg < 2; leg++) {
        const side = leg ? 1 : -1, fx = x + side * WALKER.footOffset * cs, fz = z - side * WALKER.footOffset * sn;
        d.scale.setScalar(1); d.position.set(fx, 0, fz); d.rotation.set(0, yaw, 0); d.updateMatrix(); this.feet.setMatrixAt(n * 2 + leg, d.matrix);
        const hx = x + side * WALKER.footOffset * cs + WALKER.hipBack * sn, hy = WALKER.hipHeight, hz = z - side * WALKER.footOffset * sn + WALKER.hipBack * cs;
        const knee = walkerKnee(this.knee, hx, hy, hz, fx, WALKER.ankleHeight, fz, sn, cs);
        this.link(this.legs, n * 2 + leg, knee.x, knee.y, knee.z, hx, hy, hz);
        this.link(this.lowerLegs, n * 2 + leg, fx, WALKER.ankleHeight, fz, knee.x, knee.y, knee.z);
      }
      const gun = WALKER.turret;
      d.scale.setScalar(1); d.position.set(x + gun.z * sn, gun.y, z + gun.z * cs); d.rotation.set(0, yaw, 0, 'YXZ'); d.updateMatrix(); this.guns.setMatrixAt(n, d.matrix); d.rotation.order = 'XYZ';
      n++;
    }
    this.finish(n);
  }
  private finish(n: number) {
    for (const mesh of this.meshes) {
      mesh.count = mesh === this.legs || mesh === this.lowerLegs || mesh === this.feet ? n * 2 : n; mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
  update(sim: BattleSimulation, alpha: number) {
    const f = sim.vehicles, w = f.walker, d = this.dummy, lerp = THREE.MathUtils.lerp;
    let n = 0;
    for (let index = 0; index < f.count; index++) {
      const v = f.active[index]; if (!isWalker(f.type[v])) continue;
      const x = lerp(f.previousX[v], f.x[v], alpha), y = lerp(f.previousY[v], f.y[v], alpha), z = lerp(f.previousZ[v], f.z[v], alpha);
      const yaw = f.previousYaw[v] + angleDelta(f.yaw[v], f.previousYaw[v]) * alpha, sn = Math.sin(yaw), cs = Math.cos(yaw);
      d.scale.setScalar(1); d.position.set(x, y, z); d.rotation.set(0, yaw, 0); d.updateMatrix();
      this.hulls.setMatrixAt(n, d.matrix); this.windows.setMatrixAt(n, d.matrix); this.markers.setMatrixAt(n, d.matrix);
      this.color.set(f.team[v] === 0 ? '#75ff32' : '#ff352b'); this.markers.setColorAt(n, this.color);
      for (let leg = 0; leg < 2; leg++) {
        const k = v * 2 + leg, side = leg ? 1 : -1;
        const fx = lerp(w.previousFootX[k], w.footX[k], alpha), fy = lerp(w.previousFootY[k], w.footY[k], alpha), fz = lerp(w.previousFootZ[k], w.footZ[k], alpha);
        d.scale.setScalar(1); d.position.set(fx, fy, fz); d.rotation.set(0, yaw, 0); d.updateMatrix(); this.feet.setMatrixAt(n * 2 + leg, d.matrix);
        const hx = x + side * WALKER.footOffset * cs + WALKER.hipBack * sn, hy = y + WALKER.hipHeight, hz = z - side * WALKER.footOffset * sn + WALKER.hipBack * cs;
        const knee = walkerKnee(this.knee, hx, hy, hz, fx, fy + WALKER.ankleHeight, fz, sn, cs);
        this.link(this.legs, n * 2 + leg, knee.x, knee.y, knee.z, hx, hy, hz);
        this.link(this.lowerLegs, n * 2 + leg, fx, fy + WALKER.ankleHeight, fz, knee.x, knee.y, knee.z);
      }
      const gun = WALKER.turret, aim = f.previousTurretYaw[v] + angleDelta(f.turretYaw[v], f.previousTurretYaw[v]) * alpha;
      d.scale.setScalar(1); d.position.set(x + gun.z * sn, y + gun.y, z + gun.z * cs); d.rotation.set(-f.turretPitch[v], aim, 0, 'YXZ'); d.updateMatrix(); this.guns.setMatrixAt(n, d.matrix); d.rotation.order = 'XYZ';
      n++;
    }
    this.finish(n);
  }
  dispose() { for (const mesh of this.meshes) { mesh.removeFromParent(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); mesh.dispose(); } }
}
