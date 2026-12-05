// Procedural idle animation for the octopus mothership's arms (art/mothership-v4-model/mothership-v4.glb).
//
// The GLB stores every arm as a chain of nested groups, ship/arms/aN/s1/s2/..., one group per segment,
// with vertices baked in rest-pose world space and identity node transforms. Each segment is turned about
// its hinge by giving its group a rotation q and a position P - q*P, which is "rotate q about pivot P".
// Pivots and axes below are in the GLB's own (Y-up) space, converted from mothership-v4-arm-pivots.json,
// so the animation works wherever the loaded scene is placed, scaled or re-centred.
//
// Usage:
//   const arms = new MothershipArms(gltf.scene);   // once, after loading
//   arms.update(elapsedSeconds);                   // every frame; arms.intensity = 0 holds the rest pose
import * as THREE from 'three';

type Vec = [number, number, number];

export interface ArmRest {
  name: string;
  /** Hinge axis (tangential). Rotating by a positive angle about it curls the segment inward; negative swings it out. */
  hinge: Vec;
  /** Horizontal outward direction of the arm, used for the small sideways sway. */
  radial: Vec;
  /** Rest-pose pivot of each segment's top joint, s1 first. */
  pivots: Vec[];
}

// Generated from art/mothership-v4-model/mothership-v4-arm-pivots.json (Forma Z-up -> glTF Y-up: x, z, -y).
const ARMS: ArmRest[] = [
  { name: 'a1', hinge: [0.259,0,0.966], radial: [-0.966,0,0.259], pivots: [[-9.176,-14,2.459], [-18.363,-17.09,4.92], [-26.039,-21.315,6.977], [-31.025,-28.688,8.313]] },
  { name: 'a2', hinge: [0.259,0,-0.966], radial: [0.966,0,0.259], pivots: [[9.176,-14,2.459], [18.461,-16.756,4.947], [25.99,-21.256,6.964], [30.337,-29.051,8.129]] },
  { name: 'a3', hinge: [0.788,0,0.616], radial: [-0.616,0,0.788], pivots: [[-5.541,-16,7.092], [-9.659,-22.022,12.363], [-14.025,-27.563,17.951], [-17.191,-33.691,22.003], [-18.523,-40.349,23.708]] },
  { name: 'a4', hinge: [0.743,0,-0.669], radial: [0.669,0,0.743], pivots: [[6.022,-16,6.688], [10.052,-22.688,11.164], [14.665,-28.473,16.287], [19.05,-33.062,21.157]] },
  { name: 'a5', hinge: [0.985,0,0.174], radial: [-0.174,0,0.985], pivots: [[-1.216,-20,6.894], [-1.594,-28.733,9.038], [-1.838,-37.622,10.424], [-1.947,-46.6,11.043], [-1.947,-54.6,11.043]] },
  { name: 'a6', hinge: [0.927,0,-0.375], radial: [0.375,0,0.927], pivots: [[2.81,-19,6.954], [4.073,-27.345,10.08], [5.55,-35.434,13.738], [6.366,-44.166,15.757], [6.471,-52.162,16.016]] },
  { name: 'a7', hinge: [-0.788,0,0.616], radial: [-0.616,0,-0.788], pivots: [[-5.233,-16,-6.698], [-8.49,-23.281,-10.867], [-11.26,-31.075,-14.413], [-12.945,-38.593,-16.569]] },
  { name: 'a8', hinge: [-0.848,0,-0.53], radial: [0.53,0,-0.848], pivots: [[4.504,-16,-7.208], [7.57,-22.894,-12.114], [9.941,-29.527,-15.908], [11.529,-36.944,-18.45]] },
];

// Mothership v6 (art/mothership-v6-pieces): the same arms with their roots spread out under the wider head and
// lowered 4.5 m (art/mothership-v6-pieces/structure-fix/arm-root-shift.json). Hinge axes are unchanged.
// v6 arms after the lengthening pass (art/mothership-v6-model/extend-arms.mjs): two extra segments per arm.
export const MOTHERSHIP_V6_ARMS: ArmRest[] = [
  { name: 'a1', hinge: [0.259,0,0.966], radial: [-0.966,0,0.259], pivots: [[-15.976,-18.5,2.159], [-25.163,-21.59,4.621], [-33.647,-23.552,6.894], [-41.437,-27.546,8.981], [-45.95,-34.646,10.191], [-47.667,-42.475,10.651]] },
  { name: 'a2', hinge: [0.259,0,-0.966], radial: [0.966,0,0.259], pivots: [[15.976,-18.5,2.159], [25.261,-21.256,4.647], [33.732,-23.279,6.917], [41.339,-27.635,8.955], [45.313,-35.073,10.02], [46.417,-43.019,10.316]] },
  { name: 'a3', hinge: [0.788,0,0.616], radial: [-0.616,0,0.788], pivots: [[-12.541,-20.5,10.192], [-16.659,-26.522,15.462], [-21.508,-30.877,21.669], [-25.702,-35.07,27.038], [-28.473,-40.432,30.583], [-29.533,-46.888,31.941], [-29.643,-53.263,32.082]] },
  { name: 'a4', hinge: [0.743,0,-0.669], radial: [0.669,0,0.743], pivots: [[13.022,-20.5,9.788], [17.052,-27.188,14.263], [22.171,-31.929,19.948], [26.713,-36.162,24.993], [30.407,-41.32,29.096], [33.864,-46.242,32.935]] },
  { name: 'a5', hinge: [0.985,0,0.174], radial: [-0.174,0,0.985], pivots: [[-4.016,-24.5,10.794], [-4.394,-33.233,12.938], [-4.956,-41.632,16.123], [-5.431,-50.204,18.822], [-5.528,-58.185,19.371], [-5.32,-65.726,18.187], [-5.048,-72.845,16.646]] },
  { name: 'a6', hinge: [0.927,0,-0.375], radial: [0.375,0,0.927], pivots: [[5.01,-23.5,10.554], [6.273,-31.845,13.68], [8.21,-39.212,18.473], [10.016,-46.811,22.944], [10.741,-54.574,24.738], [10.522,-62.188,24.196], [9.905,-69.29,22.668]] },
  { name: 'a7', hinge: [-0.788,0,0.616], radial: [-0.616,0,-0.788], pivots: [[-9.533,-20.5,-9.398], [-12.79,-27.781,-13.567], [-16.626,-34.276,-18.477], [-19.455,-40.825,-22.097], [-20.654,-48.124,-23.633], [-20.945,-55.245,-24.004]] },
  { name: 'a8', hinge: [-0.848,0,-0.53], radial: [0.53,0,-0.848], pivots: [[8.504,-20.5,-9.808], [11.57,-27.394,-14.714], [14.711,-32.767,-19.741], [17.359,-39.014,-23.979], [18.552,-46.226,-25.889], [18.829,-53.343,-26.331]] },
];

/** Per-arm feel. Cannon arms (a1, a2) move less so the turrets stay steady; the long front arms move most. */
const ARM_FEEL: Record<string, { amp: number; speed: number; phase: number }> = {
  a1: { amp: 0.55, speed: 0.9, phase: 0.0 },
  a2: { amp: 0.55, speed: 0.95, phase: 2.1 },
  a3: { amp: 0.9, speed: 1.05, phase: 4.0 },
  a4: { amp: 0.8, speed: 1.0, phase: 1.2 },
  a5: { amp: 1.1, speed: 0.85, phase: 5.3 },
  a6: { amp: 1.15, speed: 1.1, phase: 3.1 },
  a7: { amp: 1.0, speed: 0.92, phase: 0.7 },
  a8: { amp: 1.0, speed: 1.08, phase: 4.6 },
};

export interface MothershipArmsOptions {
  /** Peak swing of a tip segment, in degrees. Default 7. */
  amplitudeDeg?: number;
  /** Seconds for one sway cycle. Default 4.5. */
  periodSeconds?: number;
  /** Phase delay between neighbouring segments, in radians; makes the motion travel down the arm. Default 0.6. */
  lag?: number;
  /** Rest-pose hinge data. Default: the v4/v5 arms; pass MOTHERSHIP_V6_ARMS for mothership v6. */
  rest?: ArmRest[];
}

interface Segment {
  node: THREE.Object3D;
  pivot: THREE.Vector3;
  /** 0 at the root segment, rising to 1 at the tip. */
  reach: number;
  index: number;
}

interface Arm {
  name: string;
  hinge: THREE.Vector3;
  radial: THREE.Vector3;
  segments: Segment[];
}

const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const tmp = new THREE.Vector3();
const DEG = Math.PI / 180;

export class MothershipArms {
  /** 0 = rest pose, 1 = full motion. Ease it to 0 to freeze the arms (for example in a top-down view). */
  intensity = 1;
  /** Extra curl in degrees applied along every arm, growing toward the tip. Positive pulls the arms in. */
  curlDeg = 0;
  readonly arms: Arm[] = [];
  private amplitude: number;
  private omega: number;
  private lag: number;

  constructor(root: THREE.Object3D, options: MothershipArmsOptions = {}) {
    this.amplitude = (options.amplitudeDeg ?? 7) * DEG;
    this.omega = (2 * Math.PI) / (options.periodSeconds ?? 4.5);
    this.lag = options.lag ?? 0.6;
    const armsNode = root.getObjectByName('arms');
    if (!armsNode) throw new Error('MothershipArms: no "arms" node; is this mothership-v4.glb?');
    for (const rest of options.rest ?? ARMS) {
      const armNode = armsNode.children.find((c) => c.name === rest.name);
      if (!armNode) throw new Error(`MothershipArms: arm ${rest.name} not found`);
      const segments: Segment[] = [];
      let node: THREE.Object3D | undefined = armNode;
      for (let i = 0; i < rest.pivots.length; i++) {
        // GLTFLoader renames repeated names (s1, s1_1, ...), so take the one child group that is not a mesh.
        node = node.children.find((c) => !(c as THREE.Mesh).isMesh && /^s\d+/.test(c.name));
        if (!node) throw new Error(`MothershipArms: ${rest.name} segment ${i + 1} not found`);
        segments.push({ node, pivot: new THREE.Vector3(...rest.pivots[i]), reach: i / (rest.pivots.length - 1), index: i });
      }
      this.arms.push({
        name: rest.name,
        hinge: new THREE.Vector3(...rest.hinge).normalize(),
        radial: new THREE.Vector3(...rest.radial).normalize(),
        segments,
      });
    }
  }

  /** Pose the arms for time t (seconds). Call every frame. */
  update(t: number): void {
    const k = this.intensity;
    for (const arm of this.arms) {
      const feel = ARM_FEEL[arm.name] ?? { amp: 1, speed: 1, phase: 0 };
      const w = this.omega * feel.speed;
      for (const seg of arm.segments) {
        const s = seg.index * this.lag;
        const grow = 0.3 + 0.7 * seg.reach;
        // Main swing in the arm's plane: a slow wave plus a faster, smaller one, travelling down the arm.
        const swing = Math.sin(w * t + feel.phase - s) + 0.35 * Math.sin(1.7 * w * t + 2 * feel.phase - 1.5 * s);
        const curl = this.curlDeg * DEG * (0.4 + 0.6 * seg.reach);
        const hingeAngle = (this.amplitude * feel.amp * grow * swing) * k + curl;
        // Smaller sideways sway, out of phase with the swing so the tips trace loose loops.
        const sway = 0.45 * this.amplitude * feel.amp * grow * Math.sin(0.8 * w * t + 1.3 * feel.phase - 0.8 * s) * k;
        q1.setFromAxisAngle(arm.hinge, hingeAngle);
        q2.setFromAxisAngle(arm.radial, sway);
        q1.multiply(q2);
        seg.node.quaternion.copy(q1);
        seg.node.position.copy(seg.pivot).sub(tmp.copy(seg.pivot).applyQuaternion(q1));
      }
    }
  }

  /** Put every arm back in its modelled rest pose. */
  reset(): void {
    for (const arm of this.arms) for (const seg of arm.segments) { seg.node.quaternion.identity(); seg.node.position.set(0, 0, 0); }
  }
}
