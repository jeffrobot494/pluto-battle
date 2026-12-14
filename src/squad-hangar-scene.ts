import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG, WEAPON_ID } from './config.ts';
import { JUMPJET_BIT } from './equipment.ts';
import { SoldierPose, setGunScale } from './soldier-pose.ts';
import {
  SOLDIER_BODY_COLORS, SOLDIER_VISOR_COLORS, makeRankBody, makeSoldierBody, sniperBodyGeometry, sniperBodyMaterial,
  sniperLaserGeometry, sniperLaserMaterial, sniperLaserPose, sniperLensGeometry, sniperLensMaterial, soldierBodyMaterial,
  soldierGunColor, soldierGunGeometry, soldierGunMaterial, soldierJumpjetGeometry, soldierJumpjetMaterial, soldierRankMaterial,
  soldierShadowGeometry, soldierShadowMaterial, soldierVisorGeometry, soldierVisorMaterial, usesSniperModel, soldierExpressionAttribute,
} from './soldier-model.ts';
import { hangarFrame, layoutHangar, type HangarArmy, type HangarLayout } from './squad-hangar-layout.ts';
import { VEHICLE_MODELS } from './vehicle-models.ts';
import { VEHICLE_TYPES, vehicleTypeOf } from './vehicle-types.ts';

const modelURL = new URL('./assets/squad-hangar.glb', import.meta.url).href;
const PITCH = Math.PI / 3;
const PENCIL = '<svg class="hangar-label-pencil" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 17l1-4 9.5-9.5 3 3L7 16zM12 5l3 3"/></svg>';
export class SquadHangarScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(45, 1, .1, 1600);
  layout: HangarLayout;
  readonly scene = new THREE.Scene();
  onSoldierTap?: (id: number, formation: string) => boolean;
  selectionFormation?: string;
  onRectangle?: (ids: number[]) => void;
  /** A parked truck or walker was tapped; return true when the tap was used. */
  onVehicleTap?: (id: number, formation: string) => boolean;
  /** A squad's name label (with its pencil) was tapped in squad view: the screen opens renaming. In the whole-army view a label tap only zooms in. */
  onLabelTap?: (id: string) => void;
  private selectionBox?: HTMLDivElement;
  private actors = new THREE.Group();
  private marks = new THREE.Group();
  private environmentGroup = new THREE.Group();
  private model?: THREE.Object3D;
  private bindings: { mesh: THREE.InstancedMesh; ids: number[]; matrices: THREE.Matrix4[] }[] = [];
  private positions = new Map<number, { x: number; z: number }>();
  private motion?: { start: number; from: Map<number, { x: number; z: number }> };
  private selected = new Set<number>();
  private selectionMesh?: THREE.InstancedMesh;
  focusedIndex = 0;
  viewMode: 'squad' | 'army' = 'squad';
  private overview = 0;
  private frame = 0;
  private lastTime = 0;
  private drawn = false;
  private current = { x: 0, vertical: 20 };
  private desired = { x: 0, vertical: 20 };
  private observer: ResizeObserver;
  /** Pixels at the bottom of the canvas hidden behind UI drawn over it (the desktop controls band); framing leaves them out. */
  private bottomInset = 0;
  private labels: HTMLButtonElement[] = [];
  private events = new AbortController();
  private disposed = false;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private ray = new THREE.Raycaster();
  private floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private pointer = new THREE.Vector2();

  static async open(host: HTMLElement, army: HangarArmy, change: () => void, signal: AbortSignal, view: 'squad' | 'fleet' = 'squad') {
    const made = new SquadHangarScene(host, army, change, view);
    try {
      const response = await fetch(modelURL, { signal });
      if (!response.ok) throw new Error(`Hangar asset returned ${response.status}.`);
      const gltf = await new GLTFLoader().parseAsync(await response.arrayBuffer(), '');
      if (signal.aborted) { made.disposeObject(gltf.scene); throw signal.reason; }
      made.model = gltf.scene; made.environment(gltf.scene);
      made.resize(true);
      return made;
    } catch (error) { made.dispose(); throw error; }
  }
  private constructor(private host: HTMLElement, army: HangarArmy, private change: () => void, private view: 'squad' | 'fleet') {
    this.layout = layoutHangar(army);
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor('#211b2c');
    this.renderer.domElement.setAttribute('aria-label', 'Squad hangar');
    this.renderer.domElement.tabIndex = 0;
    host.prepend(this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xd4c8f5, 0x29232b, 2));
    const key = new THREE.DirectionalLight(0xfff0d9, 2.5); key.position.set(-8, 18, 12); this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xaca4e7, .8); fill.position.set(8, 10, -5); this.scene.add(fill);
    this.scene.add(this.actors, this.marks, this.environmentGroup);
    this.soldiers(); this.vehicles(); this.formationMarks();
    this.eventsAndLabels();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize(true);
  }
  get formation() { return this.layout.formations[this.focusedIndex]; }
  focus(index: number) {
    this.focusedIndex = Math.max(0, Math.min(this.layout.formations.length - 1, index));
    this.overview = 0; this.viewMode = 'squad'; this.resize(); this.change();
  }
  wholeArmy() { this.overview = 1; this.viewMode = 'army'; this.resize(); this.change(); }
  focusId(id: string) { const index = this.layout.formations.findIndex(f => f.id === id); if (index >= 0) this.focus(index); }
  setArmy(army: HangarArmy, focusId = this.formation.id) {
    const from = new Map(this.positions);
    this.layout = layoutHangar(army);
    this.focusedIndex = Math.max(0, this.layout.formations.findIndex(f => f.id === focusId));
    this.disposeObject(this.actors); this.actors.clear(); this.bindings = []; this.selectionMesh = undefined;
    this.disposeObject(this.marks); this.marks.clear();
    this.soldiers(); this.vehicles(); this.formationMarks(); this.refreshLabels(); this.setSelection(this.selected);
    const moved = this.layout.formations.some(f => f.slots.some(s => {
      const previous = from.get(s.soldier.id); return previous && Math.hypot(previous.x - s.x, previous.z - s.z) > .001;
    }));
    this.motion = this.reduced || !moved ? undefined : { start: performance.now(), from };
    if (this.model) {
      this.environmentGroup.traverse(node => { if (node instanceof THREE.InstancedMesh) node.dispose(); });
      this.environmentGroup.clear(); this.environment(this.model);
    }
    this.resize(); this.change();
  }
  setSelection(ids: Iterable<number>) {
    this.selected = new Set(ids);
    if (this.selectionMesh) {
      this.bindings = this.bindings.filter(b => b.mesh !== this.selectionMesh);
      this.actors.remove(this.selectionMesh); this.disposeObject(this.selectionMesh);
    }
    const slots = this.layout.formations.flatMap(f => f.slots).filter(s => this.selected.has(s.soldier.id));
    this.selectionMesh = this.batch(new THREE.RingGeometry(.34, .48, 20).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ffffff', depthWrite: false }), slots.map(s => new THREE.Matrix4().makeTranslation(s.x, .055, s.z)), 'Selected soldiers', slots.map(s => s.soldier.id));
    this.setEquipmentPreview([], []);
    this.invalidate();
  }
  setEquipmentPreview(offered: number[], unfunded: number[]) {
    const mesh = this.selectionMesh, binding = this.bindings.find(b => b.mesh === mesh);
    if (!mesh || !binding) return;
    const funded = new Set(offered), missing = new Set(unfunded), color = new THREE.Color();
    binding.ids.forEach((id, i) => mesh.setColorAt(i, color.set(missing.has(id) ? '#ff8d86' : funded.has(id) ? '#b7ff7d' : '#a1ddd7')));
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.invalidate();
  }
  private animateSoldiers(time: number) {
    const t = this.motion ? Math.min(1, Math.max(0, (time - this.motion.start) / 900)) : 1;
    const progress = t * t * (3 - 2 * t), offsets = new Map<number, { x: number; z: number; bob: number }>();
    for (const slot of this.layout.formations.flatMap(f => f.slots)) {
      const from = this.motion?.from.get(slot.soldier.id) ?? slot;
      const x = THREE.MathUtils.lerp(from.x, slot.x, progress), z = THREE.MathUtils.lerp(from.z, slot.z, progress);
      const moving = Math.hypot(from.x - slot.x, from.z - slot.z) > .1;
      offsets.set(slot.soldier.id, { x: x - slot.x, z: z - slot.z, bob: moving ? Math.abs(Math.sin(time * .022 + slot.soldier.id)) * .08 * Math.sin(t * Math.PI) : 0 });
      this.positions.set(slot.soldier.id, { x, z });
    }
    const matrix = new THREE.Matrix4();
    for (const binding of this.bindings) {
      binding.ids.forEach((id, i) => {
        const offset = offsets.get(id)!;
        matrix.copy(binding.matrices[i]); matrix.elements[12] += offset.x; matrix.elements[14] += offset.z;
        if (binding.mesh.name !== 'Contact shadows' && binding.mesh.name !== 'Selected soldiers' && binding.mesh.name !== 'Squad leaders') matrix.elements[13] += offset.bob;
        binding.mesh.setMatrixAt(i, matrix);
      });
      binding.mesh.instanceMatrix.needsUpdate = true;
      binding.mesh.frustumCulled = t >= 1;
      if (t >= 1) binding.mesh.computeBoundingSphere();
    }
    if (t >= 1) this.motion = undefined;
  }
  /** The canvas keeps filling its host; formations are framed in the part above this many pixels at the bottom. */
  setBottomInset(pixels: number) {
    const inset = Math.max(0, Math.round(pixels));
    // The bottom bar changes height with its page (src/squad-hangar.ts): once the hangar is on screen, reframe with a pan.
    if (inset !== this.bottomInset) { this.bottomInset = inset; this.resize(!this.drawn); }
  }
  /** Height of the part of the canvas the camera frames: all of it, less what sits behind the bottom UI. */
  private framedHeight() { return Math.max(1, this.host.clientHeight - Math.min(this.bottomInset, this.host.clientHeight * .6)); }
  private resize(immediate = false) {
    if (this.disposed) return;
    const width = this.host.clientWidth, height = this.host.clientHeight;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    const aspect = width / this.framedHeight();
    const squad = hangarFrame(this.layout, this.formation, aspect), army = hangarFrame(this.layout, undefined, aspect);
    const minimum = this.view === 'fleet' ? 9 : 12;
    this.desired = { x: THREE.MathUtils.lerp(squad.x, army.x, this.overview), vertical: Math.max(minimum, THREE.MathUtils.lerp(squad.vertical, army.vertical, this.overview)) };
    if (immediate || this.reduced) this.current = { ...this.desired };
    this.invalidate();
  }
  private invalidate() { if (!this.frame && !this.disposed) this.frame = requestAnimationFrame(time => this.draw(time)); }
  private draw(time: number) {
    this.frame = 0; if (this.disposed) return;
    const dt = this.lastTime ? Math.min(.1, (time - this.lastTime) / 1000) : 1 / 60;
    this.lastTime = time; this.drawn = true;
    const blend = this.reduced ? 1 : 1 - Math.exp(-11 * dt);
    this.current.x += (this.desired.x - this.current.x) * blend;
    this.current.vertical += (this.desired.vertical - this.current.vertical) * blend;
    const width = this.host.clientWidth, height = Math.max(1, this.host.clientHeight), framed = this.framedHeight();
    const half = this.current.vertical / 2;
    this.camera.aspect = width / framed;
    // Frame the area above the bottom inset; the canvas below it still draws the scene, extending the same view down.
    if (framed < height) this.camera.setViewOffset(width, framed, 0, 0, width, height); else this.camera.clearViewOffset();
    // Fit the frame by moving the camera, with room for the nearer formation rows.
    const distance = half / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) + this.layout.depth * .25 + 2.5;
    const pitch = this.view === 'fleet' ? Math.PI / 4 : PITCH;
    this.camera.position.set(this.current.x, distance * Math.sin(pitch) + .5, distance * Math.cos(pitch) - 2);
    this.camera.lookAt(this.current.x, .5, -2); this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld();
    this.animateSoldiers(time);
    this.renderer.render(this.scene, this.camera);
    const point = new THREE.Vector3();
    for (const [index, label] of this.labels.entries()) {
      const f = this.layout.formations[index];
      // A walker parks in the back row, so the label floats above its canopy.
      point.set(f.x, Math.max(.3, ...f.vehicles.map(v => VEHICLE_MODELS[v.type].labelHeight)), -f.side / 2 - .8).project(this.camera);
      label.hidden = Math.abs(point.x) > 1.12 || Math.abs(point.y) > 1 || point.z > 1;
      label.style.left = `${(point.x + 1) * this.host.clientWidth / 2}px`;
      label.style.top = `${(1 - point.y) * this.host.clientHeight / 2}px`;
      label.setAttribute('aria-pressed', String(this.viewMode === 'squad' && index === this.focusedIndex));
      label.classList.toggle('overview', this.viewMode === 'army');
    }
    if (this.motion || Math.abs(this.current.x - this.desired.x) + Math.abs(this.current.vertical - this.desired.vertical) > .003) this.invalidate();
    else this.lastTime = 0;
  }
  private environment(model: THREE.Object3D) {
    model.updateMatrixWorld(true);
    // Extend past both camera frames so the overview still reads as a massive hangar.
    const width = Math.max(120, Math.ceil((this.layout.width + 48) / 12) * 12);
    const depth = Math.max(144, Math.ceil((this.layout.width * 3 + this.layout.depth) / 24) * 24);
    const positions: THREE.Matrix4[] = [];
    for (let ix = 0; ix < width / 12; ix++) for (let iz = 0; iz < depth / 24; iz++) {
      positions.push(new THREE.Matrix4().makeTranslation(-width / 2 + 6 + ix * 12, 0, -depth / 2 + 12 + iz * 24));
    }
    for (const name of ['FloorModule', 'WallModule']) {
      const root = model.getObjectByName(name);
      if (!root) throw new Error(`Hangar asset is missing ${name}.`);
      root.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        const matrices = name === 'FloorModule' ? positions : Array.from({ length: width / 12 }, (_, ix) =>
          new THREE.Matrix4().makeTranslation(-width / 2 + 6 + ix * 12, 0, 8 - this.layout.depth / 2));
        const mesh = new THREE.InstancedMesh(node.geometry, node.material, matrices.length);
        mesh.name = `Hangar ${node.name}`;
        matrices.forEach((translation, i) => mesh.setMatrixAt(i, translation.clone().multiply(node.matrixWorld)));
        mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); this.environmentGroup.add(mesh);
      });
    }
    // Asset geometry/materials are owned by the runtime batches after flattening.
  }
  private batch(geometry: THREE.BufferGeometry, material: THREE.Material, matrices: THREE.Matrix4[], name: string, ids: number[]) {
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, matrices.length)); mesh.count = matrices.length; mesh.name = name;
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix)); mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere(); this.actors.add(mesh); this.bindings.push({ mesh, ids, matrices }); return mesh;
  }
  private soldiers() {
    const slots = this.layout.formations.flatMap(f => f.slots), dummy = new THREE.Object3D(), pose = new SoldierPose();
    const ranks = new Map<number, THREE.Matrix4[]>(), visor: THREE.Matrix4[] = [], guns: THREE.Matrix4[] = [], packs: THREE.Matrix4[] = [], shadows: THREE.Matrix4[] = [];
    const rankIds = new Map<number, number[]>(), gunIds: number[] = [], packIds: number[] = [], gunTypes: number[] = [];
    const snipers: THREE.Matrix4[] = [], lasers: THREE.Matrix4[] = [], sniperIds: number[] = [], beam = new THREE.Object3D();
    for (const slot of slots) {
      const level = Math.max(1, Math.min(10, slot.soldier.level));
      dummy.position.set(slot.x, CONFIG.soldier.height / 2 + .02, slot.z); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
      const list = ranks.get(level) ?? []; list.push(dummy.matrix.clone()); ranks.set(level, list);
      const ids = rankIds.get(level) ?? []; ids.push(slot.soldier.id); rankIds.set(level, ids);
      pose.set(slot.x, CONFIG.soldier.height / 2 + .02, slot.z, 0);
      pose.visor(dummy, CONFIG.soldier.radius); dummy.scale.setScalar(1); dummy.updateMatrix(); visor.push(dummy.matrix.clone());
      const inventory = slot.soldier.inventory;
      const weapon = [WEAPON_ID.sniper, WEAPON_ID.shotgun, WEAPON_ID.rocket, WEAPON_ID.rifle].find(id => inventory & (1 << id));
      if (weapon !== undefined) {
        pose.gun(dummy, CONFIG.soldier.radius, 0); setGunScale(dummy.scale, weapon, 1); dummy.updateMatrix();
        if (usesSniperModel(weapon)) { snipers.push(dummy.matrix.clone()); lasers.push(sniperLaserPose(dummy, beam).matrix.clone()); sniperIds.push(slot.soldier.id); }
        else { guns.push(dummy.matrix.clone()); gunIds.push(slot.soldier.id); gunTypes.push(weapon); }
      }
      if (inventory & JUMPJET_BIT) { dummy.position.set(slot.x, CONFIG.soldier.height / 2 + .02, slot.z); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix(); packs.push(dummy.matrix.clone()); packIds.push(slot.soldier.id); }
      dummy.position.set(slot.x, .027, slot.z); dummy.rotation.set(-Math.PI / 2, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix(); shadows.push(dummy.matrix.clone());
    }
    // Every part comes from soldier-model.ts so the hangar matches the battlefield. The hangar shows the player team.
    const tint = (mesh: THREE.InstancedMesh, colorAt: (i: number) => THREE.Color) => {
      for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, colorAt(i));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };
    for (const [level, matrices] of ranks) {
      if (level === 1) tint(this.batch(makeSoldierBody(CONFIG.soldier.radius), soldierBodyMaterial(), matrices, 'Plutonian capsules', rankIds.get(level)!), () => SOLDIER_BODY_COLORS[0]);
      else {
        const { geometry, indexCountByLevel } = makeRankBody(CONFIG.soldier.radius); geometry.setDrawRange(0, indexCountByLevel[level]);
        this.batch(geometry, soldierRankMaterial(), matrices, `Plutonian rank ${level}`, rankIds.get(level)!);
      }
    }
    const allIds = slots.map(s => s.soldier.id);
    const visorGeometry = soldierVisorGeometry(); visorGeometry.setAttribute('aExpression', soldierExpressionAttribute(Math.max(1, visor.length)));
    tint(this.batch(visorGeometry, soldierVisorMaterial(), visor, 'Plutonian visors', allIds), () => SOLDIER_VISOR_COLORS[0]);
    tint(this.batch(soldierGunGeometry(), soldierGunMaterial(), guns, 'Plutonian weapons', gunIds), i => soldierGunColor(gunTypes[i]));
    this.batch(sniperBodyGeometry(), sniperBodyMaterial(), snipers, 'Plutonian sniper rifles', sniperIds);
    this.batch(sniperLensGeometry(), sniperLensMaterial(), snipers, 'Plutonian sniper lenses', sniperIds);
    this.batch(sniperLaserGeometry(), sniperLaserMaterial(), lasers, 'Plutonian sniper lasers', sniperIds);
    this.batch(soldierJumpjetGeometry(), soldierJumpjetMaterial(), packs, 'Plutonian jumpjets', packIds);
    this.batch(soldierShadowGeometry(), soldierShadowMaterial(), shadows, 'Contact shadows', allIds).renderOrder = 1;
    const leaders = slots.filter(s => s.leader);
    this.batch(new THREE.RingGeometry(.33, .4, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffb62e', depthWrite: false }), leaders.map(s => new THREE.Matrix4().makeTranslation(s.x, .045, s.z)), 'Squad leaders', leaders.map(s => s.soldier.id));
  }
  /** Park every kind using the same render models as battle. */
  private vehicles() {
    const parked = this.layout.formations.flatMap(f => f.vehicles);
    for (const kind of VEHICLE_TYPES) {
      const model = VEHICLE_MODELS[kind.key as keyof typeof VEHICLE_MODELS], vehicles = parked.filter(v => v.type === kind.key);
      if (!vehicles.length) continue;
      const yaw = model.hangarYaw;
      if (model.walker) { new model.walker(this.actors, vehicles.length).standing(vehicles.map(v => ({ x: v.x, z: v.z, yaw, team: 0 }))); continue; }
      const material = new THREE.MeshLambertMaterial({ vertexColors: true }), dummy = new THREE.Object3D();
      const body = vehicles.map(v => { dummy.position.set(v.x, 0, v.z); dummy.rotation.set(0, yaw, 0); dummy.updateMatrix(); return dummy.matrix.clone(); });
      this.batch(model.body!(), material, body, `Squad ${kind.key} bodies`, []);
      if (model.turret && kind.turret) {
        const gun = kind.turret, sn = Math.sin(yaw), cs = Math.cos(yaw);
        const turret = vehicles.map(v => { dummy.position.set(v.x + gun.x * cs + gun.z * sn, gun.y, v.z - gun.x * sn + gun.z * cs); dummy.updateMatrix(); return dummy.matrix.clone(); });
        this.batch(model.turret(), material.clone(), turret, `Squad ${kind.key} turrets`, []);
      }
    }
  }
  private formationMarks() {
    for (const formation of this.layout.formations) {
      const size = formation.side / 2, vertices: number[] = [], corner = .7;
      for (const x of [-1, 1]) for (const z of [-1, 1]) vertices.push(
        formation.x + x * (size - corner), .035, z * size, formation.x + x * size, .035, z * size,
        formation.x + x * size, .035, z * size, formation.x + x * size, .035, z * (size - corner));
      const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      this.marks.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: formation.unassigned ? '#8e809b' : '#b8db83', transparent: true, opacity: .65 })));
    }
  }
  private refreshLabels() {
    this.labels.forEach(label => label.remove()); this.labels = [];
    for (const [index, f] of this.layout.formations.entries()) {
      if (f.unassigned) continue;
      const label = document.createElement('button'); label.type = 'button'; label.className = 'hangar-formation-label';
      const name = document.createElement('span'); name.textContent = f.name; label.append(name);
      label.insertAdjacentHTML('beforeend', PENCIL); label.setAttribute('aria-label', `Rename ${f.name}, ${f.members} soldiers`);
      label.onclick = () => { const overview = this.viewMode === 'army'; this.focus(index); if (!overview) this.onLabelTap?.(f.id); }; label.hidden = true; this.host.append(label); this.labels.push(label);
    }
  }
  private eventsAndLabels() {
    this.refreshLabels();
    const canvas = this.renderer.domElement, options = { signal: this.events.signal };
    const box = document.createElement('div'); box.className = 'hangar-selection-box'; box.hidden = true; this.host.append(box); this.selectionBox = box;
    let down: { x: number; y: number; id: number; formation?: string } | undefined;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch: { distance: number; overview: number } | undefined;
    const span = () => { const [a, b] = [...pointers.values()]; return a && b ? Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) : 1; };
    const finishPinch = () => {
      if (!pinch) return;
      pinch = undefined; this.overview = this.overview >= .5 ? 1 : 0;
      this.viewMode = this.overview ? 'army' : 'squad'; this.resize(); this.change();
    };
    canvas.addEventListener('pointerdown', e => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); canvas.setPointerCapture(e.pointerId);
      if (pointers.size > 1) {
        down = undefined; box.hidden = true;
        if (pointers.size === 2) pinch = { distance: span(), overview: this.overview };
        else finishPinch();
        return;
      }
      if (e.isPrimary && e.button === 0) down = { x: e.clientX, y: e.clientY, id: e.pointerId, formation: this.selectionFormation };
    }, options);
    canvas.addEventListener('pointermove', e => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        e.preventDefault();
        this.overview = THREE.MathUtils.clamp(pinch.overview - Math.log2(span() / pinch.distance), 0, 1);
        this.viewMode = this.overview >= .5 ? 'army' : 'squad'; this.resize(true); this.change(); return;
      }
      if (!down?.formation || down.id !== e.pointerId || Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 9) return;
      const rect = canvas.getBoundingClientRect(); box.hidden = false;
      box.style.left = `${Math.min(down.x, e.clientX) - rect.left}px`; box.style.top = `${Math.min(down.y, e.clientY) - rect.top}px`;
      box.style.width = `${Math.abs(e.clientX - down.x)}px`; box.style.height = `${Math.abs(e.clientY - down.y)}px`;
    }, options);
    canvas.addEventListener('pointerup', e => {
      box.hidden = true; finishPinch(); pointers.delete(e.pointerId); const start = down; down = undefined; if (!start || start.id !== e.pointerId) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (start.formation && Math.hypot(dx, dy) > 9) {
        const rect = canvas.getBoundingClientRect(), point = new THREE.Vector3(), ids: number[] = [];
        for (const slot of this.layout.formations.find(f => f.id === start.formation)?.slots ?? []) {
          const position = this.positions.get(slot.soldier.id) ?? slot;
          point.set(position.x, .75, position.z).project(this.camera);
          if (point.z < -1 || point.z > 1) continue;
          const x = rect.left + (point.x + 1) * rect.width / 2, y = rect.top + (1 - point.y) * rect.height / 2;
          if (x >= Math.min(start.x, e.clientX) - 2 && x <= Math.max(start.x, e.clientX) + 2 && y >= Math.min(start.y, e.clientY) - 2 && y <= Math.max(start.y, e.clientY) + 2) ids.push(slot.soldier.id);
        }
        this.onRectangle?.(ids); return;
      }
      if (Math.abs(dx) > 35 && Math.abs(dx) > Math.abs(dy)) { this.focus(this.focusedIndex + (dx < 0 ? 1 : -1)); return; }
      if (Math.hypot(dx, dy) > 9) return;
      if (this.onSoldierTap) {
        const rect = canvas.getBoundingClientRect(), point = new THREE.Vector3();
        let nearest: { id: number; formation: string } | undefined, distance = 23;
        for (const f of this.layout.formations) for (const slot of f.slots) {
          const position = this.positions.get(slot.soldier.id) ?? slot;
          point.set(position.x, .75, position.z).project(this.camera);
          if (point.z < -1 || point.z > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1) continue;
          const d = Math.hypot(e.clientX - rect.left - (point.x + 1) * rect.width / 2, e.clientY - rect.top - (1 - point.y) * rect.height / 2);
          if (d < distance) { distance = d; nearest = { id: slot.soldier.id, formation: f.id }; }
        }
        if (nearest && this.onSoldierTap(nearest.id, nearest.formation)) return;
      }
      if (this.onVehicleTap) {
        const rect = canvas.getBoundingClientRect(), point = new THREE.Vector3();
        let nearest: { id: number; formation: string } | undefined, distance = 48;
        for (const f of this.layout.formations) for (const v of f.vehicles) {
          point.set(v.x, VEHICLE_MODELS[v.type].pickHeight, v.z).project(this.camera);
          if (point.z < -1 || point.z > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1) continue;
          const d = Math.hypot(e.clientX - rect.left - (point.x + 1) * rect.width / 2, e.clientY - rect.top - (1 - point.y) * rect.height / 2);
          if (d < distance) { distance = d; nearest = { id: v.id, formation: f.id }; }
        }
        if (nearest && this.onVehicleTap(nearest.id, nearest.formation)) return;
      }
      const rect = canvas.getBoundingClientRect(); this.pointer.set((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1);
      this.ray.setFromCamera(this.pointer, this.camera); const hit = this.ray.ray.intersectPlane(this.floor, new THREE.Vector3());
      if (hit) { const index = this.layout.formations.findIndex(f => Math.abs(hit.x - f.x) <= f.side / 2 && Math.abs(hit.z) <= f.side / 2); if (index >= 0) this.focus(index); }
    }, options);
    canvas.addEventListener('pointercancel', e => { finishPinch(); pointers.delete(e.pointerId); down = undefined; box.hidden = true; }, options);
    canvas.addEventListener('lostpointercapture', e => { if (pointers.has(e.pointerId)) { finishPinch(); pointers.delete(e.pointerId); } down = undefined; box.hidden = true; }, options);
    canvas.addEventListener('keydown', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); this.focus(this.focusedIndex + (e.key === 'ArrowRight' ? 1 : -1)); } }, options);
  }
  private disposeObject(root: THREE.Object3D) {
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    root.traverse(node => { if (node instanceof THREE.InstancedMesh) node.dispose(); if (node instanceof THREE.Mesh || node instanceof THREE.LineSegments) { geometries.add(node.geometry); [node.material].flat().forEach(m => materials.add(m)); } });
    geometries.forEach(g => g.dispose()); materials.forEach(m => { (m as THREE.MeshBasicMaterial).map?.dispose(); m.dispose(); });
  }
  dispose() {
    if (this.disposed) return; this.disposed = true; cancelAnimationFrame(this.frame); this.observer.disconnect(); this.events.abort();
    this.labels.forEach(label => label.remove()); this.selectionBox?.remove(); this.disposeObject(this.scene); this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
  }
}
