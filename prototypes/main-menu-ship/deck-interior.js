// Grey-box interior for the Deck (the front-left rim block): a wide, tall hangar hall that is a scene of its own, not
// the inside of the pod. The pod is only about 28 x 13 m, so the plan is to fly the camera in through the pod's glowing
// window and, under a flash at the glass, swap to this hall, which holds the whole army. Nobody sees the pod's real
// size from inside, so the hall can be as big as the army needs. (The fly-in itself is not built yet.)
//
// It follows the squad hangar's own dimensions (src/squad-hangar-layout.ts, src/squad-hangar-scene.ts): squads stand in
// square blocks side by side in one horizontal row along x, 0.94 m apart, 2.6 m between blocks, soldiers 1.12 m
// tall; the camera is a 45 degree lens pitched 60 degrees down, fitted so one squad fills the screen's width, with a
// wall behind. The hall runs left and right; swiping moves the camera from squad to squad. The hall is as tall as the
// highest camera needs, because a portrait screen has to be pulled well back to fit a squad across it.
//
// Local space: x along the hall (the row of squads), y up, z across (the camera is on the +z side, the back wall on -z).
// The soldiers are capsule stand-ins at the real slot positions; the real ones will be built from src/soldier-model.ts,
// as the squad hangar does.
import * as THREE from 'three';
import { CONFIG } from '../../src/config.ts';
import { hangarFrame, layoutHangar, makeHangarPreview } from '../../src/squad-hangar-layout.ts';

export const DECK = {
  soldiers: 240, // the demo army from makeHangarPreview: three squads and the unassigned rest
  fov: 45, pitch: Math.PI / 3, // the squad hangar's camera
  endMargin: 16, // floor beyond the first and last squad, m
  backGap: 9, // from the formations' back edge to the back wall, m
  entryWindow: { width: 12, height: 4 }, // in the south wall (+z, behind the camera): where the fly-in comes through; reset() puts it at the squad camera's height and x
};

// The squad hangar's camera for a view `x` along the row with `vertical` metres of floor in frame.
function hangarCamera(layout, x, vertical, spec) {
  const half = vertical / 2;
  const distance = half / Math.tan(THREE.MathUtils.degToRad(spec.fov / 2)) + layout.depth * 0.25 + 2.5;
  return { position: new THREE.Vector3(x, distance * Math.sin(spec.pitch) + 0.5, distance * Math.cos(spec.pitch) - 2), target: new THREE.Vector3(x, 0.5, -2), fov: spec.fov };
}

export function createDeckInterior(spec = DECK) {
  const layout = layoutHangar(makeHangarPreview(spec.soldiers));
  const { formations } = layout;
  // The hall: wide enough for the whole row, tall enough for the highest camera (on a narrow phone), deep enough for the
  // nearest one.
  const narrow = 0.4;
  let camHeight = 0, camZ = 0;
  for (const f of formations) {
    const c = hangarCamera(layout, f.x, Math.max(12, hangarFrame(layout, f, narrow).vertical), spec);
    camHeight = Math.max(camHeight, c.position.y); camZ = Math.max(camZ, c.position.z);
  }
  const W = layout.width + 2 * spec.endMargin, H = Math.ceil(camHeight + 6), zBack = -(layout.depth / 2 + spec.backGap), zFront = camZ + 10, D = zFront - zBack;
  const group = new THREE.Group();
  group.name = 'interior-deck-greybox';
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x3c394a, roughness: 0.8, metalness: 0.1, flatShading: true, side: THREE.BackSide });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x3c344c, roughness: 0.85, flatShading: true });
  const steel = new THREE.MeshStandardMaterial({ color: 0x3a3842, roughness: 0.75, metalness: 0.15, flatShading: true });
  const lime = new THREE.MeshStandardMaterial({ color: 0xb8ff1a, emissive: 0xb8ff1a, emissiveIntensity: 2.2, side: THREE.DoubleSide });
  const cream = new THREE.MeshBasicMaterial({ color: 0xfff4c0, toneMapped: false });
  const box = (w, h, d, x, y, z, mat = steel) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); group.add(m); return m; };

  // Shell (inside-out box), floor slab with seams every 12 m, back-wall pillars and light bars, ceiling ribs and light strips.
  const shell = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), wallMat);
  shell.position.set(0, H / 2, (zBack + zFront) / 2);
  group.add(shell);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(W, 0.2, D), floorMat);
  floor.position.set(0, -0.1, (zBack + zFront) / 2);
  group.add(floor);
  const seams = [];
  for (let x = -W / 2 + 12; x < W / 2; x += 12) seams.push(x, 0.01, zBack, x, 0.01, zFront);
  for (let z = zBack + 12; z < zFront; z += 12) seams.push(-W / 2, 0.01, z, W / 2, 0.01, z);
  const seamGeometry = new THREE.BufferGeometry();
  seamGeometry.setAttribute('position', new THREE.Float32BufferAttribute(seams, 3));
  group.add(new THREE.LineSegments(seamGeometry, new THREE.LineBasicMaterial({ color: 0x2a2038, transparent: true, opacity: 0.8 })));
  for (let x = -W / 2 + 6; x < W / 2; x += 12) {
    box(1.6, H, 1.2, x, H / 2, zBack + 0.6); // pillars along the back wall
    box(1.0, 1.0, D, x, H - 0.5, (zBack + zFront) / 2); // ceiling ribs, front to back
  }
  for (const y of [4.2, 5.4]) box(W - 4, 0.18, 0.1, 0, y, zBack + 0.06, cream); // the long light bars on the back wall
  for (const z of [zBack + 8, (zBack + zFront) / 2, zFront - 8]) box(W - 8, 0.25, 0.5, 0, H - 1.2, z, lime); // ceiling light strips

  // Windows: lime panels on the end walls, and the entry window in the south wall (behind the camera).
  const windowAt = (x, y, z, w, h, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), lime); m.position.set(x, y, z); m.rotation.y = ry; group.add(m); return m; };
  for (const y of [7, 13]) { windowAt(-W / 2 + 0.05, y, (zBack + zFront) / 2, 12, 1.4, Math.PI / 2); windowAt(W / 2 - 0.05, y, (zBack + zFront) / 2, 12, 1.4, -Math.PI / 2); }
  const ew = spec.entryWindow;
  const entryPane = windowAt(0, 9, zFront - 0.05, ew.width, ew.height, Math.PI);
  const entry = new THREE.Vector3(0, 9, zFront); // the middle of the entry window: the fly-in comes through it looking along -z

  // Formation corner marks (as in the squad hangar) and the stand-in soldiers at the real slot positions.
  const marks = [], corner = 0.7;
  for (const f of formations) {
    const size = f.side / 2;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) marks.push(f.x + sx * (size - corner), 0.02, sz * size, f.x + sx * size, 0.02, sz * size, f.x + sx * size, 0.02, sz * size, f.x + sx * size, 0.02, sz * (size - corner));
  }
  const markGeometry = new THREE.BufferGeometry();
  markGeometry.setAttribute('position', new THREE.Float32BufferAttribute(marks, 3));
  group.add(new THREE.LineSegments(markGeometry, new THREE.LineBasicMaterial({ color: 0xb8db83, transparent: true, opacity: 0.65 })));
  const { radius, height } = CONFIG.soldier;
  const slots = formations.flatMap((f) => f.slots.map((s) => ({ x: s.x, z: s.z, f })));
  const bodies = new THREE.InstancedMesh(new THREE.CapsuleGeometry(radius, height - 2 * radius, 4, 8), new THREE.MeshStandardMaterial({ roughness: 0.6, flatShading: true }), slots.length);
  const squadColours = [0x4a6a8a, 0xb07a2e, 0x8a4ab0, 0x2b2a2e].map((c) => new THREE.Color(c));
  const m4 = new THREE.Matrix4();
  slots.forEach((s, i) => { bodies.setMatrixAt(i, m4.makeTranslation(s.x, height / 2 + 0.02, s.z)); bodies.setColorAt(i, squadColours[s.f.unassigned ? 3 : formations.indexOf(s.f) % 3]); });
  group.add(bodies);

  // Lights along the hall, high under the ceiling: purple fill, a lime accent in the middle.
  const lightY = H - 3;
  for (const [i, x] of [-0.8, -0.4, 0, 0.4, 0.8].entries()) {
    const light = new THREE.PointLight(i === 2 ? 0xb8ff1a : 0xc59bff, i === 2 ? 2200 : 5500, 140, 2);
    light.position.set(x * (W / 2), lightY, (zBack + zFront) / 2 - 4);
    group.add(light);
  }
  group.visible = false;

  // The camera: eased from squad to squad (swiping), fitted as the squad hangar does.
  let index = 0, desired = { x: 0, vertical: 12 };
  const current = { x: 0, vertical: 12 };
  const retarget = (aspect) => { const f = formations[index]; desired = { x: f.x, vertical: Math.max(12, hangarFrame(layout, f, aspect).vertical) }; };
  return {
    group,
    layout,
    soldierCount: slots.length,
    size: { width: W, height: H, depth: D },
    entry,
    get index() { return index; },
    get focused() { return formations[index]; },
    // Move to a squad (clamped); returns whether it moved.
    focus(next) { const i = THREE.MathUtils.clamp(next, 0, formations.length - 1); const moved = i !== index; index = i; return moved; },
    // Snap the camera to the focused squad (on entering).
    reset(aspect) {
      retarget(aspect); Object.assign(current, desired);
      const pose = hangarCamera(layout, current.x, current.vertical, spec); // the entry window sits at this camera's height and x, so the fly-in is level
      entry.set(pose.position.x, pose.position.y, zFront); entryPane.position.set(entry.x, entry.y, zFront - 0.05);
    },
    // One frame of camera easing; returns the room camera pose.
    step(dt, aspect) {
      retarget(aspect);
      const k = 1 - Math.exp(-11 * dt);
      current.x += (desired.x - current.x) * k;
      current.vertical += (desired.vertical - current.vertical) * k;
      return hangarCamera(layout, current.x, current.vertical, spec);
    },
  };
}
