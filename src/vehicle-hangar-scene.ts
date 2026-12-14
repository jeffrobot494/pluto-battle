import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VEHICLE_MODELS } from './vehicle-models.ts';
import { VEHICLE_TYPES, vehicleTypeOf } from './vehicle-types.ts';
import type { WalkerInstances } from './walker-model.ts';
import type { OwnedVehicle } from './owned-vehicles.ts';

/**
 * The vehicle hangar: every owned chassis parked in one of two groups, inactive on the left and active on the right,
 * each sorted into rows by vehicle type. Tapping a vehicle asks to move it to the other group; it slides across when
 * the move is accepted and shakes when it is refused. There is no other interface.
 */
const modelURL = new URL('./assets/squad-hangar.glb', import.meta.url).href;
const PITCH = Math.PI / 4, PER_ROW = 4, GAP = 3, MOVE_MS = 450, SHAKE_MS = 350;
interface Spot { x: number; z: number }
interface Kind { mesh?: THREE.InstancedMesh; turret?: THREE.InstancedMesh; walkers?: WalkerInstances; ids: number[] }

export class VehicleHangarScene {
  readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  readonly camera = new THREE.PerspectiveCamera(45, 1, .1, 1600);
  /** A vehicle was tapped. Resolve true when it moved to the other group. */
  onTap?: (id: number) => Promise<boolean>;
  private scene = new THREE.Scene();
  private actors = new THREE.Group();
  private kinds = new Map<number, Kind>();
  private fleet: OwnedVehicle[] = [];
  private spots = new Map<number, Spot>();
  private moves = new Map<number, { from: Spot; start: number }>();
  private shakes = new Map<number, number>();
  private bounds = { width: 10, depth: 10 };
  private frame = 0;
  private disposed = false;
  private events = new AbortController();
  private observer: ResizeObserver;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  static async open(host: HTMLElement, fleet: readonly OwnedVehicle[], signal: AbortSignal) {
    const made = new VehicleHangarScene(host, fleet);
    try {
      const response = await fetch(modelURL, { signal });
      if (!response.ok) throw new Error(`Hangar asset returned ${response.status}.`);
      const gltf = await new GLTFLoader().parseAsync(await response.arrayBuffer(), '');
      if (signal.aborted) throw signal.reason;
      made.environment(gltf.scene);
      made.invalidate();
      return made;
    } catch (error) { made.dispose(); throw error; }
  }

  private constructor(private host: HTMLElement, fleet: readonly OwnedVehicle[]) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor('#211b2c');
    this.renderer.domElement.setAttribute('aria-label', 'Vehicle hangar');
    host.prepend(this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xd4c8f5, 0x29232b, 2));
    const key = new THREE.DirectionalLight(0xfff0d9, 2.5); key.position.set(-8, 18, 12); this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xaca4e7, .8); fill.position.set(8, 10, -5); this.scene.add(fill);
    this.scene.add(this.actors);
    this.build(fleet);
    this.pointerEvents();
    this.observer = new ResizeObserver(() => this.invalidate());
    this.observer.observe(host);
  }

  /** Takes the fleet as it now stands; vehicles whose group changed slide to their new place. */
  setFleet(fleet: readonly OwnedVehicle[]) {
    const now = performance.now(), before = new Map(this.fleet.map(v => [v.id, !!v.active]));
    if (fleet.length !== this.fleet.length || fleet.some(v => !before.has(v.id))) { this.build(fleet); this.invalidate(); return; }
    const from = new Map([...this.spots].map(([id]) => [id, this.position(id, now)]));
    this.fleet = fleet.map(v => ({ ...v }));
    this.spots = layout(this.fleet, this.bounds);
    for (const v of this.fleet) if (before.get(v.id) !== !!v.active && !this.reduced) this.moves.set(v.id, { from: from.get(v.id)!, start: now });
    this.invalidate();
  }

  /** A refused tap: the vehicle shakes in place. */
  refuse(id: number) { if (!this.reduced) { this.shakes.set(id, performance.now()); this.invalidate(); } }

  private build(fleet: readonly OwnedVehicle[]) {
    for (const kind of this.kinds.values()) {
      kind.walkers?.dispose();
      for (const mesh of [kind.mesh, kind.turret]) if (mesh) { mesh.removeFromParent(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); mesh.dispose(); }
    }
    this.kinds.clear(); this.moves.clear(); this.shakes.clear();
    this.fleet = fleet.map(v => ({ ...v }));
    this.spots = layout(this.fleet, this.bounds);
    for (const [type, kind] of VEHICLE_TYPES.entries()) {
      const ids = this.fleet.filter(v => vehicleTypeOf(v.type) === type).map(v => v.id);
      if (!ids.length) continue;
      const model = VEHICLE_MODELS[kind.key as keyof typeof VEHICLE_MODELS], entry: Kind = { ids };
      if (model.walker) entry.walkers = new model.walker(this.actors, ids.length);
      else {
        const material = new THREE.MeshLambertMaterial({ vertexColors: true });
        entry.mesh = new THREE.InstancedMesh(model.body!(), material, ids.length); this.actors.add(entry.mesh);
        if (model.turret && kind.turret) { entry.turret = new THREE.InstancedMesh(model.turret(), material.clone(), ids.length); this.actors.add(entry.turret); }
        for (const mesh of [entry.mesh, entry.turret]) if (mesh) mesh.frustumCulled = false;
      }
      this.kinds.set(type, entry);
    }
  }

  /** Where a vehicle stands at `time`, partway through its slide if it is moving. */
  private position(id: number, time: number): Spot {
    const to = this.spots.get(id)!, move = this.moves.get(id);
    let x = to.x, z = to.z;
    if (move) {
      const t = Math.min(1, (time - move.start) / MOVE_MS), k = t * t * (3 - 2 * t);
      x = THREE.MathUtils.lerp(move.from.x, to.x, k); z = THREE.MathUtils.lerp(move.from.z, to.z, k);
      if (t >= 1) this.moves.delete(id);
    }
    const shake = this.shakes.get(id);
    if (shake !== undefined) {
      const t = (time - shake) / SHAKE_MS;
      if (t >= 1) this.shakes.delete(id); else x += Math.sin(t * Math.PI * 6) * .18 * (1 - t);
    }
    return { x, z };
  }

  private invalidate() { if (!this.frame && !this.disposed) this.frame = requestAnimationFrame(time => this.draw(time)); }
  private draw(time: number) {
    this.frame = 0; if (this.disposed) return;
    const width = this.host.clientWidth, height = this.host.clientHeight;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // Fit both groups: their width across the screen, their depth foreshortened by the camera's pitch.
    const span = this.bounds.width + 3, deep = this.bounds.depth + 3;
    const vertical = Math.max(8, span / this.camera.aspect, deep * Math.sin(PITCH) + 3);
    const distance = vertical / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) + deep * .3;
    this.camera.position.set(0, distance * Math.sin(PITCH), distance * Math.cos(PITCH));
    this.camera.lookAt(0, 0, 0); this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld();
    const dummy = new THREE.Object3D(), dim = new THREE.Color('#8f8a99'), lit = new THREE.Color('#ffffff');
    const active = new Map(this.fleet.map(v => [v.id, !!v.active]));
    for (const [type, kind] of this.kinds) {
      const model = VEHICLE_MODELS[VEHICLE_TYPES[type].key as keyof typeof VEHICLE_MODELS], yaw = model.hangarYaw;
      const places = kind.ids.map(id => this.position(id, time));
      if (kind.walkers) { kind.walkers.standing(places.map(p => ({ ...p, yaw, team: 0 }))); continue; }
      const gun = VEHICLE_TYPES[type].turret, sn = Math.sin(yaw), cs = Math.cos(yaw);
      places.forEach((p, i) => {
        dummy.position.set(p.x, 0, p.z); dummy.rotation.set(0, yaw, 0); dummy.updateMatrix();
        kind.mesh!.setMatrixAt(i, dummy.matrix); kind.mesh!.setColorAt(i, active.get(kind.ids[i]) ? lit : dim);
        if (kind.turret && gun) {
          dummy.position.set(p.x + gun.x * cs + gun.z * sn, gun.y, p.z - gun.x * sn + gun.z * cs); dummy.updateMatrix();
          kind.turret.setMatrixAt(i, dummy.matrix); kind.turret.setColorAt(i, active.get(kind.ids[i]) ? lit : dim);
        }
      });
      for (const mesh of [kind.mesh, kind.turret]) if (mesh) { mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; }
    }
    this.renderer.render(this.scene, this.camera);
    if (this.moves.size || this.shakes.size) this.invalidate();
  }

  private environment(model: THREE.Object3D) {
    model.updateMatrixWorld(true);
    const floor: THREE.Matrix4[] = [];
    for (let ix = 0; ix < 12; ix++) for (let iz = 0; iz < 6; iz++) floor.push(new THREE.Matrix4().makeTranslation(-66 + ix * 12, 0, -60 + iz * 24));
    const walls = Array.from({ length: 12 }, (_, ix) => new THREE.Matrix4().makeTranslation(-66 + ix * 12, 0, -this.bounds.depth / 2 - 6));
    for (const [name, places] of [['FloorModule', floor], ['WallModule', walls]] as const) {
      const root = model.getObjectByName(name);
      if (!root) throw new Error(`Hangar asset is missing ${name}.`);
      root.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        const mesh = new THREE.InstancedMesh(node.geometry, node.material, places.length);
        places.forEach((at, i) => mesh.setMatrixAt(i, at.clone().multiply(node.matrixWorld)));
        mesh.computeBoundingSphere(); this.scene.add(mesh);
      });
    }
  }

  private pointerEvents() {
    const canvas = this.renderer.domElement, options = { signal: this.events.signal };
    let down: { x: number; y: number; id: number } | undefined;
    canvas.addEventListener('pointerdown', e => { if (e.isPrimary && e.button === 0) down = { x: e.clientX, y: e.clientY, id: e.pointerId }; }, options);
    canvas.addEventListener('pointerup', e => {
      const start = down; down = undefined;
      if (!start || start.id !== e.pointerId || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) return;
      const id = this.pick(e.clientX, e.clientY);
      if (id !== undefined && this.onTap && !this.moves.has(id)) void this.onTap(id).then(moved => { if (!moved) this.refuse(id); });
    }, options);
    canvas.addEventListener('pointercancel', () => { down = undefined; }, options);
  }
  private pick(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect(), point = new THREE.Vector3(), now = performance.now();
    let nearest: number | undefined, best = 64;
    for (const v of this.fleet) {
      const p = this.position(v.id, now);
      point.set(p.x, VEHICLE_MODELS[v.type].pickHeight, p.z).project(this.camera);
      if (point.z < -1 || point.z > 1) continue;
      const d = Math.hypot(clientX - rect.left - (point.x + 1) * rect.width / 2, clientY - rect.top - (1 - point.y) * rect.height / 2);
      if (d < best) { best = d; nearest = v.id; }
    }
    return nearest;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true; cancelAnimationFrame(this.frame); this.observer.disconnect(); this.events.abort();
    for (const kind of this.kinds.values()) kind.walkers?.dispose();
    this.scene.traverse(node => { if (node instanceof THREE.Mesh) { node.geometry.dispose(); [node.material].flat().forEach(m => m.dispose()); if (node instanceof THREE.InstancedMesh) node.dispose(); } });
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
  }
}

/**
 * Inactive vehicles on the left, active on the right. Each group has one row per vehicle type (more when a type has
 * over PER_ROW vehicles), tallest at the back. Both groups use the same width, so the view stays balanced.
 */
function layout(fleet: readonly OwnedVehicle[], bounds: { width: number; depth: number }) {
  const cell = (type: number) => VEHICLE_TYPES[type].reach * 2 + 1;
  const sides = [false, true].map(active => {
    const rows: { type: number; ids: number[] }[] = [];
    // Tallest types park at the back, so nothing hides behind them from the camera.
    const order = [...VEHICLE_TYPES.keys()].sort((a, b) => VEHICLE_MODELS[VEHICLE_TYPES[b].key as keyof typeof VEHICLE_MODELS].labelHeight - VEHICLE_MODELS[VEHICLE_TYPES[a].key as keyof typeof VEHICLE_MODELS].labelHeight);
    for (const type of order) {
      const ids = fleet.filter(v => !!v.active === active && vehicleTypeOf(v.type) === type).map(v => v.id).sort((a, b) => a - b);
      for (let n = 0; n < ids.length; n += PER_ROW) rows.push({ type, ids: ids.slice(n, n + PER_ROW) });
    }
    return rows;
  });
  // The groups are sized for every vehicle of a type at once, so a group never changes size as vehicles move.
  const widest = Math.max(4, ...VEHICLE_TYPES.map((_, type) => Math.min(PER_ROW, fleet.filter(v => vehicleTypeOf(v.type) === type).length) * cell(type)));
  const depthOf = (rows: { type: number }[]) => rows.reduce((total, row) => total + cell(row.type), 0);
  const deepest = Math.max(4, ...VEHICLE_TYPES.map((_, type) => Math.ceil(fleet.filter(v => vehicleTypeOf(v.type) === type).length / PER_ROW) * cell(type)), depthOf(sides[0]), depthOf(sides[1]));
  bounds.width = widest * 2 + GAP; bounds.depth = deepest;
  const spots = new Map<number, Spot>();
  sides.forEach((rows, side) => {
    const centre = (side ? 1 : -1) * (GAP + widest) / 2;
    let z = -depthOf(rows) / 2;
    for (const row of rows) {
      const size = cell(row.type);
      row.ids.forEach((id, i) => spots.set(id, { x: centre + (i - (row.ids.length - 1) / 2) * size, z: z + size / 2 }));
      z += size;
    }
  });
  return spots;
}
