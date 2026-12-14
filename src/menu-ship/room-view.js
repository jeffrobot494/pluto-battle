// Room view for the main-menu prototype: what happens when the player taps a room and "goes inside" it.
// main.js owns the camera and the state; this file holds the pieces that don't depend on its internals:
// the timeline, the room-camera fit, the finished C&C interior materials and lighting
// and the HTML overlay (Back and the room's menus).
import * as THREE from 'three';
import { createTicker, TICKER_RING } from './room-ticker.js';
import { createButtonPanels } from './room-buttons.js';
import { createRoomCrew } from './room-crew.js';
import { createMapLife } from './map-life.js';
import { createHoloMap } from './holo-map.js';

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

// One continuous curve from where the camera is to the room camera, with no pauses: all three axes move from the first frame,
// each on its own overlapping smooth window. Across the ship it arrives over the room (0 to 0.75), staying above the hull
// (it first rises to `clearanceY` if it is lower), and it drops through the open roof at the end (0.6 to 1), when it is
// already almost over the room. progress is the already-eased 0..1 of the camera window.
const ENTRY = { across: [0, 0.75], rise: [0, 0.3], drop: [0.6, 1] };
export function roomEntryPosition(start, end, progress, clearanceY, out = new THREE.Vector3()) {
  const across = windowOf(progress, ENTRY.across), drop = windowOf(progress, ENTRY.drop);
  const high = THREE.MathUtils.lerp(start.y, Math.max(start.y, clearanceY), windowOf(progress, ENTRY.rise));
  return out.set(
    THREE.MathUtils.lerp(start.x, end.x, across),
    THREE.MathUtils.lerp(high, end.y, drop),
    THREE.MathUtils.lerp(start.z, end.z, across),
  );
}

// Eye-height orbit around the map, in ship glTF coordinates. The map/projector centre is
// Forma (0,-24.41), floor 22.7. Zoom stays outside the map and is limited by the room geometry at each orbit angle.
export const MAP_CAMERA = { x: 0, z: 24.41, radius: 5.3, minRadius: 4.1, maxRadius: 10, eyeHeight: 4.5, lookHeight: 2.05, fov: 70 };
export function mapRoomCamera(spec, azimuth, lookHeight = MAP_CAMERA.lookHeight, radius = MAP_CAMERA.radius) {
  const target = new THREE.Vector3(MAP_CAMERA.x, spec.floorY + lookHeight, MAP_CAMERA.z);
  const position = new THREE.Vector3(
    MAP_CAMERA.x + Math.sin(azimuth) * radius,
    spec.floorY + MAP_CAMERA.eyeHeight,
    MAP_CAMERA.z + Math.cos(azimuth) * radius,
  );
  return { target, position };
}


// Hologram look for the solar-system map's sun and planets: a scrolling lime scan bar, fine scanlines that crawl
// upward, a lime fresnel rim, random flicker dips and an occasional horizontal glitch slice. Everything is driven by one
// shared clock; with prefers-reduced-motion the motion stops and only the static rim and scanlines remain.
const HOLO_BODY = /^ccmp_(p\d|sun|beard|eyes)/;
const holoUniforms = { uHoloT: { value: 0 }, uHoloMotion: { value: 1 } };
const reduceMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
export function holoPatch(mat, k = 1) { // k scales the glow (the sun's face needs less or it washes out)
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, holoUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uHoloT; uniform float uHoloMotion; varying vec3 vHoloW;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vec4 holoW = modelMatrix * vec4(transformed, 1.0);
float holoStep = floor(uHoloT * 8.0);
float holoG = step(0.965, fract(sin(holoStep * 91.17) * 437.58)) * uHoloMotion;
float holoBand = step(0.0, sin(holoW.y * 11.0 + holoStep * 3.1));
transformed.x += holoG * holoBand * 0.04 * sin(holoW.y * 70.0 + uHoloT * 50.0);
vHoloW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uHoloT; uniform float uHoloMotion; varying vec3 vHoloW;
float holoHash(float n) { return fract(sin(n * 127.1) * 43758.5453); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float t = uHoloT * uHoloMotion;
  float lines = 0.5 + 0.5 * sin(vHoloW.y * 260.0 - t * 5.0);
  float sweep = pow(max(0.0, 1.0 - abs(fract(vHoloW.y * 0.55 - t * 0.28) - 0.5) * 2.0), 7.0);
  float fres = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 2.2);
  float fl = (1.0 - 0.45 * step(0.93, holoHash(floor(t * 14.0)))) * (0.93 + 0.07 * sin(t * 37.0));
  diffuseColor.rgb *= mix(1.0, 0.72 + 0.28 * lines, ${Math.min(1, k * 1.5).toFixed(2)}) * fl;
  totalEmissiveRadiance = totalEmissiveRadiance * fl + vec3(0.72, 1.0, 0.10) * (fres * 0.9 + sweep * 0.7 + 0.08 * lines) * ${k.toFixed(2)};
}`);
  };
  mat.customProgramCacheKey = () => 'pluto-holo-body-' + k;
  mat.needsUpdate = true;
  return mat;
}

// Finished room GLB is already in ship coordinates (cc-assemble2.mjs, deck=17.6).
// Preserve crew vertex colours and the map's planet colours; only architectural materials are recoloured.
// The room's own lights, at intensity 0 until it opens. Give them to createModelInterior, parented outside the room and
// visible from the start: the number of lights is compiled into every lit shader, so lights that only appear with the
// room would recompile every shader in view the first time it is drawn (and compile() can't pre-build the clipped shell).
export function createRoomLights() {
  const group = new THREE.Group();
  group.name = 'command-control-lights';
  const fill = new THREE.PointLight(0xe8daff, 0, 40, 2);
  fill.position.set(0, 30, 24);
  const roomKey = new THREE.DirectionalLight(0xffffff, 0);
  roomKey.position.set(4, 35, 28); roomKey.target.position.set(0, 22.7, 24);
  group.add(fill, roomKey, roomKey.target);
  return { group, fill, roomKey };
}

export function createModelInterior(group, exteriorScene, replacedMeshes = new Set(), lights = null) {
  group.name = 'command-control-interior';
  const glows = [];
  let holoMeshes = 0;
  // Static collision meshes in ship coordinates: exclude the map/projector, which are protected
  // by minRadius. Five radial rays approximate a 0.25 m head volume, plus a 0.4 m stand-off.
  group.updateMatrixWorld(true);
  const obstacles = [];
  group.traverse(o => {
    if (!o.isMesh) return;
    for (let parent = o; parent; parent = parent.parent) {
      if (parent.name === 'map' || parent.name === 'projector') return;
    }
    if (o.material.transparent) return;
    const collider = new THREE.Mesh(o.geometry, o.material);
    collider.matrixWorld.copy(o.matrixWorld);
    obstacles.push(collider);
  });
  if (exteriorScene) {
    exteriorScene.updateWorldMatrix(true, true);
    const rootInverse = exteriorScene.matrixWorld.clone().invert();
    exteriorScene.traverse(o => {
      if (!o.isMesh || replacedMeshes.has(o) || o.material.transparent || ['plume', 'plumecore'].includes(o.material.name)) return;
      const collider = new THREE.Mesh(o.geometry, o.material);
      collider.matrixWorld.multiplyMatrices(rootInverse, o.matrixWorld);
      obstacles.push(collider);
    });
  }
  // Patrolling soldiers are added after the colliders are collected, so they never push the camera about.
  const crew = createRoomCrew(group);
  const collisionRay = new THREE.Raycaster(), rayOrigin = new THREE.Vector3(), rayDir = new THREE.Vector3();
  // Meshes exported without normals (the crew bodies and visors) are flat-shaded by GLTFLoader from screen derivatives,
  // which go non-finite at some angles; bloom then spreads the NaN pixel into a flashing black box. Bake flat normals.
  const withNormals = new Map(); // shared geometry (the patrols reuse the crew's) is converted once
  group.traverse(o => {
    if (!o.isMesh || o.geometry.attributes.normal) return;
    let g = withNormals.get(o.geometry);
    if (!g) {
      g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
      g.computeVertexNormals(); // non-indexed: one face normal per triangle, the same flat look
      withNormals.set(o.geometry, g);
    }
    o.geometry = g;
    o.material.flatShading = false;
    o.material.needsUpdate = true;
  });
  group.traverse(o => {
    if (!o.isMesh) return;
    let m = o.material;
    // Keep the model's baked normals. Screen derivatives on its thin edges can
    // feed non-finite colors into bloom as the entry camera sweeps past them.
    if (HOLO_BODY.test(o.name)) { m = o.material = holoPatch(m.clone(), /^ccmp_(sun|beard|eyes)/.test(o.name) ? 0.3 : 1); holoMeshes++; }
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
  // The map's sun faces the camera and scowls; it and the planets bob (after the holo materials are in place).
  const mapLife = createMapLife(group);
  // The table is the game's map: the authored projections serve as campaign destinations (holo-map.js).
  const holoMap = createHoloMap(group, { holoPatch });
  // The ticker ring on the floor round the projector base.
  const projector = group.getObjectByName('projector');
  const box = new THREE.Box3();
  if (projector) box.setFromObject(projector); else box.set(new THREE.Vector3(MAP_CAMERA.x, 22.71, MAP_CAMERA.z), new THREE.Vector3(MAP_CAMERA.x, 23.6, MAP_CAMERA.z));
  const ticker = createTicker([(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2], box.min.y + TICKER_RING.height);
  group.add(ticker.group);
  // Seven holographic button panes over the long orange plates on the projector's shoulder band.
  const buttons = createButtonPanels([(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2], box.min.y);
  group.add(buttons.group);
  buttons.group.visible = false; // game build: no in-world holographic menus yet (the 2D menu replaces them)
  if (!lights) group.add((lights = createRoomLights()).group);
  const { fill, roomKey } = lights;
  return {
    group,
    get holoMeshes() { return holoMeshes; },
    get buttons() { return buttons.count; },
    get walkers() { return crew.walkers; },
    get ticker() { return { name: ticker.name, repeats: ticker.repeats }; },
    setTicker(name, immediate) { ticker.setText(name, immediate); },
    maxCameraRadius(azimuth, floorY) {
      rayDir.set(Math.sin(azimuth), 0, Math.cos(azimuth));
      let limit = MAP_CAMERA.maxRadius;
      const start = 3.3;
      for (const [side, height] of [[0, 0], [-0.25, 0], [0.25, 0], [0, -0.25], [0, 0.25]]) {
        rayOrigin.set(MAP_CAMERA.x + Math.cos(azimuth) * side,
          floorY + MAP_CAMERA.eyeHeight + height, MAP_CAMERA.z - Math.sin(azimuth) * side).addScaledVector(rayDir, start);
        collisionRay.set(rayOrigin, rayDir);
        collisionRay.far = MAP_CAMERA.maxRadius - start + 0.4;
        const hit = collisionRay.intersectObjects(obstacles, false)[0];
        if (hit) limit = Math.min(limit, start + hit.distance - 0.4);
      }
      return Math.max(MAP_CAMERA.minRadius, limit);
    },
    get mapLife() { return mapLife; },
    get holoMap() { return holoMap; },
    // camera and dt drive the map's sun and planets; without a camera the sun keeps its authored gaze.
    update(lightP, camera = null, dt = 0) {
      group.visible = lightP > 0;
      holoUniforms.uHoloT.value = (performance.now() / 1000) % 4000;
      holoUniforms.uHoloMotion.value = reduceMotion?.matches ? 0 : 1;
      ticker.update(lightP);
      if (lightP > 0) crew.update(!reduceMotion?.matches);
      if (lightP > 0) mapLife.update(camera, dt, !reduceMotion?.matches);
      if (lightP > 0 && camera) holoMap?.update(camera, dt, !reduceMotion?.matches, performance.now() / 1000);
      buttons.update(lightP);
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
    // items: [{ label, onTap }]; with none, the bottom menu bar is hidden.
    setRoom(label, items = []) {
      title.textContent = label;
      menu.replaceChildren();
      menu.hidden = !items.length; // no menus, no bottom bar (and no fade behind it)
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
