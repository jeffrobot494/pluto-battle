import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * The dropship's cannon arms around the mouth cockpit (dev prototype, ?ramp). They float gently on their joints while
 * their nozzles stay trained on the landing X, and each hatch jump leaves from one of their muzzles.
 *
 * The arms live in the cockpit's own space (HatchScene's foreground scene: the mouth-cockpit GLB's metres, y up, front
 * +z, pilot's right toward -x). The ship is the battlefield camera, so a point in the world is brought into cockpit
 * space through the ship's pose each frame (HatchScene.fit), and a muzzle is taken back out the same way.
 *
 * Model: art/plutonian-dropship-pieces/arm/arm.glb (arm.forma + build.mjs there). Its chain droparm > s0 > … > s5 > muzzle
 * has a node per segment at its joint center, identity in the rest pose, so turning a node bends the arm there; the
 * `muzzle` node is the bore's opening-plane center, with local +z the firing direction. The rest pose curls out to -x
 * and fires back in toward +x, so it is the pilot's right-hand arm; the left one is a mirrored copy.
 */
const modelURL = new URL('../art/plutonian-dropship-pieces/arm/arm.glb', import.meta.url).href;

/**
 * Where each arm's root mounting face sits on the cockpit (cockpit metres), and how its rest pose is turned there
 * (radians, XYZ). Provisional, like the cockpit's own hull mounting: on the outside of each cheek (the model is 4.5 m
 * wide) a little below the brow, so the arm bodies stay out past the window frame and only the nozzles reach into the
 * outer edges of the view; the center pane stays clear. Found by a search over mounts with the aiming below run on the
 * view's center at the 9:19.5 portrait pilot camera, keeping every visible part of the arm beyond the glass (so it
 * never passes through the cockpit) and the muzzle at about 0.7 of the half-width from the center. `mirror` builds the
 * left-hand copy (x and the y and z turns negated).
 */
export interface ArmMount { readonly position: readonly [number, number, number]; readonly rotation: readonly [number, number, number]; readonly mirror: boolean }
export const ARM_MOUNTS: ArmMount[] = [
  { position: [-2.2, 0.6, 2.5], rotation: [0, -0.6, 0.6], mirror: false },
  { position: [2.2, 0.6, 2.5], rotation: [0, 0.6, -0.6], mirror: true },
];

/**
 * Aiming: each pass turns every joint, tip first, a WEIGHT share of the way toward pointing the bore at the aim point,
 * each joint held within LIMIT radians of its floating pose. PASSES rounds settle the chain; the tip then takes up what
 * is left, within its own limit.
 */
const WEIGHT = [0.08, 0.12, 0.16, 0.2, 0.28, 0.45];
const LIMIT = [0.3, 0.45, 0.5, 0.5, 0.55, 0.9];
const PASSES = 3;
/** Floating: each joint sways this far (radians) on two slow axes, with these angular speeds (rad/s); the root least. */
const SWAY = [0.025, 0.04, 0.05, 0.055, 0.05, 0.04];
const SWAY_SPEED = 0.55;
/** Muzzle flash on a shot: length of the glow (seconds) and its size at the start (metres). */
const FLASH_SECONDS = 0.22, FLASH_SIZE = 0.55;
/** Recoil on a shot: the nozzle segment kicks back this far (radians) and settles over RECOIL_SECONDS. */
const RECOIL = 0.08, RECOIL_SECONDS = 0.3;

/**
 * Game colours by material name (art/MODELING.md section 3), under the cockpit's preview lights; the GLB's Sculta colours
 * are placeholders. Hull is the concept's bright plum, lime glows.
 */
const COLORS: Record<string, { color: number; emissive?: number; roughness: number; metalness: number }> = {
  hull: { color: 0x8a2f8e, roughness: 0.62, metalness: 0.08 },
  dark: { color: 0x170c1c, roughness: 0.85, metalness: 0 },
  bronze: { color: 0xe0701c, emissive: 0x2a0d00, roughness: 0.55, metalness: 0.12 },
  lime: { color: 0xb8ff1a, emissive: 0xb8ff1a, roughness: 0.5, metalness: 0 },
};

interface Arm {
  readonly root: THREE.Object3D;
  readonly joints: THREE.Object3D[];
  readonly muzzle: THREE.Object3D;
  readonly flash: THREE.Mesh;
  readonly phase: number;
  firedAt: number;
}

const ZERO_Q = new THREE.Quaternion();
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion();
const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
const euler = new THREE.Euler();
const FORWARD = new THREE.Vector3(0, 0, 1);

export class CockpitArms {
  /** Goes in the cockpit's scene; its own children are the arms, each at its mount. */
  readonly group = new THREE.Group();
  private arms: Arm[] = [];
  private next = 0;
  private disposed = false;

  constructor(private readonly mounts: readonly ArmMount[] = ARM_MOUNTS) {
    void new GLTFLoader().loadAsync(modelURL).then(gltf => {
      if (this.disposed) return;
      const source = gltf.scene.getObjectByName('droparm');
      if (!source) { console.warn('Dropship arm model: no "droparm" node'); return; }
      this.dress(source);
      this.mounts.forEach((mount, index) => this.arms.push(this.build(source, mount, index)));
    }).catch(reason => console.warn('Dropship arm model failed to load', reason));
  }

  get ready() { return this.arms.length > 0; }
  get count() { return this.arms.length; }

  private dress(source: THREE.Object3D) {
    const materials = new Map<string, THREE.Material>();
    source.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const name = (mesh.material as THREE.Material).name;
      let material = materials.get(name);
      if (!material) {
        const look = COLORS[name] ?? COLORS.hull;
        material = new THREE.MeshStandardMaterial({ name, color: look.color, emissive: look.emissive ?? 0, roughness: look.roughness, metalness: look.metalness, flatShading: true });
        materials.set(name, material);
      }
      mesh.material = material;
    });
  }

  /** One arm at its mount: a copy of the model (mirrored in x for a left-hand mount), its joints and a muzzle flash. */
  private build(source: THREE.Object3D, mount: ArmMount, index: number): Arm {
    const arm = source.clone(true);
    if (mount.mirror) mirrorX(arm);
    const root = new THREE.Group();
    root.position.fromArray(mount.position);
    root.rotation.set(mount.rotation[0], mount.rotation[1], mount.rotation[2]);
    root.add(arm);
    this.group.add(root);
    const joints = [0, 1, 2, 3, 4, 5].map(n => arm.getObjectByName('s' + n)!);
    const muzzle = arm.getObjectByName('muzzle')!;
    const flash = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xd8ff6a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    flash.visible = false;
    muzzle.add(flash);
    return { root, joints, muzzle, flash, phase: index * 2.1 + 0.7, firedAt: -Infinity };
  }

  /**
   * Poses every arm for `time` (seconds): a gentle float on every joint, then the chain bent so the bore points at
   * `aim` (cockpit space). With no aim the arms just float.
   */
  update(time: number, aim: THREE.Vector3 | null) {
    for (const arm of this.arms) {
      for (let j = 0; j < arm.joints.length; j++) {
        const w = SWAY_SPEED * (1 + j * 0.13), a = SWAY[j], p = arm.phase + j * 0.9;
        euler.set(a * Math.sin(w * time + p), a * 0.6 * Math.sin(0.71 * w * time + 1.7 * p), a * Math.sin(0.83 * w * time + 0.4 * p));
        arm.joints[j].quaternion.setFromEuler(euler);
      }
      const recoil = time - arm.firedAt;
      if (recoil >= 0 && recoil < RECOIL_SECONDS) {
        const kick = RECOIL * Math.sin(Math.PI * Math.min(1, recoil / RECOIL_SECONDS * 2)) * (1 - recoil / RECOIL_SECONDS);
        arm.joints[4].quaternion.multiply(qa.setFromAxisAngle(va.set(1, 0, 0), kick));
      }
      if (aim) this.train(arm, aim);
      arm.root.updateMatrixWorld(true);
      const age = time - arm.firedAt, on = age >= 0 && age < FLASH_SECONDS;
      arm.flash.visible = on;
      if (on) {
        const k = 1 - age / FLASH_SECONDS;
        arm.flash.scale.setScalar(FLASH_SIZE * (0.4 + 0.6 * k));
        arm.flash.position.set(0, 0, 0.15 * (1 - k));
        (arm.flash.material as THREE.MeshBasicMaterial).opacity = 0.9 * k;
      }
    }
  }

  /** Bends `arm` so its bore points at `aim`: shares of the turn from tip to root, each joint within its limit. */
  private train(arm: Arm, aim: THREE.Vector3) {
    const rest = arm.joints.map(joint => joint.quaternion.clone());
    for (let pass = 0; pass <= PASSES; pass++) {
      const last = pass === PASSES;
      for (let j = arm.joints.length - 1; j >= (last ? arm.joints.length - 1 : 0); j--) {
        const joint = arm.joints[j];
        arm.root.updateMatrixWorld(true);
        arm.muzzle.getWorldPosition(va);
        vb.copy(FORWARD).applyQuaternion(arm.muzzle.getWorldQuaternion(qa));
        vc.subVectors(aim, va);
        if (vc.lengthSq() < 1e-6) return;
        vc.normalize();
        qb.setFromUnitVectors(vb, vc);
        if (!last) qb.slerp(ZERO_Q.identity(), 1 - WEIGHT[j]);
        // A turn in cockpit space, moved into the joint's own frame: parent⁻¹ · turn · parent.
        joint.parent!.getWorldQuaternion(qc);
        qa.copy(qc).invert().multiply(qb).multiply(qc);
        joint.quaternion.premultiply(qa);
        // Within LIMIT of the floating pose.
        qa.copy(rest[j]).invert().multiply(joint.quaternion);
        const angle = 2 * Math.acos(Math.min(1, Math.abs(qa.w)));
        if (angle > LIMIT[j]) joint.quaternion.copy(rest[j]).slerp(qb.copy(rest[j]).multiply(qa), LIMIT[j] / angle);
      }
    }
  }

  /** Remembers a shot from arm `index` at `time` (seconds, the clock update() runs on): muzzle flash and recoil. */
  fired(index: number, time: number) { const arm = this.arms[index]; if (arm) arm.firedAt = time; }

  /** The arm that fires next (they take turns), or -1 before the model is in. */
  take() {
    if (!this.arms.length) return -1;
    const index = this.next % this.arms.length;
    this.next++;
    return index;
  }

  /** Arm `index`'s muzzle in cockpit space: the opening's center and its firing direction (unit). False if there is none. */
  muzzle(index: number, position: THREE.Vector3, direction: THREE.Vector3) {
    const arm = this.arms[index];
    if (!arm) return false;
    arm.root.updateMatrixWorld(true);
    arm.muzzle.getWorldPosition(position);
    direction.copy(FORWARD).applyQuaternion(arm.muzzle.getWorldQuaternion(qa));
    return true;
  }

  dispose() {
    this.disposed = true;
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    this.group.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      geometries.add(mesh.geometry);
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m);
    });
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
    this.group.removeFromParent();
  }
}

/**
 * Mirrors a node tree across x in place, without a negative scale (so world quaternions stay plain rotations): node
 * positions and rotations are reflected, mesh geometry is copied with x negated and its triangles turned back over.
 */
function mirrorX(root: THREE.Object3D) {
  root.traverse(object => {
    object.position.x = -object.position.x;
    object.quaternion.set(object.quaternion.x, -object.quaternion.y, -object.quaternion.z, object.quaternion.w);
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry.clone();
    geometry.scale(-1, 1, 1);
    const index = geometry.index;
    if (index) for (let i = 0; i < index.count; i += 3) { const b = index.getX(i + 1); index.setX(i + 1, index.getX(i + 2)); index.setX(i + 2, b); }
    mesh.geometry = geometry;
  });
}
