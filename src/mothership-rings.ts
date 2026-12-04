// Spins the orbiting ring of mothership v5 (art/mothership-v5-model/mothership-v5.glb).
//
// The GLB has one ring group, ship/rings/r1: a flat ring just under the head, with vertices baked in
// rest-pose space and an identity node transform. It spins about the ship's vertical axis. The code
// handles any number of rings, each with its own axis and an optional precession of that axis.
// The arms of v5 are the same as v4's, so animate them with MothershipArms from ./mothership-arms.
//
// Usage:
//   const rings = new MothershipRings(gltf.scene);   // once, after loading
//   rings.update(elapsedSeconds);                    // every frame; rings.intensity = 0 holds the rest pose
import * as THREE from 'three';

type Vec = [number, number, number];

interface RingRest {
  name: string;
  /** Ring centre in the GLB's Y-up space. */
  center: Vec;
  /** Ring axis (normal to the ring plane) in the GLB's Y-up space. */
  axis: Vec;
  /** Spin speed in radians per second; the sign sets the direction. */
  spin: number;
  /** Precession speed of the axis around the ship's vertical, radians per second. */
  precess: number;
}

// From art/mothership-v5-model/mothership-v5.forma (Forma Z-up -> glTF Y-up: x, z, -y).
const RINGS: RingRest[] = [
  { name: 'r1', center: [0, -8, 0], axis: [0, 1, 0], spin: 0.12, precess: 0 },
];

const UP = new THREE.Vector3(0, 1, 0);
const qSpin = new THREE.Quaternion();
const qPrecess = new THREE.Quaternion();
const tmp = new THREE.Vector3();

interface Ring extends Omit<RingRest, 'center' | 'axis'> {
  node: THREE.Object3D;
  center: THREE.Vector3;
  axis: THREE.Vector3;
}

export class MothershipRings {
  /** 0 = rest pose, 1 = full motion. Ease toward 0 to settle the rings back to rest. */
  intensity = 1;
  /** Multiplies every ring's spin and precession speed. */
  speed = 1;
  readonly rings: Ring[] = [];

  constructor(root: THREE.Object3D) {
    const ringsNode = root.getObjectByName('rings');
    if (!ringsNode) throw new Error('MothershipRings: no "rings" node; is this mothership-v5.glb?');
    for (const rest of RINGS) {
      // GLTFLoader may suffix repeated names (the ring group and its hull mesh share one), so match the prefix.
      const node = ringsNode.children.find((c) => c.name === rest.name || c.name.startsWith(rest.name + '_'));
      if (!node) throw new Error(`MothershipRings: ring ${rest.name} not found`);
      this.rings.push({
        ...rest,
        node,
        center: new THREE.Vector3(...rest.center),
        axis: new THREE.Vector3(...rest.axis).normalize(),
      });
    }
  }

  /** Pose the rings for time t (seconds). Call every frame. */
  update(t: number): void {
    const k = this.intensity, s = this.speed;
    for (const ring of this.rings) {
      qSpin.setFromAxisAngle(ring.axis, ring.spin * s * t * k);
      qPrecess.setFromAxisAngle(UP, ring.precess * s * t * k);
      const q = ring.node.quaternion.copy(qPrecess).multiply(qSpin);
      ring.node.position.copy(ring.center).sub(tmp.copy(ring.center).applyQuaternion(q));
    }
  }

  /** Put every ring back in its modelled rest pose. */
  reset(): void {
    for (const ring of this.rings) { ring.node.quaternion.identity(); ring.node.position.set(0, 0, 0); }
  }
}
