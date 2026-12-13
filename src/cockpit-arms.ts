import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * The dropship's cannon arms around the mouth cockpit, one per soldier type the player can launch (deploy-categories.ts):
 * the laser-rifle arm always, a sniper arm once sniper rifles are unlocked, a rocket arm once rocket launchers are. Each
 * arm reaches in from its own corner of the view and carries its type's muzzle (a plain cannon, a long scoped barrel, a
 * boxy rocket pod) and accent colour, so the three read apart by shape as well as colour. They float on their joints
 * while their nozzles stay trained on the landing X. The selected arm leans in and glows; the others sit back, dimmed.
 * Each hatch jump leaves from the selected arm's muzzle, with a flash, sparks and smoke.
 *
 * The muzzle attachments are low-poly placeholders built here from boxes and cylinders in the arm's own materials; they
 * await a modelled version (art/MODELING.md).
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
 * Where each arm's root mounting face sits (cockpit metres), and how its rest pose is turned there (radians, XYZ): top
 * right, top left, bottom right, bottom left of the view. The exterior is never seen, so the roots float free of the
 * hull. Each arm comes in along the edge of the view near the eye, bows out away from the center (concave as the pilot
 * sees it) and hooks back so its nozzle, about 10 m out at about half the half-width from the center, points in toward
 * the middle. Found by a search over mounts with the aiming below run on the view's center at the 9:19.5 portrait pilot
 * camera, keeping every visible part of each arm beyond the glass (so it never passes through the cockpit), its joints
 * farther from the eye toward the tip, and its middle (where not hidden by the cockpit) outward of the line from root
 * to nozzle. `mirror` builds a left-hand copy (x and the y and z
 * turns negated).
 */
export interface ArmMount { readonly position: readonly [number, number, number]; readonly rotation: readonly [number, number, number]; readonly mirror: boolean }
/** Muzzle styles: a plain cannon (rifle), a long scoped barrel (sniper), a four-tube pod (rocket). */
export type ArmVariant = 'rifle' | 'sniper' | 'rocket';
/** One arm: the soldier type it launches (a deploy category id), its muzzle style, mount and accent colour. */
export interface ArmSpec { readonly id: string; readonly variant: ArmVariant; readonly mount: ArmMount; readonly accent: number }
export const ARM_MOUNTS: ArmMount[] = [
  { position: [-2.15, -0.45, 5.05], rotation: [-0.2, -0.2, 0.4], mirror: false },
  { position: [2.15, -0.45, 5.05], rotation: [-0.2, 0.2, -0.4], mirror: true },
  { position: [-2.0, -5.0, -1.0], rotation: [-1.2, 0.35, 0.4], mirror: false },
  { position: [2.0, -5.0, -1.0], rotation: [-1.2, -0.35, -0.4], mirror: true },
];

/**
 * Aiming: each pass turns every joint, tip first, a WEIGHT share of the way toward pointing the bore at the aim point,
 * each joint held within LIMIT radians of its floating pose. PASSES rounds settle the chain; the tip then takes up what
 * is left, within its own limit.
 */
const WEIGHT = [0.08, 0.12, 0.16, 0.2, 0.28, 0.45];
const LIMIT = [0.4, 0.6, 0.7, 0.75, 0.85, 1.4];
const PASSES = 5;
/**
 * Floating: each joint sways this far (radians) on slow axes, with these angular speeds (rad/s); the nozzle stays on the
 * aim regardless (the aiming takes the sway up). The whole arm also drifts up to BOB metres about its mount.
 */
const SWAY = [0.07, 0.1, 0.12, 0.13, 0.11, 0.08];
const SWAY_SPEED = 0.6, BOB = 0.18;
/** Muzzle flash on a shot: a brief yellow core (seconds, metres), a spray of SPARKS sparks and SMOKE puffs of smoke. */
const FLASH_SECONDS = 0.08, FLASH_SIZE = 0.4;
const SPARKS = 16, SPARK_SPEED = [5, 12], SPARK_LIFE = [0.18, 0.4], SPARK_SPREAD = 0.5, SPARK_THICKNESS = 0.05, GRAVITY = 9;
const SPARK_HOT = new THREE.Color(0xfff07a), SPARK_COOL = new THREE.Color(0xff8a1a);
const SMOKE = 6, SMOKE_LIFE = [0.9, 1.5], SMOKE_SIZE = [0.5, 1.9], SMOKE_OPACITY = 0.75, SMOKE_COLOR = 0xd6cad2;
const SPARK_POOL = 128, SMOKE_POOL = 32;
/**
 * Arm slots by soldier type (index into ARM_MOUNTS): the rifle arm bottom right (the right thumb), the sniper arm bottom
 * left (above the LAUNCH key, clear of it), the rocket arm top right. Keyed by type, never by list order.
 */
export const ARM_SLOT: Readonly<Record<ArmVariant, number>> = { rifle: 2, sniper: 3, rocket: 0 };
/** Accent colours (the upgrade colours of upgrades.ts; the rifle keeps the ship's lime). */
export const ARM_ACCENT: Readonly<Record<ArmVariant, number>> = { rifle: 0xb8ff1a, sniper: 0x7fd6ff, rocket: 0xff6b3d };
/** The arm for a soldier type. */
export const armSpec = (id: string, variant: ArmVariant): ArmSpec => ({ id, variant, mount: ARM_MOUNTS[ARM_SLOT[variant]], accent: ARM_ACCENT[variant] });
/**
 * Selection: the selected arm leans LEAN metres in toward the view and glows at full accent; the others sit back by
 * SIT_BACK and dim to UNSELECTED_GLOW. EASE (1/s) sets how fast they move; a selection also gives a short nod (NOD radians
 * over NOD_SECONDS) so the change shows as motion, not only colour.
 */
const LEAN = 0.7, SIT_BACK = 0.15, EASE = 6, UNSELECTED_GLOW = 0.22, NOD = 0.22, NOD_SECONDS = 0.45;
/** Nodes the arm model must have (validated on load: a settled load can still be missing geometry). */
export const ARM_NODES = ['droparm', 's0', 's1', 's2', 's3', 's4', 's5', 'muzzle'] as const;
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
  readonly spec: ArmSpec;
  readonly root: THREE.Object3D;
  /** Where jumps leave: the attachment's opening, on the bore axis (child of the muzzle node). */
  readonly tip: THREE.Object3D;
  /** Hit-region anchor: the nozzle segment's joint, the part of the arm always in view. */
  readonly grip: THREE.Object3D;
  readonly accent: THREE.MeshStandardMaterial;
  readonly meshes: THREE.Mesh[];
  /** 0 sat back … 1 leaning in (selected), eased. */
  lean: number;
  selectedAt: number;
  readonly base: THREE.Vector3;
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
/** Model loads so far: each load asks for a fresh copy, so a Retry after a failed load fetches again. */
let loads = 0;
const rand = (range: readonly number[]) => range[0] + Math.random() * (range[1] - range[0]);

interface Spark { position: THREE.Vector3; velocity: THREE.Vector3; age: number; life: number }
interface Puff { sprite: THREE.Sprite; velocity: THREE.Vector3; age: number; life: number }
const FORWARD = new THREE.Vector3(0, 0, 1);

export class CockpitArms {
  /** Goes in the cockpit's scene; its own children are the arms, each at its mount. */
  readonly group = new THREE.Group();
  private arms: Arm[] = [];
  private selected = '';
  private disposed = false;
  private lastTime = -1;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: Spark[] = [];
  private readonly puffs: Puff[] = [];
  private readonly smokeTexture = smokeTexture();
  private readonly dummy = new THREE.Object3D();
  private readonly tint = new THREE.Color();

  constructor(private readonly specs: readonly ArmSpec[]) {
    // Sparks: thin additive streaks along their flight, fading to black in their instance colour.
    this.sparkMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), SPARK_POOL);
    this.sparkMesh.count = 0; this.sparkMesh.frustumCulled = false; this.sparkMesh.renderOrder = 3;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.setColorAt(0, SPARK_HOT);
    this.group.add(this.sparkMesh);
    this.loading = new GLTFLoader().loadAsync(`${modelURL}${modelURL.includes('?') ? '&' : '?'}load=${loads++}`).then(gltf => {
      if (this.disposed) return 'Disposed.';
      const source = gltf.scene.getObjectByName('droparm');
      const missing = ARM_NODES.filter(name => !gltf.scene.getObjectByName(name));
      if (!source || missing.length) return `The arm model is missing ${missing.join(', ')}.`;
      let triangles = 0;
      source.traverse(object => { const mesh = object as THREE.Mesh; if (mesh.isMesh) triangles += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position?.count ?? 0) / 3; });
      if (triangles < 100) return 'The arm model has no geometry.';
      this.dress(source);
      this.specs.forEach((spec, index) => this.arms.push(this.build(source, spec, index)));
      if (this.selected) this.select(this.selected);
      return '';
    }).catch(reason => { console.warn('Dropship arm model failed to load', reason); return 'The arm model failed to load.'; });
  }

  /** Settles once the arm model has loaded and the arms are built: '' then, or why not (never rejects). */
  readonly loading: Promise<string>;

  get ready() { return this.arms.length > 0; }
  get count() { return this.arms.length; }
  /** The soldier types of the arms, in build order. */
  get ids() { return this.specs.map(spec => spec.id); }

  /** The arm model's materials by name (shared by every arm but the accent). */
  private readonly materials = new Map<string, THREE.Material>();

  private dress(source: THREE.Object3D) {
    const materials = this.materials;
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

  /**
   * One arm at its mount: a copy of the model (mirrored in x for a left-hand mount), its joints, its type's muzzle
   * attachment and accent, and a muzzle flash.
   */
  private build(source: THREE.Object3D, spec: ArmSpec, index: number): Arm {
    const { mount } = spec;
    const arm = source.clone(true);
    if (mount.mirror) mirrorX(arm);
    // The accent (lime parts) is this arm's own material, so it can glow or dim with selection.
    const accent = new THREE.MeshStandardMaterial({ name: 'lime', color: spec.accent, emissive: spec.accent, emissiveIntensity: 1, roughness: 0.5, metalness: 0, flatShading: true });
    const meshes: THREE.Mesh[] = [];
    arm.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      if ((mesh.material as THREE.Material).name === 'lime') mesh.material = accent;
      meshes.push(mesh);
    });
    const root = new THREE.Group();
    root.position.fromArray(mount.position);
    root.rotation.set(mount.rotation[0], mount.rotation[1], mount.rotation[2]);
    root.add(arm);
    this.group.add(root);
    const joints = [0, 1, 2, 3, 4, 5].map(n => arm.getObjectByName('s' + n)!);
    const muzzle = arm.getObjectByName('muzzle')!;
    const tip = attachment(spec.variant, muzzle, this.materials, accent);
    tip.traverse(object => { const mesh = object as THREE.Mesh; if (mesh.isMesh) meshes.push(mesh); });
    const flash = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffe27a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    flash.visible = false;
    tip.add(flash);
    return { spec, root, tip, grip: joints[5], accent, meshes, lean: 0, selectedAt: -Infinity, base: root.position.clone(), joints, muzzle: tip, flash, phase: index * 2.1 + 0.7, firedAt: -Infinity };
  }

  /** Selects the arm of soldier type `id`: it leans in, glows and nods; the others sit back, dimmed. */
  select(id: string) {
    const changed = id !== this.selected;
    this.selected = id;
    if (changed) for (const arm of this.arms) if (arm.spec.id === id) arm.selectedAt = this.lastTime < 0 ? -Infinity : this.lastTime;
  }

  /** The arm of soldier type `id`'s index, or -1. */
  index(id: string) { return this.arms.findIndex(arm => arm.spec.id === id); }

  /** The hit-region anchor (the nozzle segment's joint) of arm `index` in cockpit space; false if there is none. */
  grip(index: number, out: THREE.Vector3) {
    const arm = this.arms[index];
    if (!arm) return false;
    arm.grip.getWorldPosition(out);
    return true;
  }

  /** The soldier type of the arm `raycaster` meets first (cockpit space), or undefined. */
  pick(raycaster: THREE.Raycaster) {
    let best: { id: string; distance: number } | undefined;
    for (const arm of this.arms) {
      const hit = raycaster.intersectObjects(arm.meshes.filter(mesh => mesh !== arm.flash), false)[0];
      if (hit && (!best || hit.distance < best.distance)) best = { id: arm.spec.id, distance: hit.distance };
    }
    return best?.id;
  }

  /**
   * Poses every arm for `time` (seconds): a gentle float on every joint, then the chain bent so the bore points at
   * `aim` (cockpit space). With no aim the arms just float.
   */
  update(time: number, aim: THREE.Vector3 | null) {
    const dt = this.lastTime < 0 ? 0 : Math.min(0.1, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    for (const arm of this.arms) {
      const b = SWAY_SPEED * 0.5, p0 = arm.phase, selectedArm = arm.spec.id === this.selected;
      arm.lean += ((selectedArm ? 1 : 0) - arm.lean) * (1 - Math.exp(-EASE * dt));
      arm.accent.emissiveIntensity = UNSELECTED_GLOW + (1 - UNSELECTED_GLOW) * arm.lean;
      // Lean in toward the pilot's eye line (the cockpit origin) when selected, sit back otherwise.
      vb.copy(arm.base).normalize().multiplyScalar(SIT_BACK - (LEAN + SIT_BACK) * arm.lean);
      arm.root.position.copy(arm.base).add(vb).add(va.set(BOB * Math.sin(b * time + p0), BOB * 0.8 * Math.sin(0.77 * b * time + 2.3 * p0), BOB * 0.6 * Math.sin(0.61 * b * time + 1.1 * p0)));
      for (let j = 0; j < arm.joints.length; j++) {
        const w = SWAY_SPEED * (1 + j * 0.13), a = SWAY[j], p = arm.phase + j * 0.9;
        euler.set(a * Math.sin(w * time + p), a * 0.7 * Math.sin(0.71 * w * time + 1.7 * p), a * Math.sin(0.83 * w * time + 0.4 * p));
        arm.joints[j].quaternion.setFromEuler(euler);
      }
      const nod = time - arm.selectedAt;
      if (nod >= 0 && nod < NOD_SECONDS) arm.joints[3].quaternion.multiply(qa.setFromAxisAngle(va.set(1, 0, 0), NOD * Math.sin(Math.PI * 2 * nod / NOD_SECONDS) * (1 - nod / NOD_SECONDS)));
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
    this.effects(dt);
  }

  /** A shot's sparks and smoke out of the muzzle at `position` along `direction` (cockpit space). */
  private burst(position: THREE.Vector3, direction: THREE.Vector3) {
    for (let i = 0; i < SPARKS; i++) {
      if (this.sparks.length >= SPARK_POOL) this.sparks.shift();
      const velocity = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * SPARK_SPREAD)
        .add(direction).normalize().multiplyScalar(rand(SPARK_SPEED));
      this.sparks.push({ position: position.clone().addScaledVector(direction, 0.1), velocity, age: 0, life: rand(SPARK_LIFE) });
    }
    for (let i = 0; i < SMOKE; i++) {
      if (this.puffs.length >= SMOKE_POOL) { const old = this.puffs.shift()!; old.sprite.removeFromParent(); old.sprite.material.dispose(); }
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.smokeTexture, color: SMOKE_COLOR, transparent: true, opacity: 0, depthWrite: false }));
      sprite.position.copy(position).addScaledVector(direction, 0.15 + 0.2 * i);
      sprite.material.rotation = Math.random() * Math.PI * 2;
      sprite.renderOrder = 2;
      this.group.add(sprite);
      const velocity = direction.clone().multiplyScalar(0.8 + Math.random() * 1.2)
        .add(vb.set(Math.random() - 0.5, Math.random() * 0.6, Math.random() - 0.5).multiplyScalar(0.6));
      this.puffs.push({ sprite, velocity, age: 0, life: rand(SMOKE_LIFE) });
    }
  }

  /** Moves and fades the sparks and smoke by `dt` seconds. */
  private effects(dt: number) {
    const { dummy, tint } = this;
    let n = 0;
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const spark = this.sparks[i];
      spark.age += dt;
      if (spark.age >= spark.life) { this.sparks.splice(i, 1); continue; }
      spark.velocity.y -= GRAVITY * dt;
      spark.position.addScaledVector(spark.velocity, dt);
      const k = spark.age / spark.life, speed = spark.velocity.length();
      dummy.position.copy(spark.position);
      dummy.lookAt(va.copy(spark.position).sub(spark.velocity));
      dummy.scale.set(SPARK_THICKNESS, SPARK_THICKNESS, 0.08 + speed * 0.035);
      dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(n, dummy.matrix);
      this.sparkMesh.setColorAt(n, tint.copy(SPARK_HOT).lerp(SPARK_COOL, k).multiplyScalar(1 - k * k));
      n++;
    }
    this.sparkMesh.count = n;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const puff = this.puffs[i];
      puff.age += dt;
      if (puff.age >= puff.life) { puff.sprite.removeFromParent(); puff.sprite.material.dispose(); this.puffs.splice(i, 1); continue; }
      const k = puff.age / puff.life;
      puff.velocity.multiplyScalar(Math.exp(-2.5 * dt));
      puff.sprite.position.addScaledVector(puff.velocity, dt);
      puff.sprite.scale.setScalar(SMOKE_SIZE[0] + (SMOKE_SIZE[1] - SMOKE_SIZE[0]) * Math.sqrt(k));
      puff.sprite.material.opacity = SMOKE_OPACITY * Math.min(1, k / 0.08) * (1 - k) ** 1.5;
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
  fired(index: number, time: number) {
    const arm = this.arms[index];
    if (!arm) return;
    arm.firedAt = time;
    if (this.muzzle(index, vc, vb)) this.burst(vc.clone(), vb.clone());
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
    for (const arm of this.arms) materials.add(arm.accent);
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
    for (const puff of this.puffs) puff.sprite.material.dispose();
    this.smokeTexture.dispose();
    this.group.removeFromParent();
  }
}

/** A soft round puff for the smoke sprites: white, fading out from the middle. */
function smokeTexture() {
  const size = 64, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!, gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255,255,255,1)'); gradient.addColorStop(0.45, 'rgba(255,255,255,0.55)'); gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient; context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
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

/**
 * A soldier type's muzzle attachment on `muzzle` (the bore's opening plane, +z the firing direction), in the arm's own
 * materials: the rifle arm's short twin-rail shroud, the sniper arm's long barrel with a scope and brake, the rocket
 * arm's four-tube pod. Returns the node jumps leave from: the attachment's opening, on the bore axis.
 */
function attachment(variant: ArmVariant, muzzle: THREE.Object3D, materials: ReadonlyMap<string, THREE.Material>, accent: THREE.Material) {
  const hull = materials.get('hull')!, dark = materials.get('dark') ?? hull, bronze = materials.get('bronze') ?? hull;
  const group = new THREE.Group(), tip = new THREE.Object3D();
  const box = (w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material); mesh.position.set(x, y, z); group.add(mesh); return mesh;
  };
  const tube = (r: number, length: number, material: THREE.Material, x: number, y: number, z: number, segments = 6) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, length, segments, 1, false).rotateX(Math.PI / 2), material);
    mesh.position.set(x, y, z); group.add(mesh); return mesh;
  };
  if (variant === 'rifle') {
    // A flared bell with a lime ring at its lip and a short sight rail: the plain cannon.
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.24, 0.4, 8, 1, true).rotateX(Math.PI / 2), dark);
    bell.position.set(0, 0, 0.2); group.add(bell);
    const lip = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.05, 4, 8), accent); lip.position.set(0, 0, 0.4); group.add(lip);
    box(0.1, 0.12, 0.6, hull, 0, 0.36, 0.05);
    tip.position.set(0, 0, 0.4);
  } else if (variant === 'sniper') {
    // A long thin barrel with a brake at its end and a big scope on top: the longest, thinnest silhouette.
    tube(0.09, 2.6, dark, 0, 0, 1.3);
    box(0.32, 0.16, 0.26, bronze, 0, 0, 2.6);
    tube(0.15, 0.95, hull, 0, 0.36, 0.15, 6);
    box(0.08, 0.22, 0.12, dark, 0, 0.2, 0.15);
    tube(0.13, 0.05, accent, 0, 0.36, 0.64, 6);
    tube(0.13, 0.05, accent, 0, 0.36, -0.34, 6);
    tip.position.set(0, 0, 2.75);
  } else {
    // A chunky pod of four tubes with an accent band: the widest, boxiest silhouette.
    box(1.15, 0.95, 0.95, hull, 0, 0, 0.3);
    box(1.2, 0.16, 0.4, accent, 0, 0.52, 0.25);
    box(1.2, 0.16, 0.4, accent, 0, -0.52, 0.25);
    for (const [x, y] of [[-0.27, -0.22], [0.27, -0.22], [-0.27, 0.22], [0.27, 0.22]]) tube(0.17, 0.08, dark, x, y, 0.78, 8);
    tip.position.set(0, 0, 0.82);
  }
  group.add(tip);
  muzzle.add(group);
  return tip;
}
