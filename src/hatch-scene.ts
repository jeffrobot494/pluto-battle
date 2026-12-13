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
 * The bay is the cargo hatch model (art/deployment/hatch/cargo-hatch.glb, built to the approved concept
 * art/deployment/deploy-concept.png). It is drawn as the renderer's foreground layer, with its own fixed camera, so the
 * battlefield behind the opening keeps its own pan and zoom.
 *
 * The model's parts do the work: the three guns on the right-wall rack (its `laser`, `sniper` and `rocket` groups) are
 * the weapon selectors, and the cap of the GO pedestal on the left (`go-cap`) is the jump buzzer; it sinks while held.
 * A few troops aboard wait by the lip on the rack side; the one at the front holds the selected weapon and runs off the
 * lip at each jump.
 *
 * Model space (the GLB's): metres, y up, the exit toward +z, the ramp lip at z = 0 and the walking surface at y = 0.
 * Bay -x is screen right when looking out.
 */
const modelURL = new URL('../art/deployment/hatch/cargo-hatch.glb', import.meta.url).href;

/** Colours by the model's material names, read off the concept: plum-charcoal hull, amber hazard, lime lamps. */
const COLORS: Record<string, string> = {
  hull: '#6a4c66', plate: '#7a5873', metal: '#4e4054', dark: '#2a2030', canopy: '#5a4258', bronze: '#d6952e', red: '#9a2a2a', lime: '#c8ff4a',
};

/**
 * Camera: it stands at the left corner of the ramp's outer lip and turns right, looking across the opening and down at the
 * battlefield, with the gun rack on the far (right) wall in view. The GO pedestal is behind it, so the buzzer is drawn on
 * screen instead (hatch-deploy.ts) while the cap is out of view. Chosen by screenshot for a portrait phone (390x844) and
 * a wide screen (1280x800); aspects in between blend the two. Eye in model space; yaw (degrees right of straight out) and
 * pitch (degrees, down negative); `hfov` is the horizontal field of view (degrees), with the vertical one kept within
 * MIN/MAX_VERTICAL_FOV.
 */
const PORTRAIT = { aspect: 390 / 844, eye: new THREE.Vector3(2.2, 1.8, -0.3), yaw: 86, pitch: -26, hfov: 90 };
const WIDE = { aspect: 1.6, eye: new THREE.Vector3(2.2, 1.8, -0.3), yaw: 62, pitch: -20, hfov: 100 };
const MIN_VERTICAL_FOV = 50, MAX_VERTICAL_FOV = 110;

/** The rack's gun groups in the model, as inventory slots. */
const RACK_GROUPS = [
  { name: 'laser', weapon: WEAPON_ID.rifle },
  { name: 'sniper', weapon: WEAPON_ID.sniper },
  { name: 'rocket', weapon: WEAPON_ID.rocket },
] as const;
/** How far (m) a gun's tap box reaches past the gun itself, so the small guns are easy to hit. */
const RACK_TAP_MARGIN = 0.1;
/** How far (m) the GO cap sinks while held. */
const CAP_TRAVEL = 0.045;

/** Troops waiting by the lip, front first (model x, z). The front one jumps next. */
const TROOP_SPOTS: readonly (readonly [number, number])[] = [[-1.3, -0.15], [-1.85, -0.12], [-1.55, -0.45], [-2.1, -0.4]];
const TROOPS = TROOP_SPOTS.length;
/** Seconds a jumper takes to run off the lip and drop out of sight, and for the queue to step up. */
const LEAVE_TIME = 0.42, STEP_UP_TIME = 0.35;

interface RackSlot { weapon: number; group: THREE.Object3D; hit: THREE.Mesh; glow: THREE.Mesh; anchor: THREE.Object3D; tinted: THREE.MeshLambertMaterial[] }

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
  private capLime?: THREE.MeshBasicMaterial;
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
    // Flat, matte light so the faceted faces read as a few plain tones: daylight in through the hatch from outside and
    // above, a fill from the cabin behind the camera so the troops' backs are not black, and a soft sky/ground wash.
    this.scene.add(new THREE.HemisphereLight('#ffe9f2', '#4a3040', 1.6));
    const sun = new THREE.DirectionalLight('#fff0e2', 1.5); sun.position.set(-1.5, 3, 6); this.scene.add(sun);
    const fill = new THREE.DirectionalLight('#ffd6e6', 1.1); fill.position.set(0.5, 1.5, -4); this.scene.add(fill);
    this.troopMeshes = this.buildTroops();
    void new GLTFLoader().loadAsync(modelURL).then(gltf => {
      if (this.disposed) return;
      this.bay.add(gltf.scene);
      this.dress(gltf.scene);
      this.loaded = true;
    }).catch(reason => console.warn('Cargo hatch model failed to load', reason));
  }

  // ---- Model --------------------------------------------------------------------------------------------------------

  /** Swaps the model's materials for flat game ones, and finds the rack guns and the GO cap. */
  private dress(model: THREE.Object3D) {
    const shared = new Map<string, THREE.Material>();
    const material = (name: string) => {
      let m = shared.get(name);
      if (!m) {
        const color = COLORS[name] ?? COLORS.hull;
        m = name === 'lime' ? new THREE.MeshBasicMaterial({ color, toneMapped: false }) : new THREE.MeshLambertMaterial({ color, flatShading: true, toneMapped: false });
        shared.set(name, m);
      }
      return m;
    };
    model.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) mesh.material = material((mesh.material as THREE.Material).name);
    });
    model.updateMatrixWorld(true);

    for (const { name, weapon } of RACK_GROUPS) {
      const group = model.getObjectByName(name);
      if (!group) { console.warn(`Cargo hatch model: no "${name}" gun`); continue; }
      // Each gun gets its own (non-lime) materials, so the selected one can glow.
      const tinted: THREE.MeshLambertMaterial[] = [];
      group.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh || !(mesh.material instanceof THREE.MeshLambertMaterial)) return;
        mesh.material = mesh.material.clone();
        tinted.push(mesh.material as THREE.MeshLambertMaterial);
      });
      const box = new THREE.Box3().setFromObject(group), size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
      // A lime backing just behind the gun (toward the wall), shown when selected.
      const glow = new THREE.Mesh(new THREE.BoxGeometry(0.01, size.y + 0.12, size.z + 0.16),
        new THREE.MeshBasicMaterial({ color: '#8dff3c', transparent: true, opacity: 0.4, toneMapped: false, depthWrite: false }));
      glow.position.set(box.min.x - 0.01, centre.y, centre.z);
      glow.visible = false;
      // An invisible box for taps, a little larger than the gun (part of the bay, so it also blocks ground picks).
      const m = RACK_TAP_MARGIN;
      const hit = new THREE.Mesh(new THREE.BoxGeometry(size.x + 2 * m, size.y + 2 * m, size.z + 2 * m), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.copy(centre);
      const anchor = new THREE.Object3D(); anchor.position.set(box.min.x, box.min.y, box.min.z - 0.05);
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
      this.capLime = new THREE.MeshBasicMaterial({ color: COLORS.lime, toneMapped: false });
      this.cap.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh && mesh.material instanceof THREE.MeshBasicMaterial) mesh.material = this.capLime!;
      });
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
      for (const m of slot.tinted) m.emissive.set(on ? '#3d6b12' : '#000000');
    }
  }
  /** The GO cap: lit when a jump is possible, dim otherwise; sunk while held. */
  setBuzzer(ready: boolean, pressed: boolean) {
    this.ready = ready; this.pressed = pressed;
    if (!this.cap || !this.capLime) return;
    this.cap.position.y = pressed ? -CAP_TRAVEL : 0;
    this.capLime.color.set(!ready ? '#4f5f2a' : pressed ? '#f0ffc8' : COLORS.lime);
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
    const t = THREE.MathUtils.clamp((aspect - PORTRAIT.aspect) / (WIDE.aspect - PORTRAIT.aspect), 0, 1);
    const hfov = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(PORTRAIT.hfov, WIDE.hfov, t));
    const vertical = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hfov / 2) / aspect)), MIN_VERTICAL_FOV, MAX_VERTICAL_FOV);
    this.camera.fov = vertical; this.camera.aspect = aspect;
    this.camera.position.lerpVectors(PORTRAIT.eye, WIDE.eye, t);
    const yaw = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(PORTRAIT.yaw, WIDE.yaw, t));
    const pitch = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(PORTRAIT.pitch, WIDE.pitch, t));
    // Turning right (toward the rack) is toward -x: the camera looks along +z, which puts -x on screen right.
    const look = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    this.camera.lookAt(look.add(this.camera.position));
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
    for (let i = 0; i < shown; i++) {
      const [x0, z0] = TROOP_SPOTS[i], [x1, z1] = TROOP_SPOTS[Math.min(TROOPS - 1, i + 1)];
      const bob = Math.sin(now * 2.1 + i * 1.7) * 0.01;
      items.push({ x: x1 + (x0 - x1) * ease, y: bob, z: z1 + (z0 - z1) * ease, weapon: i === 0 ? this.selected : WEAPON_ID.rifle });
    }
    for (const at of this.leaving) {
      const t = (now - at) / LEAVE_TIME, [x0, z0] = TROOP_SPOTS[0];
      // Run to the lip, then out and down past it.
      const z = z0 + (0.7 - z0) * t, y = z > 0.15 ? -((z - 0.15) ** 2) * 6 : 0;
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
