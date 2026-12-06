// Room view for the main-menu prototype: what happens when the player taps a room and "goes inside" it.
// main.js owns the camera and the state; this file holds the pieces that don't depend on its internals:
// the timeline, the room-camera fit, the finished C&C interior materials and lighting
// and the HTML overlay (Back and the room's menus).
import * as THREE from 'three';

// One progress value p runs 0 (outside, ship overview) .. 1 (inside the room). Entering drives it up, Back drives it
// down, so leaving is the same timeline in reverse, and a tap mid-way simply reverses from wherever it is.
export const ROOM_SECONDS = 1.4; // 0 -> 1
// The windows overlap on purpose: the camera move (turn, travel and zoom together) and the roof are one continuous motion, not steps.
export const WINDOWS = {
  outline: [0.0, 0.15], // the section outlines fade out
  roof: [0.2, 0.55], // the roof lifts off and dissolves (about 0.5 s), while the camera is already on its way
  lights: [0.3, 0.75], // interior lights come up
  camera: [0.0, 1.0], // one move: the camera turns, travels and zooms to the room camera together, the whole way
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

// Finished room GLB is already in ship coordinates (cc-assemble2.mjs, deck=17.6).
// Preserve crew vertex colours and the map's planet colours; only architectural materials are recoloured.
export function createModelInterior(group) {
  group.name = 'command-control-interior';
  const glows = [];
  group.traverse(o => {
    if (!o.isMesh) return;
    const m = o.material;
    m.flatShading = true;
    if (m.name === 'holo') {
      o.material = new THREE.MeshBasicMaterial({ name: 'holo', color: 0xb8ff1a,
        transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending,
        depthWrite: false, side: THREE.DoubleSide });
      return;
    }
    const palette = { hull: 0x3a3040, dark: 0x1a1220, bronze: 0xd77a1a };
    if (palette[m.name] !== undefined) {
      m.color.set(palette[m.name]); m.roughness = 0.7; m.metalness = 0;
    }
    if (m.name === 'lime') {
      m.color.set(0); m.emissive.set(0xb8ff1a); m.emissiveIntensity = 1;
      m.toneMapped = false;
    }
    if (m.emissive?.getHex()) glows.push({ material: m, intensity: m.emissiveIntensity });
    m.needsUpdate = true;
  });
  const fill = new THREE.PointLight(0xe8daff, 0, 40, 2);
  fill.position.set(0, 30, 24); group.add(fill);
  const roomKey = new THREE.DirectionalLight(0xffffff, 0);
  roomKey.position.set(4, 35, 28); roomKey.target.position.set(0, 22.7, 24);
  group.add(roomKey, roomKey.target);
  return {
    group,
    update(lightP) {
      group.visible = lightP > 0;
      fill.intensity = 180 * lightP;
      roomKey.intensity = 1.6 * lightP;
      for (const {material, intensity} of glows) material.emissiveIntensity = intensity * lightP;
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
