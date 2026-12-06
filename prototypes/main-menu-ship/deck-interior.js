// Grey-box interior for the Deck (the front-left rim block): a long, high hall that is a scene of its own, not the
// inside of the pod. The pod is about 28 x 13 m; this hall is 60 m long, so the camera can fly in through the pod's
// glowing window and arrive somewhere bigger than the ship model could hold. Only the window crossing is seen
// from both sides, and a flash hides the swap (not built yet), so nobody can check the scale.
//
// Local space: x across the hall, y up, z along it. The hall is 12 m wide, like the pod, and its long axis runs up
// the portrait screen from the room camera at the south end. The entry window is in the east wall (+x).
// Everything here is a stand-in: boxes for the hall, capsules for soldiers (the real ones will be built from
// src/soldier-model.ts, as the squad hangar does).
import * as THREE from 'three';

export const DECK = {
  width: 12, length: 60, height: 14,
  columns: 4, columnSpacing: 3, rows: 18, rowSpacing: 2.6, filled: 0.62, // the formation grid: slots for soldiers
  entryWindow: { z: -14, y: 3.2, width: 10, height: 1.8 }, // in the +x wall: where the fly-in comes through
  camera: { pitch: 58, height: 13.2, endInset: 2 }, // the room camera: just under the ceiling, near the south end, looking north and down
};

// The room camera in the hall's local space, for a screen aspect (width / height). Its vertical FOV is worked out so
// the hall's full width fits across the screen at the point the camera looks at.
export function deckCameraPose(spec, aspect) {
  const { pitch, height, endInset } = spec.camera, p = THREE.MathUtils.degToRad(pitch);
  const position = new THREE.Vector3(0, height, -spec.length / 2 + endInset);
  const target = new THREE.Vector3(0, 0, position.z + height / Math.tan(p));
  const slant = position.distanceTo(target);
  const halfTanH = (spec.width / 2) / slant;
  const fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(halfTanH / aspect)), 50, 95);
  return { position, target, fov };
}

export function createDeckInterior(spec = DECK) {
  const group = new THREE.Group();
  group.name = 'interior-deck-greybox';
  const { width: W, length: L, height: H } = spec;
  const charcoal = new THREE.MeshStandardMaterial({ color: 0x2b2a2e, roughness: 0.75, metalness: 0.15, flatShading: true, side: THREE.DoubleSide });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x2a2630, roughness: 0.9, flatShading: true });
  const lime = new THREE.MeshStandardMaterial({ color: 0xb8ff1a, emissive: 0xb8ff1a, emissiveIntensity: 2.2, side: THREE.DoubleSide });
  const amber = new THREE.LineBasicMaterial({ color: 0xb07a2e, transparent: true, opacity: 0.7 });

  // The hall: one inside-out box for the floor, walls and ceiling, with a darker floor slab and ribs under the ceiling.
  const shell = new THREE.Mesh(new THREE.BoxGeometry(W, H, L), new THREE.MeshStandardMaterial({ color: 0x38363f, roughness: 0.8, metalness: 0.1, flatShading: true, side: THREE.BackSide }));
  shell.position.y = H / 2;
  group.add(shell);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(W, 0.2, L), floorMat);
  floor.position.y = 0.1;
  group.add(floor);
  for (let z = -L / 2 + 5; z < L / 2; z += 10) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(W, 0.7, 0.6), charcoal); // ceiling ribs
    rib.position.set(0, H - 0.35, z);
    group.add(rib);
    for (const sx of [-1, 1]) { // pillars against both long walls
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.9, H, 0.9), charcoal);
      pillar.position.set(sx * (W / 2 - 0.45), H / 2, z);
      group.add(pillar);
    }
  }
  // A lime light strip down the middle of the ceiling.
  const strip = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, L - 6), lime);
  strip.position.set(0, H - 0.75, 0);
  group.add(strip);

  // Windows: lime panels set into both long walls. The +x one at the entry window's place is where the fly-in comes through.
  const windowAt = (x, y, z, w, h) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), lime);
    m.position.set(x, y, z);
    m.rotation.y = x > 0 ? -Math.PI / 2 : Math.PI / 2; // facing into the hall
    group.add(m);
  };
  const ew = spec.entryWindow;
  windowAt(W / 2 - 0.05, ew.y, ew.z, ew.width, ew.height);
  for (const z of [-24, 4, 14, 24]) windowAt(W / 2 - 0.05, 4.2, z, 6, 1.2);
  for (const z of [-22, -10, 2, 14, 26]) windowAt(-W / 2 + 0.05, 4.2, z, 6, 1.2);

  // The formation grid: a slot marker per soldier, floor lines, lime squad dividers every six rows.
  const slots = [];
  const x0 = -((spec.columns - 1) * spec.columnSpacing) / 2, z0 = -L / 2 + 5;
  for (let r = 0; r < spec.rows; r++) for (let c = 0; c < spec.columns; c++) slots.push(new THREE.Vector3(x0 + c * spec.columnSpacing, 0.2, z0 + r * spec.rowSpacing));
  const lines = [], hs = 0.55;
  for (const s of slots) lines.push(s.x - hs, 0.215, s.z - hs, s.x + hs, 0.215, s.z - hs, s.x + hs, 0.215, s.z - hs, s.x + hs, 0.215, s.z + hs,
    s.x + hs, 0.215, s.z + hs, s.x - hs, 0.215, s.z + hs, s.x - hs, 0.215, s.z + hs, s.x - hs, 0.215, s.z - hs);
  const slotGeometry = new THREE.BufferGeometry();
  slotGeometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  group.add(new THREE.LineSegments(slotGeometry, amber));
  for (let r = 6; r < spec.rows; r += 6) {
    const divider = new THREE.Mesh(new THREE.BoxGeometry(W - 1.2, 0.02, 0.12), lime);
    divider.position.set(0, 0.215, z0 + (r - 0.5) * spec.rowSpacing);
    group.add(divider);
  }

  // Placeholder soldiers: capsules 1.7 m tall in three squad colours, in a deterministic scatter of the slots.
  let seed = 7;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const filled = slots.filter(() => rand() < spec.filled);
  const squadColours = [new THREE.Color(0x4a6a8a), new THREE.Color(0xb07a2e), new THREE.Color(0x8a4ab0)];
  const soldiers = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.34, 1.0, 4, 8), new THREE.MeshStandardMaterial({ roughness: 0.6, flatShading: true }), filled.length);
  const m4 = new THREE.Matrix4();
  filled.forEach((s, i) => {
    soldiers.setMatrixAt(i, m4.makeTranslation(s.x, s.y + 0.85, s.z));
    soldiers.setColorAt(i, squadColours[Math.min(2, Math.floor((s.z - z0 + 0.1) / (6 * spec.rowSpacing)))]);
  });
  group.add(soldiers);

  // Lights under the ceiling along the hall (a purple fill, one lime accent), since the ship's own lights are dimmed inside.
  const lights = [];
  for (const [z, color, power] of [[-22, 0xc59bff, 900], [-6, 0xc59bff, 900], [10, 0xc59bff, 900], [24, 0xb8ff1a, 500]]) {
    const light = new THREE.PointLight(color, power, 60, 2);
    light.position.set(0, H - 1.6, z);
    group.add(light);
    lights.push(light);
  }
  group.visible = false;
  return {
    group,
    spec,
    soldierCount: filled.length,
    slotCount: slots.length,
    pose: (aspect) => deckCameraPose(spec, aspect),
  };
}
