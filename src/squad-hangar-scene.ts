import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG, TEAM_COLORS, WEAPON_ID } from './config.ts';
import { JUMPJET_BIT } from './equipment.ts';
import { makeRankBody, makeSoldierBody } from './rank-armor.ts';
import { SoldierPose, setGunScale } from './soldier-pose.ts';
import { jumpjetGeometry } from './flight-models.ts';
import { hangarFrame, layoutHangar, type HangarArmy, type HangarLayout } from './squad-hangar-layout.ts';

const modelURL = new URL('./assets/squad-hangar.glb', import.meta.url).href;
const PITCH = Math.PI / 3;
export class SquadHangarScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(45, 1, .1, 1600);
  readonly layout: HangarLayout;
  readonly scene = new THREE.Scene();
  focusedIndex = 0;
  viewMode: 'squad' | 'army' = 'squad';
  private frame = 0;
  private lastTime = 0;
  private current = { x: 0, vertical: 20 };
  private desired = { x: 0, vertical: 20 };
  private observer: ResizeObserver;
  private labels: HTMLButtonElement[] = [];
  private events = new AbortController();
  private disposed = false;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private ray = new THREE.Raycaster();
  private floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private pointer = new THREE.Vector2();

  static async open(host: HTMLElement, army: HangarArmy, change: () => void, signal: AbortSignal) {
    const made = new SquadHangarScene(host, army, change);
    try {
      const response = await fetch(modelURL, { signal });
      if (!response.ok) throw new Error(`Hangar asset returned ${response.status}.`);
      const gltf = await new GLTFLoader().parseAsync(await response.arrayBuffer(), '');
      if (signal.aborted) { made.disposeObject(gltf.scene); throw signal.reason; }
      made.environment(gltf.scene);
      made.resize(true);
      return made;
    } catch (error) { made.dispose(); throw error; }
  }
  private constructor(private host: HTMLElement, army: HangarArmy, private change: () => void) {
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
    this.soldiers(); this.formationMarks();
    this.eventsAndLabels();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize(true);
  }
  get formation() { return this.layout.formations[this.focusedIndex]; }
  focus(index: number) {
    this.focusedIndex = Math.max(0, Math.min(this.layout.formations.length - 1, index));
    this.viewMode = 'squad'; this.resize(); this.change();
  }
  wholeArmy() { this.viewMode = 'army'; this.resize(); this.change(); }
  private resize(immediate = false) {
    if (this.disposed) return;
    const width = this.host.clientWidth, height = this.host.clientHeight;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    const frame = hangarFrame(this.layout, this.viewMode === 'squad' ? this.formation : undefined, width / height);
    this.desired = { x: frame.x, vertical: Math.max(12, frame.vertical) };
    if (immediate || this.reduced) this.current = { ...this.desired };
    this.invalidate();
  }
  private invalidate() { if (!this.frame && !this.disposed) this.frame = requestAnimationFrame(time => this.draw(time)); }
  private draw(time: number) {
    this.frame = 0; if (this.disposed) return;
    const dt = this.lastTime ? Math.min(.1, (time - this.lastTime) / 1000) : 1 / 60;
    this.lastTime = time;
    const blend = this.reduced ? 1 : 1 - Math.exp(-11 * dt);
    this.current.x += (this.desired.x - this.current.x) * blend;
    this.current.vertical += (this.desired.vertical - this.current.vertical) * blend;
    const aspect = this.host.clientWidth / Math.max(1, this.host.clientHeight), half = this.current.vertical / 2;
    this.camera.aspect = aspect;
    // Fit the frame by moving the camera, with room for the nearer formation rows.
    const distance = half / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) + this.layout.depth * .25 + 2.5;
    this.camera.position.set(this.current.x, distance * Math.sin(PITCH) + .5, distance * Math.cos(PITCH) - 2);
    this.camera.lookAt(this.current.x, .5, -2); this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld();
    this.renderer.render(this.scene, this.camera);
    const point = new THREE.Vector3();
    for (const [index, label] of this.labels.entries()) {
      const f = this.layout.formations[index];
      point.set(f.x, .3, -f.side / 2 - .8).project(this.camera);
      label.hidden = Math.abs(point.x) > 1.12 || Math.abs(point.y) > 1 || point.z > 1;
      label.style.left = `${(point.x + 1) * this.host.clientWidth / 2}px`;
      label.style.top = `${(1 - point.y) * this.host.clientHeight / 2}px`;
      label.setAttribute('aria-pressed', String(this.viewMode === 'squad' && index === this.focusedIndex));
    }
    if (Math.abs(this.current.x - this.desired.x) + Math.abs(this.current.vertical - this.desired.vertical) > .003) this.invalidate();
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
        mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); this.scene.add(mesh);
      });
    }
    // Asset geometry/materials are owned by the runtime batches after flattening.
  }
  private batch(geometry: THREE.BufferGeometry, material: THREE.Material, matrices: THREE.Matrix4[], name: string) {
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, matrices.length)); mesh.count = matrices.length; mesh.name = name;
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix)); mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere(); this.scene.add(mesh); return mesh;
  }
  private soldiers() {
    const slots = this.layout.formations.flatMap(f => f.slots), dummy = new THREE.Object3D(), pose = new SoldierPose();
    const ranks = new Map<number, THREE.Matrix4[]>(), visor: THREE.Matrix4[] = [], guns: THREE.Matrix4[] = [], packs: THREE.Matrix4[] = [], shadows: THREE.Matrix4[] = [];
    for (const slot of slots) {
      const level = Math.max(1, Math.min(10, slot.soldier.level));
      dummy.position.set(slot.x, CONFIG.soldier.height / 2 + .02, slot.z); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
      const list = ranks.get(level) ?? []; list.push(dummy.matrix.clone()); ranks.set(level, list);
      pose.set(slot.x, CONFIG.soldier.height / 2 + .02, slot.z, 0);
      pose.visor(dummy, CONFIG.soldier.radius); dummy.scale.setScalar(1); dummy.updateMatrix(); visor.push(dummy.matrix.clone());
      const inventory = slot.soldier.inventory;
      const weapon = [WEAPON_ID.sniper, WEAPON_ID.shotgun, WEAPON_ID.rocket, WEAPON_ID.rifle].find(id => inventory & (1 << id));
      if (weapon !== undefined) { pose.gun(dummy, CONFIG.soldier.radius, 0); setGunScale(dummy.scale, weapon, 1); dummy.updateMatrix(); guns.push(dummy.matrix.clone()); }
      if (inventory & JUMPJET_BIT) { dummy.position.set(slot.x, CONFIG.soldier.height / 2 + .02, slot.z); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix(); packs.push(dummy.matrix.clone()); }
      dummy.position.set(slot.x, .027, slot.z); dummy.rotation.set(-Math.PI / 2, 0, 0); dummy.scale.set(1, .75, 1); dummy.updateMatrix(); shadows.push(dummy.matrix.clone());
    }
    for (const [level, matrices] of ranks) {
      if (level === 1) this.batch(makeSoldierBody(CONFIG.soldier.radius), new THREE.MeshLambertMaterial({ color: '#20242b' }), matrices, 'Plutonian capsules');
      else {
        const { geometry, indexCountByLevel } = makeRankBody(CONFIG.soldier.radius); geometry.setDrawRange(0, indexCountByLevel[level]);
        this.batch(geometry, new THREE.MeshLambertMaterial({ vertexColors: true }), matrices, `Plutonian rank ${level}`);
      }
    }
    this.batch(new THREE.BoxGeometry(.25, .055, .045), new THREE.MeshBasicMaterial({ color: TEAM_COLORS[0], toneMapped: false }), visor, 'Plutonian visors');
    this.batch(new THREE.BoxGeometry(.11, .13, .68), new THREE.MeshLambertMaterial({ color: '#28292c' }), guns, 'Plutonian weapons');
    this.batch(jumpjetGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), packs, 'Plutonian jumpjets');
    this.batch(new THREE.CircleGeometry(.43, 16), new THREE.MeshBasicMaterial({ color: '#150f20', transparent: true, opacity: .25, depthWrite: false }), shadows, 'Contact shadows');
  }
  private formationMarks() {
    for (const formation of this.layout.formations) {
      const size = formation.side / 2, vertices: number[] = [], corner = .7;
      for (const x of [-1, 1]) for (const z of [-1, 1]) vertices.push(
        formation.x + x * (size - corner), .035, z * size, formation.x + x * size, .035, z * size,
        formation.x + x * size, .035, z * size, formation.x + x * size, .035, z * (size - corner));
      const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      this.scene.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: formation.unassigned ? '#8e809b' : '#b8db83', transparent: true, opacity: .65 })));
    }
  }
  private eventsAndLabels() {
    for (const [index, f] of this.layout.formations.entries()) {
      const label = document.createElement('button'); label.type = 'button'; label.className = 'hangar-formation-label';
      label.textContent = f.name; label.setAttribute('aria-label', `${f.name}, ${f.slots.length} soldiers`);
      label.onclick = () => this.focus(index); label.hidden = true; this.host.append(label); this.labels.push(label);
    }
    const canvas = this.renderer.domElement, options = { signal: this.events.signal };
    let down: { x: number; y: number; id: number } | undefined;
    const pointers = new Set<number>();
    canvas.addEventListener('pointerdown', e => { pointers.add(e.pointerId); if (pointers.size > 1) { down = undefined; return; } if (e.isPrimary && e.button === 0) { down = { x: e.clientX, y: e.clientY, id: e.pointerId }; canvas.setPointerCapture(e.pointerId); } }, options);
    canvas.addEventListener('pointerup', e => {
      pointers.delete(e.pointerId); const start = down; down = undefined; if (!start || start.id !== e.pointerId) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (Math.abs(dx) > 35 && Math.abs(dx) > Math.abs(dy)) { this.focus(this.focusedIndex + (dx < 0 ? 1 : -1)); return; }
      if (Math.hypot(dx, dy) > 9) return;
      const rect = canvas.getBoundingClientRect(); this.pointer.set((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1);
      this.ray.setFromCamera(this.pointer, this.camera); const hit = this.ray.ray.intersectPlane(this.floor, new THREE.Vector3());
      if (hit) { const index = this.layout.formations.findIndex(f => Math.abs(hit.x - f.x) <= f.side / 2 && Math.abs(hit.z) <= f.side / 2); if (index >= 0) this.focus(index); }
    }, options);
    canvas.addEventListener('pointercancel', e => { pointers.delete(e.pointerId); down = undefined; }, options);
    canvas.addEventListener('keydown', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); this.focus(this.focusedIndex + (e.key === 'ArrowRight' ? 1 : -1)); } }, options);
  }
  private disposeObject(root: THREE.Object3D) {
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    root.traverse(node => { if (node instanceof THREE.InstancedMesh) node.dispose(); if (node instanceof THREE.Mesh || node instanceof THREE.LineSegments) { geometries.add(node.geometry); [node.material].flat().forEach(m => materials.add(m)); } });
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
  }
  dispose() {
    if (this.disposed) return; this.disposed = true; cancelAnimationFrame(this.frame); this.observer.disconnect(); this.events.abort();
    this.labels.forEach(label => label.remove()); this.disposeObject(this.scene); this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
  }
}
