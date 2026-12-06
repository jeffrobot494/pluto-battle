// Room view for the main-menu prototype: what happens when the player taps a room and "goes inside" it.
// main.js owns the camera and the state; this file holds the pieces that don't depend on its internals:
// the timeline, the room-camera fit, a grey-box interior (a stand-in until art/rooms/<key>/interior.glb exists)
// and the HTML overlay (Back and the room's menus).
import * as THREE from 'three';

// One progress value p runs 0 (outside, ship overview) .. 1 (inside the room). Entering drives it up, Back drives it
// down, so leaving is the same timeline in reverse, and a tap mid-way simply reverses from wherever it is.
export const ROOM_SECONDS = 1.4; // 0 -> 1
// The windows overlap on purpose: the zoom, the roof and the camera swing are one continuous motion, not steps.
export const WINDOWS = {
  zoom: [0.0, 0.55], // the ship-level zoom onto the room (the existing section zoom), finishing while the camera is still moving
  outline: [0.0, 0.15], // the section outlines fade out
  roof: [0.2, 0.55], // the roof lifts off and dissolves (about 0.5 s), while the camera is already on its way
  lights: [0.3, 0.75], // interior lights come up
  camera: [0.0, 1.0], // the camera swings round to the room camera, the whole way
  overlay: [0.8, 1.0], // Back and the room's menus fade in as it arrives
};
export const smooth = (x) => x * x * (3 - 2 * x);
export const windowOf = (p, [a, b]) => smooth(THREE.MathUtils.clamp((p - a) / (b - a), 0, 1));

// The room camera, in model space. The room is seen from one end, turned 90 degrees from the ship's front, so its
// long axis (24 m across the ship) runs up the portrait screen and its 14 m depth runs across it. `side` +1 looks
// along +X (the front windows are on the screen's right), -1 along -X (on the left). The camera looks down at `pitch`
// degrees (89 by default: almost straight down, so the room fills the screen) and is pulled back until the room's floor and wall tops fit the `rect` of the screen (NDC), which leaves
// room above for the top bar and below for the room's menus.
export function fitRoomCamera(spec, { fov, aspect, side = 1, pitch = 89, rect = { x0: -0.94, x1: 0.94, y0: -0.7, y1: 0.8 } }) {
  const [cx, cz] = spec.centre;
  const corners = [];
  for (const [y, [w, d]] of [[spec.floorY, spec.floor], [spec.topY, spec.top]]) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) corners.push(new THREE.Vector3(cx + sx * w / 2, y, cz + sz * d / 2));
  }
  const p = THREE.MathUtils.degToRad(pitch);
  const dir = new THREE.Vector3(side * Math.cos(p), -Math.sin(p), 0);
  const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, dir).normalize();
  const tanV = Math.tan(THREE.MathUtils.degToRad(fov) / 2);
  const look = new THREE.Vector3(cx, (spec.floorY + spec.topY) / 2, cz);
  const v = new THREE.Vector3();
  let D = 60;
  for (let it = 0; it < 60; it++) {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const c of corners) {
      v.copy(c).sub(look);
      const z = D + v.dot(dir);
      const nx = v.dot(right) / (z * tanV * aspect), ny = v.dot(up) / (z * tanV);
      x0 = Math.min(x0, nx); x1 = Math.max(x1, nx); y0 = Math.min(y0, ny); y1 = Math.max(y1, ny);
    }
    D *= Math.max((x1 - x0) / (rect.x1 - rect.x0), (y1 - y0) / (rect.y1 - rect.y0));
    look.addScaledVector(right, ((x0 + x1) / 2 - (rect.x0 + rect.x1) / 2) * D * tanV * aspect);
    look.addScaledVector(up, ((y0 + y1) / 2 - (rect.y0 + rect.y1) / 2) * D * tanV);
  }
  return { target: look, position: look.clone().addScaledVector(dir, -D), distance: D };
}

// A grey-box interior, in model space: floor, floor lines, a projector base with a few hologram rings, consoles along
// the windows, a commander's dais at the front and two lights. Only for judging the transition and the framing.
// The real interior (art/rooms/<key>/interior.glb) replaces it; it should name its camera `cam_room`.
export function createGreyBox(spec) {
  const group = new THREE.Group();
  group.name = 'interior-greybox';
  const [cx, cz] = spec.centre, [fw, fd] = spec.floor;
  group.position.set(cx, spec.floorY, cz);
  const charcoal = new THREE.MeshStandardMaterial({ color: 0x2b2a2e, roughness: 0.7, metalness: 0.15, flatShading: true });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x18141c, roughness: 0.9, flatShading: true });
  const amber = new THREE.MeshStandardMaterial({ color: 0xb07a2e, emissive: 0x2a1203, roughness: 0.55, metalness: 0.25, flatShading: true });
  const lime = new THREE.MeshStandardMaterial({ color: 0xb8ff1a, emissive: 0xb8ff1a, emissiveIntensity: 2.2, flatShading: true });
  const box = (w, h, d, x, z, mat = charcoal, y = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y + h / 2 + 0.05, z);
    group.add(m);
    return m;
  };
  const floor = new THREE.Mesh(new THREE.BoxGeometry(fw, 0.1, fd), floorMat);
  floor.position.y = 0.0;
  group.add(floor);
  // Floor lines every 2 m.
  const lines = [];
  for (let x = -Math.floor(fw / 4) * 2; x <= fw / 2; x += 2) lines.push(x, 0.07, -fd / 2, x, 0.07, fd / 2);
  for (let z = -Math.floor(fd / 4) * 2; z <= fd / 2; z += 2) lines.push(-fw / 2, 0.07, z, fw / 2, 0.07, z);
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  group.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x395460, transparent: true, opacity: 0.45 })));
  // Consoles along the front windows (z +), both side windows (x +-), and the solid back wall (z -).
  for (const x of [-7.5, -3.8, 3.8, 7.5]) box(3.0, 1.1, 1.2, x, fd / 2 - 1.1);
  for (const sx of [-1, 1]) for (const z of [-3.2, 0.2, 3.4]) box(1.2, 1.1, 2.8, sx * (fw / 2 - 1.0), z);
  for (const x of [-5, 0, 5]) box(3.6, 1.7, 1.0, x, -fd / 2 + 0.9);
  box(5.2, 0.4, 2.4, 0, fd / 2 - 2.9, amber); // the commander's dais at the front
  box(1.2, 1.0, 1.0, 0, fd / 2 - 2.9, charcoal, 0.4); // the commander's chair
  // Hologram: a heavy projector base, with rings above it.
  const cyl = (r0, r1, h, y, mat) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, 24), mat); m.position.set(0, y + h / 2 + 0.05, -0.6); group.add(m); return m; };
  cyl(3.2, 3.6, 0.9, 0, charcoal);
  cyl(2.6, 2.6, 0.12, 0.9, lime);
  const holo = new THREE.Group();
  holo.position.set(0, 3.2, -0.6);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xb8ff1a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  for (const r of [0.9, 1.6, 2.3, 3.0, 3.7]) holo.add(new THREE.Mesh(new THREE.RingGeometry(r - 0.03, r + 0.03, 64), ringMat).rotateX(-Math.PI / 2));
  holo.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 1), new THREE.MeshBasicMaterial({ color: 0xffe08a, toneMapped: false })));
  for (const [r, a, s] of [[1.6, 0.6, 0.18], [2.3, 2.4, 0.26], [3.0, 4.1, 0.22], [3.7, 5.3, 0.3]]) {
    const planet = new THREE.Mesh(new THREE.IcosahedronGeometry(s, 1), new THREE.MeshBasicMaterial({ color: 0xb8ff1a, toneMapped: false }));
    planet.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
    holo.add(planet);
  }
  group.add(holo);
  const purple = new THREE.PointLight(0xb070ff, 0, 60, 2); purple.position.set(0, 3.4, 0);
  const green = new THREE.PointLight(0xb8ff1a, 0, 30, 2); green.position.set(0, 3.2, -0.6);
  group.add(purple, green);
  return {
    group,
    // lightP 0..1: the interior lights fade in; the interior is hidden altogether until they start.
    update(lightP) {
      group.visible = lightP > 0;
      purple.intensity = 700 * lightP;
      green.intensity = 60 * lightP;
    },
  };
}

// The HTML overlay: Back, the room's name and its menus. It sits over the canvas, inside #screen, using the
// src/mission.css tokens (panel #14242e, edge #395460, accent #a1ddd7, text #eaf0f3).
export function createRoomOverlay(screenEl, { onBack }) {
  const root = document.createElement('div');
  root.id = 'room-ui';
  root.hidden = true;
  root.innerHTML = `
    <div class="room-bar"><button type="button" id="room-back" aria-label="Back to the ship">‹ Back</button><div id="room-title"></div></div>
    <div class="room-menu" id="room-menu"></div>`;
  screenEl.appendChild(root);
  const title = root.querySelector('#room-title'), menu = root.querySelector('#room-menu');
  root.querySelector('#room-back').addEventListener('click', () => onBack());
  return {
    // items: [{ label, onTap }]; with none, a placeholder strip marks where the room's menus go.
    setRoom(label, items = []) {
      title.textContent = label;
      menu.replaceChildren();
      if (!items.length) { const d = document.createElement('div'); d.className = 'room-placeholder'; d.textContent = 'Room menus go here'; menu.append(d); }
      for (const item of items) { const b = document.createElement('button'); b.type = 'button'; b.textContent = item.label; b.addEventListener('click', item.onTap); menu.append(b); }
    },
    // p is the room progress: the overlay fades in at the end and only takes taps once fully in.
    setProgress(p) {
      const a = windowOf(p, WINDOWS.overlay);
      root.hidden = a <= 0;
      root.style.opacity = String(a);
      root.style.setProperty('--room-ui-events', a >= 0.999 ? 'auto' : 'none'); // the buttons only; the canvas keeps its taps
    },
  };
}
