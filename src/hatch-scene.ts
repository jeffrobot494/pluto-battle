import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG, WEAPON_ID } from './config.ts';
import type { ForegroundLayer } from './renderer.ts';
import { SoldierPose, setGunScale } from './soldier-pose.ts';
import {
  SOLDIER_BODY_COLORS, SOLDIER_VISOR_COLORS, makeSoldierBody, soldierBodyMaterial, soldierExpressionAttribute, soldierGunColor,
  soldierGunGeometry, soldierGunMaterial, soldierShadowGeometry, soldierShadowMaterial, soldierVisorGeometry, soldierVisorMaterial,
  sniperBodyGeometry, sniperBodyMaterial, sniperLensGeometry, sniperLensMaterial, usesSniperModel,
} from './soldier-model.ts';

/**
 * Dev prototype (?ramp): the inside of the dropship's cargo bay, looking out of its open rear hatch at the battlefield.
 * The bay is the lower half of the portrait cargo hatch model (art/deployment/hatch-portrait/cargo-hatch-lower.glb, cut
 * at the top of the gun rack by cut-top.mjs there, so the battlefield shows above it), drawn with its own
 * materials as the renderer's foreground layer, with its own fixed camera, so the battlefield behind the opening keeps
 * its own pan and zoom.
 *
 * The model's parts do the work: the three guns in the rack on the right (its `laser`, `sniper` and `rocket` groups) are
 * the weapon selectors, and the cap of the GO pedestal on the left (`go-cap`) is the jump buzzer; it sinks while held
 * and goes dim while no jump can go (as do the header's `jump-safe` / `jump-hold` lamps, in a model that still has them).
 * A few troops aboard wait by the lip; the one at the front holds the selected weapon and runs off the lip at each jump.
 *
 * Model space (the GLB's): metres, y up, the exit toward +z, the ramp lip at z = 0 and the walking surface at y = 0.
 * Bay -x is screen right when looking out.
 */
const modelURL = new URL('../art/deployment/hatch-portrait/cargo-hatch-lower.glb', import.meta.url).href;

/**
 * Camera: the model's portrait preset (its STATE.md and viewer's Cabin view), centred in the bay looking straight out.
 * VERTICAL_FOV (degrees) holds at 390x844 and on wider screens; narrower screens keep its horizontal field of view, so the
 * pedestal and the rack at the edges stay in view.
 */
const EYE = new THREE.Vector3(0, 2.17, -5.65), TARGET = new THREE.Vector3(0, 2.29, 0);
const VERTICAL_FOV = 52, DESIGN_ASPECT = 390 / 844;
/** Lamp colours (the model viewer's): lit, and the unlit lens. */
const LAMP = { safe: 0x94d739, hold: 0xc84229, off: 0x281d24, capDim: 0x6b8348 };

/** The rack's gun groups in the model, as inventory slots. */
const RACK_GROUPS = [
  { name: 'laser', weapon: WEAPON_ID.rifle },
  { name: 'sniper', weapon: WEAPON_ID.sniper },
  { name: 'rocket', weapon: WEAPON_ID.rocket },
] as const;
/** How far (m) a gun's tap box reaches past the gun itself, so the small guns are easy to hit. */
const RACK_TAP_MARGIN = 0.05;
/** How far (m) the GO cap sinks while held. */
const CAP_TRAVEL = 0.02;

/** Troops waiting by the lip, front first (model x, z). The front one jumps next. */
const TROOP_SPOTS: readonly (readonly [number, number])[] = [[-0.3, -0.3], [0.05, -0.45], [-0.45, -0.75], [-0.1, -0.9]];
/** The troops are drawn at this fraction of battle size, to suit the bay (its sill is under 2 m wide). */
const TROOP_SCALE = 0.42;
const TROOPS = TROOP_SPOTS.length;
/** Seconds a jumper takes to run off the lip and drop out of sight, and for the queue to step up. */
const LEAVE_TIME = 0.42, STEP_UP_TIME = 0.35;

interface RackSlot { weapon: number; group: THREE.Object3D; hit: THREE.Mesh; glow: THREE.Mesh; anchor: THREE.Object3D; tinted: THREE.MeshStandardMaterial[] }

export class HatchScene implements ForegroundLayer {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.05, 40);
  /** The model: everything in it hides the battlefield (ground picks under it return null). */
  private readonly bay = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private aspect = 0;
  private loaded = false;
  private disposed = false;
  private readonly slots: RackSlot[] = [];
  private selected: number = WEAPON_ID.rifle;
  private cap?: THREE.Object3D;
  private capLime?: THREE.MeshStandardMaterial;
  private readonly lamps: { safe: THREE.MeshStandardMaterial[]; hold: THREE.MeshStandardMaterial[] } = { safe: [], hold: [] };
  private readonly capCentre = new THREE.Vector3(); private capRadius = 0;
  private pressed = false; private ready = false;

  // Troops: instanced battle parts (soldier-model.ts), one instance per waiting soldier.
  private readonly troopMeshes: { body: THREE.InstancedMesh; visor: THREE.InstancedMesh; gun: THREE.InstancedMesh; sniper: THREE.InstancedMesh; lens: THREE.InstancedMesh; shadow: THREE.InstancedMesh };
  private aboard = 0;
  /** Jumpers running off the lip: when they left (seconds). */
  private leaving: number[] = [];
  private stepUpAt = -Infinity;
  private readonly pose = new SoldierPose();
  private readonly dummy = new THREE.Object3D();
  private readonly hidden = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor() {
    this.scene.add(this.bay);
    // The model viewer's light: a sky wash, daylight in through the hatch from outside and above, and a cabin fill.
    this.scene.add(new THREE.HemisphereLight(0xf1e8ff, 0xbeb1cc, 2.5));
    const daylight = new THREE.DirectionalLight(0xffe4bf, 2.1); daylight.position.set(-2, 6, 7); this.scene.add(daylight);
    const cabin = new THREE.DirectionalLight(0xccbdff, 1.2); cabin.position.set(0.6, 2.2, -6.4); this.scene.add(cabin);
    this.troopMeshes = this.buildTroops();
    void new GLTFLoader().loadAsync(modelURL).then(gltf => {
      if (this.disposed) return;
      this.bay.add(gltf.scene);
      this.dress(gltf.scene);
      this.loaded = true;
    }).catch(reason => console.warn('Cargo hatch model failed to load', reason));
  }

  // ---- Model --------------------------------------------------------------------------------------------------------

  /** Finds the rack guns, the GO cap and the jump lamps, with materials of their own so each can light up alone. */
  private dress(model: THREE.Object3D) {
    const own = (root: THREE.Object3D, keep: (m: THREE.MeshStandardMaterial) => boolean = () => true) => {
      const materials: THREE.MeshStandardMaterial[] = [];
      root.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh || !(mesh.material instanceof THREE.MeshStandardMaterial) || !keep(mesh.material)) return;
        mesh.material = mesh.material.clone();
        materials.push(mesh.material as THREE.MeshStandardMaterial);
      });
      return materials;
    };
    model.updateMatrixWorld(true);
    for (const key of ['safe', 'hold'] as const) {
      const lamp = model.getObjectByName(`jump-${key}`);
      if (lamp) this.lamps[key] = own(lamp); // the lower-half model has none: they were above the cut
    }

    for (const { name, weapon } of RACK_GROUPS) {
      const group = model.getObjectByName(name);
      if (!group) { console.warn(`Cargo hatch model: no "${name}" gun`); continue; }
      // Each gun gets its own (non-lime) materials, so the selected one can glow.
      const tinted = own(group, m => m.name !== 'lime');
      const box = new THREE.Box3().setFromObject(group), size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
      // A lime backing just behind the gun (the guns lie across the rack, facing the camera), shown when selected.
      const glow = new THREE.Mesh(new THREE.BoxGeometry(size.x + 0.06, size.y + 0.08, 0.005),
        new THREE.MeshBasicMaterial({ color: '#8dff3c', transparent: true, opacity: 0.45, toneMapped: false, depthWrite: false }));
      glow.position.set(centre.x, centre.y, box.max.z + 0.01);
      glow.visible = false;
      // An invisible box for taps, a little larger than the gun (part of the bay, so it also blocks ground picks).
      const m = RACK_TAP_MARGIN;
      const hit = new THREE.Mesh(new THREE.BoxGeometry(size.x + 2 * m, size.y + 2 * m, size.z + 2 * m), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.copy(centre);
      const anchor = new THREE.Object3D(); anchor.position.set(box.max.x, centre.y, box.min.z);
      this.bay.add(glow, hit, anchor);
      this.slots.push({ weapon, group, hit, glow, tinted, anchor });
    }
    this.select(this.selected);

    this.cap = model.getObjectByName('go-cap');
    if (this.cap) {
      const box = new THREE.Box3().setFromObject(this.cap);
      box.getCenter(this.capCentre);
      this.capRadius = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
      // Its own lime, so the cap can dim while the buzzer is disabled.
      this.capLime = own(this.cap, m => m.name === 'lime')[0];
      this.setBuzzer(this.ready, this.pressed);
    } else console.warn('Cargo hatch model: no "go-cap"');
  }

  private buildTroops() {
    const count = TROOPS, troops = new THREE.Group();
    const make = (geometry: THREE.BufferGeometry, material: THREE.Material, color?: THREE.Color) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      if (color) for (let i = 0; i < count; i++) mesh.setColorAt(i, color);
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      troops.add(mesh);
      return mesh;
    };
    const visorGeometry = soldierVisorGeometry();
    visorGeometry.setAttribute('aExpression', soldierExpressionAttribute(count));
    const meshes = {
      body: make(makeSoldierBody(CONFIG.soldier.radius), soldierBodyMaterial(), SOLDIER_BODY_COLORS[0]),
      visor: make(visorGeometry, soldierVisorMaterial(), SOLDIER_VISOR_COLORS[0]),
      gun: make(soldierGunGeometry(), soldierGunMaterial(), soldierGunColor(WEAPON_ID.rifle)),
      sniper: make(sniperBodyGeometry(), sniperBodyMaterial()),
      lens: make(sniperLensGeometry(), sniperLensMaterial()),
      shadow: make(soldierShadowGeometry(), soldierShadowMaterial()),
    };
    meshes.shadow.renderOrder = 1;
    troops.scale.setScalar(TROOP_SCALE); // poses are in battle-size units: bay positions / TROOP_SCALE
    this.scene.add(troops);
    return meshes;
  }

  // ---- State --------------------------------------------------------------------------------------------------------

  /** Highlights the rack gun of `weapon` (an inventory slot); the front soldier carries it. */
  select(weapon: number) {
    this.selected = weapon;
    for (const slot of this.slots) {
      const on = slot.weapon === weapon;
      slot.glow.visible = on;
      for (const m of slot.tinted) { m.emissive.set(on ? '#5d9a1c' : '#000000'); m.emissiveIntensity = on ? 0.6 : 0; }
    }
  }
  /** The GO cap: lit when a jump is possible, dim otherwise; sunk while held. */
  setBuzzer(ready: boolean, pressed: boolean) {
    this.ready = ready; this.pressed = pressed;
    if (!this.cap || !this.capLime) return;
    this.cap.position.y = pressed ? -CAP_TRAVEL : 0;
    this.capLime.color.setHex(ready ? LAMP.safe : LAMP.capDim);
    this.capLime.emissiveIntensity = !ready ? 0 : pressed ? 1.8 : 1;
    for (const [key, lit] of [['safe', ready], ['hold', !ready]] as const) for (const m of this.lamps[key]) {
      m.color.setHex(lit ? LAMP[key] : LAMP.off);
      m.emissiveIntensity = lit ? 1.6 : 0;
    }
  }
  /** How many troops are aboard (up to TROOPS of them are drawn by the lip). */
  setAboard(count: number) { this.aboard = Math.max(0, count); }
  /** The front soldier runs off the lip. */
  jumped(now = performance.now() / 1000) {
    this.leaving.push(now);
    if (this.leaving.length > 4) this.leaving.shift();
    this.stepUpAt = now;
  }

  /** The rack gun under a canvas point (CSS pixels), as its weapon's inventory slot; undefined elsewhere. */
  pickWeapon(x: number, y: number, width: number, height: number) {
    this.ray(x, y, width, height);
    const hits = this.raycaster.intersectObjects(this.slots.map(slot => slot.hit), false);
    return hits.length ? this.slots.find(slot => slot.hit === hits[0].object)?.weapon : undefined;
  }
  /** Each rack gun's label anchor on the canvas (CSS pixels): under the gun's cabin-side end, against the wall. */
  rackAnchors(width: number, height: number) {
    this.aim(width / height);
    const v = new THREE.Vector3();
    return this.slots.map(slot => {
      slot.anchor.getWorldPosition(v).project(this.camera);
      return { weapon: slot.weapon, x: (v.x + 1) / 2 * width, y: (1 - v.y) / 2 * height };
    });
  }
  /** The GO cap's centre and radius on the canvas (CSS pixels), once the model is in. */
  buzzerSpot(width: number, height: number) {
    if (!this.cap) return undefined;
    this.aim(width / height);
    const centre = this.capCentre;
    const c = centre.clone().project(this.camera);
    // Behind the camera or off the screen: there is no cap to press.
    if (c.z > 1 || Math.abs(c.x) > 0.9 || Math.abs(c.y) > 0.9) return undefined;
    const e = centre.clone().setX(centre.x - this.capRadius).project(this.camera);
    return { x: (c.x + 1) / 2 * width, y: (1 - c.y) / 2 * height, radius: Math.abs(e.x - c.x) / 2 * width };
  }

  // ---- ForegroundLayer ----------------------------------------------------------------------------------------------

  fit(aspect: number) {
    this.aim(aspect);
    this.drawTroops(performance.now() / 1000);
  }

  /** Until the model is in, the whole screen counts as covered, so no tap lands through a wall that is not drawn yet. */
  covers(x: number, y: number, width: number, height: number) {
    if (!this.loaded) return true;
    this.ray(x, y, width, height);
    return this.raycaster.intersectObject(this.bay, true).length > 0;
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

  /** Poses the waiting troops: the queue steps up after each jump, and jumpers run off the lip and drop away. */
  private drawTroops(now: number) {
    const { body, visor, gun, sniper, lens, shadow } = this.troopMeshes, dummy = this.dummy, pose = this.pose, r = CONFIG.soldier.radius;
    this.leaving = this.leaving.filter(at => now - at < LEAVE_TIME);
    const shown = Math.min(TROOPS, this.aboard);
    const step = Math.min(1, (now - this.stepUpAt) / STEP_UP_TIME), ease = step * step * (3 - 2 * step);
    // Index 0..shown-1: waiting troops (moving up from the spot behind while stepping up); then the jumpers.
    const items: { x: number; y: number; z: number; weapon: number }[] = [];
    const spot = (i: number) => [TROOP_SPOTS[i][0] / TROOP_SCALE, TROOP_SPOTS[i][1] / TROOP_SCALE] as const;
    for (let i = 0; i < shown; i++) {
      const [x0, z0] = spot(i), [x1, z1] = spot(Math.min(TROOPS - 1, i + 1));
      const bob = Math.sin(now * 2.1 + i * 1.7) * 0.01;
      items.push({ x: x1 + (x0 - x1) * ease, y: bob, z: z1 + (z0 - z1) * ease, weapon: i === 0 ? this.selected : WEAPON_ID.rifle });
    }
    for (const at of this.leaving) {
      const t = (now - at) / LEAVE_TIME, [x0, z0] = spot(0), lip = 0.15 / TROOP_SCALE;
      // Run to the lip, then out and down past it.
      const z = z0 + (lip + 0.8 - z0) * t, y = z > lip ? -((z - lip) ** 2) * 6 : 0;
      items.push({ x: x0, y, z, weapon: this.selected });
    }
    let sniperCount = 0;
    for (let i = 0; i < TROOPS; i++) {
      const item = items[i];
      if (!item) {
        for (const mesh of [body, visor, gun, shadow]) mesh.setMatrixAt(i, this.hidden);
        continue;
      }
      const centre = CONFIG.soldier.height / 2 + item.y;
      dummy.position.set(item.x, centre, item.z); dummy.quaternion.identity(); dummy.scale.setScalar(1); dummy.updateMatrix();
      body.setMatrixAt(i, dummy.matrix);
      pose.set(item.x, centre, item.z, 0);
      pose.visor(dummy, r); dummy.scale.setScalar(1); dummy.updateMatrix(); visor.setMatrixAt(i, dummy.matrix);
      pose.gun(dummy, r, 0); setGunScale(dummy.scale, item.weapon, 1); dummy.updateMatrix();
      if (usesSniperModel(item.weapon)) { gun.setMatrixAt(i, this.hidden); sniper.setMatrixAt(sniperCount, dummy.matrix); lens.setMatrixAt(sniperCount++, dummy.matrix); }
      else { gun.setMatrixAt(i, dummy.matrix); gun.setColorAt(i, soldierGunColor(item.weapon)); }
      dummy.position.set(item.x, 0.012, item.z); dummy.rotation.set(-Math.PI / 2, 0, 0); dummy.scale.setScalar(item.y < -0.05 ? 0 : 1); dummy.updateMatrix();
      shadow.setMatrixAt(i, dummy.matrix);
    }
    sniper.count = lens.count = sniperCount;
    for (const mesh of [body, visor, gun, shadow, sniper, lens]) mesh.instanceMatrix.needsUpdate = true;
    if (gun.instanceColor) gun.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.disposed = true;
    const materials = new Set<THREE.Material>();
    this.scene.traverse(object => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh as THREE.InstancedMesh).dispose?.();
      if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m);
    });
    for (const m of materials) m.dispose();
  }
}
