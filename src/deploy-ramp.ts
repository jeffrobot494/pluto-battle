import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG, WEAPON_ID } from './config.ts';
import { SoldierPose, setGunScale } from './soldier-pose.ts';
import { HANGAR_SOLDIER_SPACING } from './squad-hangar-layout.ts';
import {
  SOLDIER_BODY_COLORS, SOLDIER_VISOR_COLORS, makeSoldierBody, sniperBodyGeometry, sniperBodyMaterial, sniperLensGeometry,
  sniperLensMaterial, soldierBodyMaterial, soldierExpressionAttribute, soldierGunColor, soldierGunGeometry, soldierGunMaterial,
  soldierShadowGeometry, soldierShadowMaterial, soldierVisorGeometry, soldierVisorMaterial, usesSniperModel,
} from './soldier-model.ts';

/**
 * Local visual prototype: the dropship's open rear ramp as a camera-relative foreground on the deployment screen
 * (model: art/dropship-ramp/, reference: art/dropship-ramp/ramp-mockup-reference.png).
 *
 * The ramp lives in its own small scene with its own fixed camera, drawn over the battlefield after a depth clear
 * (BattleRenderer.foreground). So it stays pinned to the bottom of the screen whatever the battlefield camera does
 * (pan, zoom, twist), and the battlefield camera, picking and HUD are untouched. Only the screen area the ramp
 * covers stops taking ground picks (covers()), since the ground there is hidden.
 *
 * Dev server only, opt-in with ?ramp in the URL; mission-deploy.ts imports it dynamically behind import.meta.env.DEV,
 * so release builds never include it or its GLB.
 */

/** Where the lip's centre sits on screen, as a fraction of the height from the top (the reference has it at ~82%). */
const LIP_DOWN = 0.815;
/**
 * How much of the screen width the lip spans (corner to corner) at the reference's aspect (1073x1466): ~70%. Narrower
 * screens crop the sides more rather than stretching the view tall (lipWidth()), so a phone still shows a low ramp.
 * This framing span is the reference's 6.2 m; the model itself is wider (10.4 m) so it runs past the frame edges.
 */
const LIP_WIDTH = 0.70, REFERENCE_ASPECT = 1073 / 1466;
const lipWidth = (aspect: number) => Math.min(0.9, LIP_WIDTH * (REFERENCE_ASPECT / aspect) ** 0.4);
/**
 * Eye position relative to the lip's centre (glTF space: +z toward the battlefield, y up), metres. Far enough back that
 * the field of view stays moderate: the lip framing above fixes the view's width, and a tall phone screen multiplies
 * that into its height, so from 2.6 m up and 4.6 m back a portrait phone needed a ~150 degree vertical view, which drew
 * everything near the screen bottom (the squad) about twice as long as it should be. From twice as far it is ~80.
 */
const EYE_HEIGHT = 5.2, EYE_BACK = 9.2;
/** Lip front edge (glTF z) from dropship-ramp.forma (Forma y=-3.5 → glTF z=3.5), and the framed half width. */
const LIP_Z = 3.5, LIP_HALF = 3.1;

/**
 * Material colours by material name; the GLB's Forma colours are placeholders (art/MODELING.md, section 3). Sampled
 * from the reference: the lit floor reads #62394a and the lip band #8d5369. The ramp is not tone mapped, so with the
 * lights below an upward face comes out close to these values and the faceted sides fall off from them.
 */
const COLORS: Record<string, string> = { hull: '#62394a', trim: '#8d5369', seam: '#52303e', wall: '#45283a', lime: '#c8ff4a' };
/** The deck is 10.4 m wide (dropship-ramp.forma): troops and racks keep this far inside its sides (ramp metres). */
const DECK_HALF = 5.2;
/** Gap kept between the screen's side edges and the troops on the left or the racks on the right (ramp metres). */
const EDGE_MARGIN = 0.12;

/**
 * The troops waiting on the deck: plain Plutonian riflemen packed in the squad screen's grid (HANGAR_SOLDIER_SPACING
 * apart at battle size), front row just behind the wall on the lip, facing the battlefield (+z, away from the camera),
 * drawn at TROOP_SCALE of their battle size so the grid shrinks with them. A phone sees back to about z=0.1.
 * Ramp metres; the floor top is y=0.
 */
/**
 * Columns stand closer than the squad grid: the empty gap between side-by-side soldiers (spacing less one soldier's
 * width) is cut by COLUMN_GAP_CUT (user, 2026-12-12: "reduce the spacing between columns by 75%"). Rows keep the grid.
 */
const COLUMN_GAP_CUT = 0.75;
const COLUMN_SPACING = HANGAR_SOLDIER_SPACING - (HANGAR_SOLDIER_SPACING - 2 * CONFIG.soldier.radius) * COLUMN_GAP_CUT;
/**
 * The deck holds at most TROOP_COUNT soldiers (user, 2026-12-12), drawn at TROOP_SCALE (25% smaller than the 0.6 they
 * started at), gathered against the screen's left edge in COLUMNS columns so the deck's free space is all on the right,
 * where the weapon racks stand. The last row fills from the left. The block is re-laid for each screen aspect
 * (layoutTroops) so it stays against the edge. FRONT_ROW_Z keeps the front row clear of the wall on the lip
 * (its inner face is glTF z=3.24).
 */
const TROOP_COUNT = 50, COLUMNS = 8;
const FACING = 0, TROOP_SCALE = 0.45, FRONT_ROW_Z = 3.0;

/**
 * Weapon racks (art/dropship-ramp/dropship-rack.forma: 1.0 m wide, 0.56 tall, plinth top 0.06), against the wall on
 * the right of the screen, in screen order left to right. Each shows RACK_GUNS of its weapon, the soldier-model.ts gun at
 * the troops' scale, standing on the plinth and leaning RACK_LEAN (radians) back against the panel. The counts are
 * decoration, not stock (user, 2026-12-12).
 */
const RACKS = [{ weapon: WEAPON_ID.rifle, guns: 6 }, { weapon: WEAPON_ID.sniper, guns: 5 }, { weapon: WEAPON_ID.rocket, guns: 4 }];
const RACK_WIDTH = 1.0, RACK_HEIGHT = 0.56, RACK_INNER = 0.9, RACK_FLOOR = 0.06, RACK_GAP = 0.14, RACK_Z = 3.11, RACK_LEAN = 0.18;

/**
 * Sway: the battlefield camera's movement stands for the dropship's, and the troops lean with its acceleration the way
 * passengers do, pivoting at their feet. Each soldier is a damped pendulum driven by the ship's acceleration: a steady
 * push holds a steady lean, and when the ship stops they rock back past upright and settle.
 *
 * The camera's motion is measured in views per second (world movement over the camera's distance to its target, at most MAX_VIEW_SPEED), so a
 * flick across the screen feels the same at any zoom. Sideways comes from the camera's own movement, so twisting the
 * view (which swings the camera around its target) sways them too; forward comes from the target's movement plus zoom
 * (closing in on the target reads as flying toward it).
 *
 * SWAY_GAIN turns that acceleration into lean (radians per view/s² before the spring's stiffness divides it);
 * SWAY_FREQUENCY (Hz) and SWAY_DAMPING (fraction of critical) shape the rock; each soldier's stiffness and gain vary by
 * SWAY_VARIETY so the squad ripples rather than tipping as one block. SWAY_MAX softly caps the lean shown (radians). VELOCITY_SMOOTH
 * (seconds) low-passes the camera speed so a ragged frame rate does not read as jolts.
 */
const SWAY_GAIN = 6, SWAY_FREQUENCY = 1.1, SWAY_DAMPING = 0.22, SWAY_VARIETY = 0.25, SWAY_MAX = 0.16;
const VELOCITY_SMOOTH = 0.08;
/**
 * The fastest the ship is taken to move (views/s). The zoom buttons and a reframe move the view in one frame; capped
 * here, such a jump reads as a short lurch instead of throwing everyone to full lean.
 */
const MAX_VIEW_SPEED = 3;
/** A frame where the view moves further than this (views) is a jump (a reframe or a world rebuild), not flight. */
const VIEW_JUMP = 0.6;

const modelURL = new URL('../art/dropship-ramp/dropship-ramp.glb', import.meta.url).href;
const rackURL = new URL('../art/dropship-ramp/dropship-rack.glb', import.meta.url).href;

export class DeployRamp {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 60);
  private readonly root = new THREE.Group();
  /** Kept out of root, so covers() (ground picking) follows the ramp only and taps pass between the soldiers. */
  private readonly troops = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private aspect = 0;
  private disposed = false;
  private loaded = false;
  /** The three weapon racks (RACKS order); frames arrive with the GLB, their guns are built at once. */
  private readonly racks: THREE.Group[] = [];
  private shadows?: THREE.InstancedMesh;
  private readonly edgeA = new THREE.Vector3(); private readonly edgeB = new THREE.Vector3();

  // Sway state. The instanced meshes that lean (body, visor, gun), each with its unswayed instance matrices.
  private readonly swayed: { mesh: THREE.InstancedMesh; base: THREE.Matrix4[] }[] = [];
  /** Per soldier: the feet point (troop-local units) the lean pivots about, stiffness (rad/s) and gain. */
  private feetX = new Float32Array(0); private feetZ = new Float32Array(0);
  private omega = new Float32Array(0); private gain = new Float32Array(0);
  /** Per soldier lean angles (radians: +side toward ramp +x, +pitch toward +z) and their rates. */
  private side = new Float32Array(0); private pitch = new Float32Array(0);
  private sideRate = new Float32Array(0); private pitchRate = new Float32Array(0);
  private readonly lastCamera = new THREE.Vector3(); private readonly lastTarget = new THREE.Vector3();
  private lastDistance = 0; private lastTime = 0;
  /** Smoothed view velocity (views/s), screen right and into the screen. */
  private velocityRight = 0; private velocityForward = 0;
  private settled = true;
  private readonly tilt = new THREE.Matrix4(); private readonly pivot = new THREE.Matrix4();
  private readonly unpivot = new THREE.Matrix4(); private readonly matrix = new THREE.Matrix4();
  private readonly euler = new THREE.Euler(); private readonly right = new THREE.Vector3();
  private readonly forward = new THREE.Vector3(); private readonly delta = new THREE.Vector3();

  constructor() {
    this.scene.add(this.root, this.troops);
    this.addTroops();
    this.addRacks();
    // Flat, matte, mostly-ambient light so the faceted faces read as a few plain tones, brightest on top.
    // The camera faces +z, so world -x is screen right: the key light comes from above and the right, as in the reference.
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#5a4652', 1.3));
    const key = new THREE.DirectionalLight('#fff0e8', 0.75); key.position.set(-3, 6, 1); this.scene.add(key);
    // The lights above leave the soldiers' camera-facing sides near black. This one shines level from the camera's side,
    // so it lights them but adds nothing to the floor (its faces point up), which keeps its tuned tone.
    const fill = new THREE.DirectionalLight('#ffe6ee', 2.4); fill.position.set(0, 0, -1); this.scene.add(fill);
    const loader = new GLTFLoader();
    void Promise.all([loader.loadAsync(modelURL), loader.loadAsync(rackURL)]).then(([ramp, rack]) => {
      if (this.disposed) return;
      for (const gltf of [ramp, rack]) gltf.scene.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const name = (mesh.material as THREE.Material).name;
        const color = COLORS[name] ?? COLORS.hull;
        mesh.material = name === 'lime'
          ? new THREE.MeshBasicMaterial({ color, toneMapped: false })
          : new THREE.MeshLambertMaterial({ color, flatShading: true, toneMapped: false });
      });
      this.root.add(ramp.scene);
      for (const group of this.racks) group.add(group === this.racks[0] ? rack.scene : rack.scene.clone());
      this.loaded = true;
    }).catch(reason => console.warn('Dropship ramp model failed to load', reason));
  }

  /** The racks' guns, from soldier-model.ts parts at the troops' scale (see RACKS). Placed by layoutRacks(). */
  private addRacks() {
    const dummy = new THREE.Object3D();
    for (const { weapon, guns } of RACKS) {
      const rack = new THREE.Group();
      const matrices: THREE.Matrix4[] = [];
      for (let k = 0; k < guns; k++) {
        setGunScale(dummy.scale, weapon, TROOP_SCALE);
        dummy.rotation.set(-Math.PI / 2 + RACK_LEAN, 0, 0); // gun +z (muzzle) up, leaning back toward the panel (+z)
        const half = 0.34 * dummy.scale.z; // the gun box runs -0.34..0.34 along its length (soldierGunGeometry)
        dummy.position.set((k - (guns - 1) / 2) * (RACK_INNER / guns), RACK_FLOOR + 0.01 + half * Math.cos(RACK_LEAN), half * Math.sin(RACK_LEAN));
        dummy.updateMatrix();
        matrices.push(dummy.matrix.clone());
      }
      const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, color?: THREE.Color) => {
        const mesh = new THREE.InstancedMesh(geometry, material, guns);
        matrices.forEach((matrix, i) => { mesh.setMatrixAt(i, matrix); if (color) mesh.setColorAt(i, color); });
        mesh.computeBoundingSphere();
        rack.add(mesh);
      };
      if (usesSniperModel(weapon)) { instanced(sniperBodyGeometry(), sniperBodyMaterial()); instanced(sniperLensGeometry(), sniperLensMaterial()); }
      else instanced(soldierGunGeometry(), soldierGunMaterial(), soldierGunColor(weapon));
      rack.position.z = RACK_Z;
      this.racks.push(rack);
      this.root.add(rack);
    }
  }

  /** Builds the squad from soldier-model.ts parts, so the soldiers look exactly as they do in battle. Placed by layoutTroops(). */
  private addTroops() {
    this.troops.scale.setScalar(TROOP_SCALE); // positions are in battle-size units: ramp metres / TROOP_SCALE
    const count = TROOP_COUNT;
    this.feetX = new Float32Array(count); this.feetZ = new Float32Array(count);
    this.omega = new Float32Array(count); this.gain = new Float32Array(count);
    this.side = new Float32Array(count); this.pitch = new Float32Array(count);
    this.sideRate = new Float32Array(count); this.pitchRate = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      // Fixed per-soldier variety (a hash of the index, so it is the same every visit).
      const hash = (n: number) => { const v = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
      this.omega[i] = 2 * Math.PI * SWAY_FREQUENCY * (1 + SWAY_VARIETY * (hash(1) * 2 - 1));
      this.gain[i] = 1 + SWAY_VARIETY * (hash(2) * 2 - 1);
    }
    const matrices = () => Array.from({ length: count }, () => new THREE.Matrix4());
    const batch = (geometry: THREE.BufferGeometry, material: THREE.Material, color?: THREE.Color, sways = true) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      if (color) for (let i = 0; i < count; i++) mesh.setColorAt(i, color);
      mesh.frustumCulled = false; // the block moves with the aspect
      if (sways) { mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.swayed.push({ mesh, base: matrices() }); }
      this.troops.add(mesh);
      return mesh;
    };
    batch(makeSoldierBody(CONFIG.soldier.radius), soldierBodyMaterial(), SOLDIER_BODY_COLORS[0]);
    const visorGeometry = soldierVisorGeometry();
    visorGeometry.setAttribute('aExpression', soldierExpressionAttribute(count));
    batch(visorGeometry, soldierVisorMaterial(), SOLDIER_VISOR_COLORS[0]);
    batch(soldierGunGeometry(), soldierGunMaterial(), soldierGunColor(WEAPON_ID.rifle));
    this.shadows = batch(soldierShadowGeometry(), soldierShadowMaterial(), undefined, false);
    this.shadows.renderOrder = 1; // stays on the floor
  }

  /**
   * The ramp x (metres) where the screen's left (ndcX -1) or right (+1) edge crosses the point at height y, depth z.
   * The camera has no yaw, so screen x is linear in ramp x at a fixed height and depth.
   */
  private edgeX(ndcX: number, y: number, z: number) {
    const a = this.edgeA.set(0, y, z).project(this.camera).x, b = this.edgeB.set(1, y, z).project(this.camera).x;
    return (ndcX - a) / (b - a);
  }

  /** Packs the squad against the screen's left edge (ramp +x: the camera looks along +z), every row whole on screen. */
  private layoutTroops() {
    const rows = Math.ceil(TROOP_COUNT / COLUMNS), radius = CONFIG.soldier.radius * TROOP_SCALE;
    const rowZ = (row: number) => FRONT_ROW_Z - row * HANGAR_SOLDIER_SPACING * TROOP_SCALE;
    let left = DECK_HALF;
    for (let row = 0; row < rows; row++) for (const y of [0, CONFIG.soldier.height * TROOP_SCALE]) left = Math.min(left, this.edgeX(-1, y, rowZ(row)));
    const firstX = (left - EDGE_MARGIN - radius) / TROOP_SCALE;
    const pose = new SoldierPose(), dummy = new THREE.Object3D(), y = CONFIG.soldier.height / 2 + 0.02;
    const [bodies, visors, guns] = this.swayed.map(entry => entry.base);
    const shadows = this.shadows!;
    for (let i = 0; i < TROOP_COUNT; i++) {
      const x = firstX - (i % COLUMNS) * COLUMN_SPACING, z = rowZ(Math.floor(i / COLUMNS)) / TROOP_SCALE;
      this.feetX[i] = x; this.feetZ[i] = z;
      dummy.position.set(x, y, z); dummy.rotation.set(0, FACING, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
      bodies[i].copy(dummy.matrix);
      pose.set(x, y, z, FACING);
      pose.visor(dummy, CONFIG.soldier.radius); dummy.scale.setScalar(1); dummy.updateMatrix(); visors[i].copy(dummy.matrix);
      pose.gun(dummy, CONFIG.soldier.radius, 0); setGunScale(dummy.scale, WEAPON_ID.rifle, 1); dummy.updateMatrix(); guns[i].copy(dummy.matrix);
      dummy.position.set(x, 0.014, z); dummy.quaternion.identity(); dummy.rotation.set(-Math.PI / 2, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
      shadows.setMatrixAt(i, dummy.matrix);
    }
    shadows.instanceMatrix.needsUpdate = true;
    for (const { mesh, base } of this.swayed) { base.forEach((matrix, i) => mesh.setMatrixAt(i, matrix)); mesh.instanceMatrix.needsUpdate = true; }
    this.side.fill(0); this.pitch.fill(0); this.sideRate.fill(0); this.pitchRate.fill(0); this.settled = true;
  }

  /** Lines the racks up against the wall from the screen's right edge (ramp -x) leftward. */
  private layoutRacks() {
    let right = -DECK_HALF;
    for (const y of [0, RACK_HEIGHT]) right = Math.max(right, this.edgeX(1, y, RACK_Z - 0.12));
    this.racks.forEach((rack, i) => {
      rack.position.x = right + EDGE_MARGIN + RACK_WIDTH / 2 + (this.racks.length - 1 - i) * (RACK_WIDTH + RACK_GAP);
    });
  }

  /** Re-aims the fixed camera to the aspect, then sways the troops with the battlefield view's movement. */
  fit(aspect: number, view: THREE.Camera, target: THREE.Vector3) {
    this.aim(aspect);
    this.sway(view, target);
  }

  /**
   * Steps the troops' lean from the battlefield camera's movement since the last frame (see SWAY_GAIN). The camera's
   * heading gives screen right and into-the-screen on the ground; the ramp camera looks along +z, so screen right is ramp
   * -x. Passengers lean against the ship's acceleration.
   */
  private sway(view: THREE.Camera, target: THREE.Vector3) {
    const now = performance.now() / 1000, dt = now - this.lastTime;
    const zoom = (view as THREE.PerspectiveCamera).zoom || 1;
    const distance = Math.max(1e-3, view.position.distanceTo(target)) / zoom;
    view.getWorldDirection(this.forward).setY(0);
    const fresh = !this.lastTime || dt <= 0 || dt > 0.25 || this.forward.lengthSq() < 1e-8;
    let accelRight = 0, accelForward = 0;
    if (!fresh) {
      this.forward.normalize();
      this.right.set(-this.forward.z, 0, this.forward.x); // forward turned a quarter clockwise seen from above: screen right
      const scale = 1 / this.lastDistance;
      const right = this.delta.subVectors(view.position, this.lastCamera).dot(this.right) * scale;
      const forward = this.delta.subVectors(target, this.lastTarget).dot(this.forward) * scale - Math.log(distance / this.lastDistance);
      if (Math.hypot(right, forward) > VIEW_JUMP) this.velocityRight = this.velocityForward = 0;
      else {
        const blend = 1 - Math.exp(-dt / VELOCITY_SMOOTH);
        const speed = Math.hypot(right, forward) / dt, cap = speed > MAX_VIEW_SPEED ? MAX_VIEW_SPEED / speed : 1;
        const velocityRight = this.velocityRight + (right / dt * cap - this.velocityRight) * blend;
        const velocityForward = this.velocityForward + (forward / dt * cap - this.velocityForward) * blend;
        accelRight = (velocityRight - this.velocityRight) / dt; accelForward = (velocityForward - this.velocityForward) / dt;
        this.velocityRight = velocityRight; this.velocityForward = velocityForward;
      }
    }
    this.lastCamera.copy(view.position); this.lastTarget.copy(target); this.lastDistance = distance; this.lastTime = now;
    if (fresh) return;
    // Lean against the push: the ship going screen right (ramp -x) tips their tops to ramp +x; going forward, back (-z).
    const pushSide = accelRight * SWAY_GAIN, pushPitch = -accelForward * SWAY_GAIN;
    if (this.settled && !pushSide && !pushPitch) return;
    // Fixed small steps keep the springs stable through a slow frame.
    const steps = Math.ceil(dt / (1 / 120)), h = dt / steps;
    let moving = false;
    for (let i = 0; i < this.side.length; i++) {
      const w = this.omega[i], k = w * w, c = 2 * SWAY_DAMPING * w, g = this.gain[i];
      let side = this.side[i], pitch = this.pitch[i], sideRate = this.sideRate[i], pitchRate = this.pitchRate[i];
      for (let n = 0; n < steps; n++) {
        sideRate += (g * pushSide - k * side - c * sideRate) * h; side += sideRate * h;
        pitchRate += (g * pushPitch - k * pitch - c * pitchRate) * h; pitch += pitchRate * h;
      }
      if (Math.abs(side) + Math.abs(pitch) > 1e-4 || Math.abs(sideRate) + Math.abs(pitchRate) > 1e-3) moving = true;
      else side = pitch = sideRate = pitchRate = 0;
      this.side[i] = side; this.pitch[i] = pitch; this.sideRate[i] = sideRate; this.pitchRate[i] = pitchRate;
      // Tilt about the feet: +pitch swings the head toward +z (about +x), +side toward +x (about -z).
      // Shown through a soft cap, so a hard stop tips them hard without tipping them over.
      this.euler.set(SWAY_MAX * Math.tanh(pitch / SWAY_MAX), 0, -SWAY_MAX * Math.tanh(side / SWAY_MAX));
      this.tilt.makeRotationFromEuler(this.euler);
      this.pivot.makeTranslation(this.feetX[i], 0, this.feetZ[i]); this.unpivot.makeTranslation(-this.feetX[i], 0, -this.feetZ[i]);
      this.tilt.premultiply(this.pivot).multiply(this.unpivot);
      for (const { mesh, base } of this.swayed) mesh.setMatrixAt(i, this.matrix.multiplyMatrices(this.tilt, base[i]));
    }
    for (const { mesh } of this.swayed) mesh.instanceMatrix.needsUpdate = true;
    this.settled = !moving;
  }

  /** Re-aims the fixed camera so the lip sits LIP_DOWN of the way down and spans lipWidth() of the viewport. */
  private aim(aspect: number) {
    if (aspect === this.aspect) return;
    this.aspect = aspect;
    const depression = Math.atan2(EYE_HEIGHT, EYE_BACK), distance = Math.hypot(EYE_HEIGHT, EYE_BACK);
    const lipNdc = 1 - 2 * LIP_DOWN; // negative: below the centre
    // Pitch and field of view depend on each other; a few rounds settle them.
    let pitch = depression, tanHalfV = 0.5;
    for (let n = 0; n < 8; n++) {
      const off = depression - pitch, depth = distance * Math.cos(off);
      const tanHalfH = LIP_HALF / (lipWidth(aspect) * depth);
      tanHalfV = tanHalfH / aspect;
      pitch = depression - Math.atan(-lipNdc * tanHalfV);
    }
    this.camera.aspect = aspect;
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tanHalfV));
    this.camera.position.set(0, EYE_HEIGHT, LIP_Z - EYE_BACK);
    this.camera.rotation.set(-pitch, Math.PI, 0, 'YXZ'); // looks toward +z (the battlefield), tipped down by pitch
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.layoutTroops();
    this.layoutRacks();
  }

  /** Whether the ramp hides the battlefield at this canvas point (CSS pixels relative to the canvas). */
  covers(x: number, y: number, width: number, height: number) {
    if (!this.loaded) return false;
    this.pointer.set(x / width * 2 - 1, 1 - y / height * 2);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return this.raycaster.intersectObject(this.root, true).length > 0;
  }

  dispose() {
    this.disposed = true;
    this.scene.traverse(object => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh as THREE.InstancedMesh).dispose?.();
      // The contact shadow owns its texture; the visor's expression atlas is shared, so it stays.
      if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (m.transparent) (m as THREE.MeshBasicMaterial).map?.dispose();
        m.dispose();
      }
    });
  }
}
