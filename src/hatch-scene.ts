import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { ForegroundLayer } from './renderer.ts';
import { CockpitArms, type ArmSpec } from './cockpit-arms.ts';

/**
 * The dropship's mouth cockpit (hatch deployment), seen from the pilot's seat, looking down through its windows at
 * the battlefield. The model is art/plutonian-dropship-pieces/mouth-cockpit/mouth-cockpit.glb (built there; see its
 * STATE.md), drawn with its own materials as the renderer's foreground layer, with its own fixed camera, so the
 * battlefield behind the glazing keeps its own pan and zoom.
 *
 * The `launch` key on the console's left is the jump buzzer; it sinks while held and goes dim while no jump can go. The
 * console's old weapon keys (`machine_gun`, `sniper`, `rocket`) are hidden: the cannon arms themselves choose the soldier
 * type now (cockpit-arms.ts). The glass panes are see-through for taps too: only the frame, roof and console hide the
 * ground.
 *
 * Model space (the GLB's): metres, y up, the front toward +z. Cockpit -x is screen right from the pilot's seat.
 *
 * The ship is the battlefield camera: the cockpit's pilot eye is that camera, so the ship's pose in the world is the
 * battlefield camera's pose with the pilot eye's pose (in the model) taken off (`ship`, set in fit()). The cannon arms
 * (cockpit-arms.ts) are mounted in model space and aimed through that pose at a point on the ground in the world.
 * For the two to line up, the battlefield camera draws with this camera's field of view (fovFor(); HatchDeploy applies
 * it through BattleRenderer.setViewFov, which keeps the battlefield's framing).
 */
const modelURL = new URL('../art/plutonian-dropship-pieces/mouth-cockpit/mouth-cockpit.glb', import.meta.url).href;

/**
 * Camera: the model's pilot camera (its STATE.md): eye, look target, 66 degree vertical field of view at 9:16.
 * VERTICAL_FOV holds at 9:16 and on wider screens; narrower screens keep its horizontal field of view, so the console
 * keys at the edges stay in view.
 */
const EYE = new THREE.Vector3(0, 1.2, -0.85), TARGET = new THREE.Vector3(0, 0.401365, -0.248185);
const VERTICAL_FOV = 66, DESIGN_ASPECT = 9 / 16;

/** The console's old weapon keys, hidden (the arms choose the soldier type). */
const OLD_KEYS = ['machine_gun', 'sniper', 'rocket'];
/** The keys sit on a carrier tilted by this angle (radians; key-layout.json): their faces point along (0, cos, sin). */
const CARRIER_TILT = 0.6719603141311516;
/** How far (m) a key sinks into the carrier while pressed. */
const KEY_TRAVEL = 0.012;
/** Nodes the cockpit model must have (validated on load: a settled load can still be missing geometry). */
export const COCKPIT_NODES = ['launch', 'dropmouth_bottom_hull'] as const;
/**
 * The lower hull's side pods (hull, dark and lime parts of dropmouth_bottom) are every triangle of these meshes reaching
 * ahead of POD_FRONT (model z) or centred out past POD_SIDE (model |x|); the console and its shell sit behind and inside
 * them (z -1 to -0.5). Cutting by any corner, not the centre, leaves no long slivers poking into the side bays on wide
 * screens.
 */
const POD_MESHES = ['dropmouth_bottom_hull', 'dropmouth_bottom_dark', 'dropmouth_bottom_lime'], POD_FRONT = -0.3, POD_SIDE = 1.3;
/** How fast (1/s) the arms' aim point follows a new landing X: a switch sweeps the nozzles over rather than snapping. */
const AIM_RATE = 5;

export class HatchScene implements ForegroundLayer {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.03, 40);
  /** The model: everything in it but the glass hides the battlefield (ground picks under it return null). */
  private readonly cockpit = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private aspect = 0;
  private loaded = false;
  private disposed = false;
  private launch?: THREE.Object3D;
  private launchMaterial?: THREE.MeshStandardMaterial;
  private launchColor = new THREE.Color(); private launchEmissive = new THREE.Color();
  private readonly launchRest = new THREE.Vector3();
  private readonly press = new THREE.Vector3(0, -Math.cos(CARRIER_TILT), -Math.sin(CARRIER_TILT)).multiplyScalar(KEY_TRAVEL);
  private readonly launchCentre = new THREE.Vector3(); private launchRadius = 0;
  private pressed = false; private ready = false;
  /** The cannon arms, in model space; not part of `cockpit` (taps on them choose them: pickArm). */
  readonly arms: CockpitArms;
  /** Model space → world: the ship's pose as of the last fit(). */
  readonly ship = new THREE.Matrix4();
  private readonly toModel = new THREE.Matrix4();
  /** The landing X the arms train on (world), and the point they are aimed at now, easing toward it. */
  private aimGoal: THREE.Vector3 | null = null;
  private readonly aimWorld = new THREE.Vector3();
  private aimPrimed = false;
  private readonly aimModel = new THREE.Vector3();
  private lastFit = 0;
  /**
   * Settles once the cockpit and the arm models are both in and checked: '' then (the view can be whole from the next
   * frame), or why not. Never rejects.
   */
  readonly loading: Promise<string>;

  constructor(arms: readonly ArmSpec[]) {
    this.arms = new CockpitArms(arms);
    this.scene.add(this.cockpit, this.arms.group);
    // The model's preview light (render.html there): a violet sky wash, a warm key, a cool rim and a pink bounce.
    this.scene.add(new THREE.HemisphereLight(0xe9ddff, 0x8f5b88, 1.85));
    const key = new THREE.DirectionalLight(0xffedd7, 2.8); key.position.set(-3, 4, 3); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xb9a3ff, 2.8); rim.position.set(4, 1, -4); this.scene.add(rim);
    const bounce = new THREE.DirectionalLight(0xffbed1, 0.8); bounce.position.set(2, -3, 3); this.scene.add(bounce);
    const cockpit = new GLTFLoader().loadAsync(`${modelURL}${modelURL.includes('?') ? '&' : '?'}load=${loads++}`).then(gltf => {
      if (this.disposed) return 'Disposed.';
      const missing = COCKPIT_NODES.filter(name => !gltf.scene.getObjectByName(name));
      if (missing.length) return `The cockpit model is missing ${missing.join(', ')}.`;
      this.cockpit.add(gltf.scene);
      this.dress(gltf.scene);
      if (!this.launch) return 'The cockpit model has no LAUNCH key.';
      this.loaded = true;
      return '';
    }).catch(reason => { console.warn('Mouth cockpit model failed to load', reason); return 'The cockpit model failed to load.'; });
    this.loading = Promise.all([cockpit, this.arms.loading]).then(reasons => reasons.filter(Boolean).join(' '));
  }

  // ---- Model --------------------------------------------------------------------------------------------------------

  /** Drops the exterior, lets taps through the glass, and finds the keys, each with a material of its own. */
  private dress(model: THREE.Object3D) {
    // The cheeks and keel are for exterior fit checks; the pilot cannot see them (STATE.md).
    model.getObjectByName('dropmouth_exterior')?.removeFromParent();
    // The lower hull's two side pods out past the glass, in the bottom corners of the view: the lower arms come in there.
    for (const name of POD_MESHES) {
      const mesh = model.getObjectByName(name) as THREE.Mesh | undefined;
      if (mesh?.isMesh) dropTriangles(mesh, (a, b, c) => Math.max(a.z, b.z, c.z) > POD_FRONT || Math.abs(a.x + b.x + c.x) / 3 > POD_SIDE);
    }
    model.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && (mesh.material as THREE.Material).name === 'glass') mesh.raycast = () => {};
    });
    model.updateMatrixWorld(true);
    const own = (root: THREE.Object3D) => {
      let material: THREE.MeshStandardMaterial | undefined;
      root.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (material || !mesh.isMesh || !(mesh.material instanceof THREE.MeshStandardMaterial)) return;
        mesh.material = material = mesh.material.clone();
      });
      return material;
    };

    for (const name of OLD_KEYS) { const key = model.getObjectByName(name); if (key) key.visible = false; }

    this.launch = model.getObjectByName('launch');
    this.launchMaterial = this.launch && own(this.launch);
    if (this.launch && this.launchMaterial) {
      this.launchRest.copy(this.launch.position);
      this.launchColor.copy(this.launchMaterial.color); this.launchEmissive.copy(this.launchMaterial.emissive);
      const box = new THREE.Box3().setFromObject(this.launch);
      box.getCenter(this.launchCentre);
      this.launchRadius = (box.max.x - box.min.x) / 2;
      this.setBuzzer(this.ready, this.pressed);
    }
  }

  // ---- State --------------------------------------------------------------------------------------------------------

  /** Selects the arm of soldier type `id` (it leans in and glows). */
  select(id: string) { this.arms.select(id); }
  /** Remove the painted key with its tap target once the battlefield becomes a spectator view. */
  hideLaunch() { if (this.launch) this.launch.visible = false; }

  /** The LAUNCH key: lit when a jump is possible, dim otherwise; sunk while held. */
  setBuzzer(ready: boolean, pressed: boolean) {
    this.ready = ready; this.pressed = pressed;
    if (!this.launch || !this.launchMaterial) return;
    this.launch.position.copy(this.launchRest);
    if (pressed) this.launch.position.add(this.press);
    this.launchMaterial.color.copy(this.launchColor).multiplyScalar(ready ? 1 : 0.45);
    this.launchMaterial.emissive.copy(this.launchEmissive);
    this.launchMaterial.emissiveIntensity = !ready ? 0.15 : pressed ? 1.8 : 1;
  }

  /** The soldier type of the arm under a canvas point (CSS pixels), or undefined. */
  pickArm(x: number, y: number, width: number, height: number) {
    this.ray(x, y, width, height);
    return this.arms.pick(this.raycaster);
  }
  /** Each arm's hit-region anchor on the canvas (CSS pixels), with whether it is on screen (as of the last fit). */
  armAnchors(width: number, height: number) {
    this.aim(width / height);
    const v = new THREE.Vector3();
    return this.arms.ids.map((id, index) => {
      if (!this.arms.grip(index, v)) return { id, x: 0, y: 0, visible: false };
      v.project(this.camera);
      return { id, x: (v.x + 1) / 2 * width, y: (1 - v.y) / 2 * height, visible: v.z < 1 };
    });
  }
  /** The LAUNCH key's centre and half-width on the canvas (CSS pixels), once the model is in. */
  buzzerSpot(width: number, height: number) {
    if (!this.launch) return undefined;
    this.aim(width / height);
    const centre = this.launchCentre;
    const c = centre.clone().project(this.camera);
    // Behind the camera or off the screen: there is no key to press.
    if (c.z > 1 || Math.abs(c.x) > 0.95 || Math.abs(c.y) > 0.98) return undefined;
    const e = centre.clone().setX(centre.x - this.launchRadius).project(this.camera);
    return { x: (c.x + 1) / 2 * width, y: (1 - c.y) / 2 * height, radius: Math.abs(e.x - c.x) / 2 * width };
  }

  // ---- ForegroundLayer ----------------------------------------------------------------------------------------------

  /** The pilot camera's vertical field of view (degrees) at `aspect`: the battlefield camera must draw with it too. */
  fovFor(aspect: number) { this.aim(aspect); return this.camera.fov; }

  /**
   * Before each draw: frames the cockpit, works out where the ship is from the battlefield camera, and poses the arms on
   * their target (the landing X, or with none yet the point the view orbits).
   */
  fit(aspect: number, view: THREE.Camera, target: THREE.Vector3) {
    this.aim(aspect);
    this.locate(view);
    const now = performance.now() / 1000, dt = this.lastFit ? Math.min(0.1, now - this.lastFit) : 0;
    this.lastFit = now;
    const goal = this.aimGoal ?? target;
    if (!this.aimPrimed) { this.aimWorld.copy(goal); this.aimPrimed = true; }
    else this.aimWorld.lerp(goal, 1 - Math.exp(-AIM_RATE * dt));
    this.arms.update(now, this.aimModel.copy(this.aimWorld).applyMatrix4(this.toModel));
  }

  /** The ship's pose from the battlefield camera (whose world matrix is current): world = view · eye⁻¹. */
  private locate(view: THREE.Camera) {
    view.updateMatrixWorld();
    this.ship.copy(view.matrixWorld).multiply(this.toModel.copy(this.camera.matrixWorld).invert());
    this.toModel.copy(this.ship).invert();
  }

  /** The point the arms train on, in the world (the landing X); null to follow the view's center. */
  setAim(point: { x: number; y: number; z: number } | null) {
    this.aimGoal = point ? (this.aimGoal ?? new THREE.Vector3()).set(point.x, point.y, point.z) : null;
  }

  /**
   * A shot from the arm of soldier type `id`: its muzzle's opening center and firing direction in the world, taken
   * through the ship's pose from `view` now (so it matches the frame on screen). Undefined before the arms are in.
   */
  shot(id: string, view: THREE.Camera, position: THREE.Vector3, direction: THREE.Vector3) {
    const arm = this.arms.index(id);
    if (arm < 0 || !this.arms.muzzle(arm, position, direction)) return undefined;
    this.locate(view);
    position.applyMatrix4(this.ship);
    direction.transformDirection(this.ship);
    this.arms.fired(arm, performance.now() / 1000);
    return arm;
  }

  /** Until the model is in, the whole screen counts as covered, so no tap lands through a frame that is not drawn yet. */
  covers(x: number, y: number, width: number, height: number) {
    if (!this.loaded) return true;
    this.ray(x, y, width, height);
    return this.raycaster.intersectObject(this.cockpit, true).length > 0;
  }

  private ray(x: number, y: number, width: number, height: number) {
    this.aim(width / height);
    this.pointer.set(x / width * 2 - 1, 1 - y / height * 2);
    this.raycaster.setFromCamera(this.pointer, this.camera);
  }

  private aim(aspect: number) {
    if (aspect === this.aspect) return;
    this.aspect = aspect;
    const tan = Math.tan(THREE.MathUtils.degToRad(VERTICAL_FOV / 2)) * Math.max(1, DESIGN_ASPECT / aspect);
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tan)); this.camera.aspect = aspect;
    this.camera.position.copy(EYE);
    this.camera.lookAt(TARGET);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  dispose() {
    this.disposed = true;
    this.arms.dispose();
    const materials = new Set<THREE.Material>();
    this.scene.traverse(object => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m);
    });
    for (const m of materials) m.dispose();
  }
}

/** Removes the triangles of an indexed mesh that `drop` picks (their corners in the mesh's own space); hides it if none are left. */
function dropTriangles(mesh: THREE.Mesh, drop: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => boolean) {
  const geometry = mesh.geometry, index = geometry.index, position = geometry.attributes.position;
  if (!index) return;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), kept: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const ia = index.getX(i), ib = index.getX(i + 1), ic = index.getX(i + 2);
    if (!drop(a.fromBufferAttribute(position, ia), b.fromBufferAttribute(position, ib), c.fromBufferAttribute(position, ic))) kept.push(ia, ib, ic);
  }
  geometry.setIndex(kept);
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  if (!kept.length) mesh.visible = false;
}

/** Model loads so far: each load asks for a fresh copy, so a Retry after a failed load fetches again. */
let loads = 0;
