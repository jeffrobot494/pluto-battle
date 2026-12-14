// Holographic menu labels on three of the command room's four workstation main screens (ARMORY, HANGAR, SETTINGS).
//
// Layout (measured from art/command-control-interior/model/cc-room.glb, see command-room-ui-plan.md "F1 result"):
// the room holds four copies of the workstation piece, nodes `workstation1..4`, each with a main screen whose glowing field
// is 1.56 x 0.70 m, leaning back 26.5 degrees, facing the operator. From the commander's default camera (azimuth pi, looking
// towards +Z) the viewer's left is +X, so: workstation2 = front-left, workstation1 = front-right (both on the window
// chamfers, z 27.95), workstation4 = side-left, workstation3 = side-right (z 23).
//
// Rather than fight the merged screen UVs, each chosen screen gets a new quad lying 3 cm proud of the field with a label
// texture in the room-buttons.js look (lime frame, Zen Dots, crawling scanlines, sweep and flicker on its own clock).
// The quad is nearly opaque, so the original field and its lime graphics sit hidden behind it. The unchosen station's
// screen is never touched. No lights are added.
import * as THREE from 'three';
import { fontReady } from './room-ticker.js';

export const STATION_LABELS = { armory: 'ARMORY', hangar: 'HANGAR', settings: 'SETTINGS', squads: 'SQUADS' };

// The two corner workstations (on the window chamfers in the model) move to the front wall, facing the windows: the wall
// has seven 2.5 m window bays centred on x = 0, +-2.5, +-5, +-7.5, so Armory (workstation2) stands at the mullion between
// windows 2 and 3 as the default camera counts them (left to right is +X to -X), x = 3.75, and Hangar (workstation1) with
// its seated operator at the one between windows 5 and 6, x = -3.75. The console's front (+0.70 m) stops 0.3 m short of
// the floor's front edge (z 29.4). Call before the room's colliders, crew and screens are built.
export const FRONT_STATIONS = { workstation2: 3.75, workstation1: -3.75 };
const FRONT_STATION_Z = 28.4;
const OPERATOR_BEHIND = 0.95; // a seated operator sits this far behind its console's origin
export function placeFrontStations(root) {
  for (const [name, x] of Object.entries(FRONT_STATIONS)) {
    const node = root.getObjectByName(name);
    if (!node) continue;
    node.position.set(x, node.position.y, FRONT_STATION_Z);
    node.quaternion.identity(); // facing +Z, the windows
    const operator = root.getObjectByName(`operator${name.slice(-1)}`);
    if (operator) { operator.position.set(x, operator.position.y, FRONT_STATION_Z - OPERATOR_BEHIND); operator.quaternion.identity(); }
  }
  root.updateMatrixWorld(true);
}

// Which workstation shows which menu. Values: a position key ('front-left' ...), a node name ('workstation2') or 1..4.
export const DEFAULT_STATION_MAPPING = { armory: 'front-left', hangar: 'front-right', settings: 'side-left', squads: 'side-right' };

// The main screen field in a workstation node's own space (the node's origin is the console centre, y up).
export const SCREEN_FIELD = {
  centre: [0, 1.5543, 0.2714], normal: [0, 0.4462, -0.8949], up: [0, 0.8949, 0.4462],
  width: 1.56, height: 0.70, lift: 0.03,
};

// The viewer the position keys refer to: the default camera, at the -Z side of the table looking towards +Z.
const VIEWER = { z: 19.8 };
const FRONT_Z = 26; // stations further than this are on the front (window) chamfers

// Classify station centres ({ name -> [x, z] } or [{ name, x, z }]) into 'front-left' | 'front-right' | 'side-left' | 'side-right'
// as seen by a camera at -Z looking at +Z (so that viewer's left is +X).
export function classifyStations(stations) {
  const list = Array.isArray(stations) ? stations : Object.entries(stations).map(([name, [x, z]]) => ({ name, x, z }));
  const out = {};
  for (const s of list) out[s.name] = `${s.z > FRONT_Z ? 'front' : 'side'}-${s.x > 0 ? 'left' : 'right'}`;
  return out;
}

// Resolve a mapping value to a station node name.
export function resolveStation(value, classes) {
  if (typeof value === 'number') return `workstation${value}`;
  if (/^workstation\d+$/.test(value)) return value;
  return Object.keys(classes).find((name) => classes[name] === value) ?? null;
}

const LIME = '#b8ff1a';
const FONT = (px) => `400 ${px}px "Zen Dots", "Orbitron", sans-serif`;
const reduceMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const CW = 1248, CH = Math.round(CW * SCREEN_FIELD.height / SCREEN_FIELD.width);

function labelTexture(label) {
  const canvas = document.createElement('canvas');
  canvas.width = CW; canvas.height = CH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(16,64,12,0.97)'; // deep green, hides the original screen graphics beneath
  ctx.fillRect(0, 0, CW, CH);
  ctx.lineWidth = 12; ctx.lineJoin = 'miter'; ctx.strokeStyle = LIME; ctx.shadowColor = LIME; ctx.shadowBlur = 24;
  ctx.strokeRect(20, 20, CW - 40, CH - 40);
  ctx.lineWidth = 4; ctx.shadowBlur = 0; ctx.globalAlpha = 0.55;
  ctx.strokeRect(44, 44, CW - 88, CH - 88);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  let px = 200;
  ctx.font = FONT(px);
  if (ctx.letterSpacing !== undefined) ctx.letterSpacing = `${px * 0.04}px`;
  const wide = ctx.measureText(label).width;
  if (wide > 0) px = Math.min(px * CW * 0.8 / wide, CH * 0.5); // the word fills about 80% of the width
  ctx.font = FONT(px);
  if (ctx.letterSpacing !== undefined) ctx.letterSpacing = `${px * 0.04}px`;
  const y = CH / 2 + px * 0.04;
  ctx.save(); ctx.shadowColor = LIME; ctx.shadowBlur = px * 0.35; ctx.fillStyle = '#c8ff5a'; ctx.fillText(label, CW / 2, y); ctx.restore();
  ctx.fillStyle = '#f2ffc0'; ctx.fillText(label, CW / 2, y);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
  return texture;
}

const clock = { uStT: { value: 0 }, uStMotion: { value: 1 } };

function holoMaterial(map, phase, speed) {
  const own = { uStPhase: { value: phase }, uStSpeed: { value: speed }, uStLight: { value: 0 }, uStHot: { value: 0 } };
  const mat = new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, clock, own);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uStT; uniform float uStMotion; uniform float uStPhase; uniform float uStSpeed; uniform float uStLight; uniform float uStHot;
float stHash(float n) { return fract(sin(n * 127.1) * 43758.5453); }`)
      .replace('#include <map_fragment>', `
{
  float t = (uStT * uStSpeed + uStPhase) * uStMotion + uStPhase * (1.0 - uStMotion);
  vec2 uv = vMapUv;
  float gStep = floor(t * 8.0);
  float glitch = step(0.975, stHash(gStep * 0.7)) * uStMotion;
  float slice = step(0.0, sin(uv.y * 14.0 + gStep * 3.1));
  uv.x += glitch * slice * 0.02 * sin(uv.y * 60.0 + t * 50.0);
  vec4 texel = texture2D(map, uv);
  float lines = 0.5 + 0.5 * sin(uv.y * 170.0 - t * 5.0);
  float sweep = pow(max(0.0, 1.0 - abs(fract(uv.y * 0.9 - t * 0.28) - 0.5) * 2.0), 7.0);
  float edge = min(min(vMapUv.x, 1.0 - vMapUv.x) * 2.2, min(vMapUv.y, 1.0 - vMapUv.y));
  float rim = pow(1.0 - clamp(edge * 9.0, 0.0, 1.0), 2.0);
  float fl = (1.0 - 0.4 * step(0.94, stHash(floor(t * 14.0)))) * (0.94 + 0.06 * sin(t * 37.0));
  vec3 col = texel.rgb * (0.74 + 0.26 * lines) * fl
    + vec3(0.72, 1.0, 0.10) * (sweep * 0.4 + rim * (0.25 + 0.6 * uStHot) + 0.05 * lines) * (0.35 + texel.a);
  col *= 1.0 + 0.7 * uStHot;
  diffuseColor = vec4(col, 1.0);
  diffuseColor.a *= fl * uStLight;
}`);
  };
  mat.customProgramCacheKey = () => 'pluto-station-holo';
  return { mat, own };
}

// roomGroup: the group holding the room GLB (the nodes workstation1..4 are looked up by name beneath it).
// mapping: { armory, hangar, settings, squads }, each a position key, a node name or 1..4 (see DEFAULT_STATION_MAPPING).
export function createStationScreens(roomGroup, mapping = DEFAULT_STATION_MAPPING) {
  const group = new THREE.Group();
  group.name = 'station-screens';
  roomGroup.updateWorldMatrix(true, true);
  const toRoom = roomGroup.matrixWorld.clone().invert();
  const nodes = {};
  roomGroup.traverse((o) => { if (/^workstation\d+$/.test(o.name)) nodes[o.name] = o; });
  const rel = {}; // node name -> matrix from the node's space to roomGroup's
  const classes = {};
  for (const [name, node] of Object.entries(nodes)) {
    rel[name] = new THREE.Matrix4().multiplyMatrices(toRoom, node.matrixWorld);
    const p = new THREE.Vector3().setFromMatrixPosition(rel[name]);
    classes[name] = classifyStations([{ name, x: p.x, z: p.z }])[name];
  }
  const geometry = new THREE.PlaneGeometry(SCREEN_FIELD.width, SCREEN_FIELD.height);
  const stations = [];
  const entries = [];
  let i = 0;
  for (const id of ['armory', 'hangar', 'settings', 'squads']) {
    const name = resolveStation(mapping[id], classes);
    const node = name && nodes[name];
    if (!node) { i++; continue; }
    const f = SCREEN_FIELD;
    const normalL = new THREE.Vector3(...f.normal).normalize();
    const upL = new THREE.Vector3(...f.up).normalize();
    const rightL = new THREE.Vector3().crossVectors(upL, normalL);
    const posL = new THREE.Vector3(...f.centre).addScaledVector(normalL, f.lift);
    const local = new THREE.Matrix4().makeBasis(rightL, upL, normalL).setPosition(posL);
    const matrix = new THREE.Matrix4().multiplyMatrices(rel[name], local);
    const label = STATION_LABELS[id];
    const { mat, own } = holoMaterial(labelTexture(label), i * 2.9 + 0.7, 1 + i * 0.04);
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = `ccstation_${id}`;
    mesh.renderOrder = 6; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(matrix);
    group.add(mesh);
    const center = new THREE.Vector3().setFromMatrixPosition(matrix);
    const normal = normalL.clone().transformDirection(rel[name]);
    const hitBox = new THREE.Box3().setFromObject(node).applyMatrix4(toRoom).expandByScalar(0.25);
    stations.push({ id, center, normal, width: f.width, height: f.height, hitBox, node: name });
    entries.push({ id, label, mesh, own, hot: 0, target: 0 });
    i++;
  }
  roomGroup.add(group);
  let hover = null, pressed = null;
  let last = null;
  fontReady.then(() => {
    for (const e of entries) {
      const fresh = labelTexture(e.label);
      e.mesh.material.map.dispose();
      e.mesh.material.map = fresh; e.mesh.material.needsUpdate = true;
    }
  });
  return {
    group,
    stations,
    setHover(id) { hover = id; },
    setPressed(id) { pressed = id; },
    update(lightP, time) {
      const dt = last === null ? 0 : Math.min(0.1, Math.abs(time - last));
      last = time;
      clock.uStT.value = (performance.now() / 1000) % 4000;
      clock.uStMotion.value = reduceMotion?.matches ? 0 : 1;
      const k = 1 - Math.exp(-dt * 14);
      for (const e of entries) {
        e.target = pressed === e.id ? 1 : hover === e.id ? 0.5 : 0;
        e.hot += (e.target - e.hot) * (dt === 0 ? 1 : k);
        e.own.uStLight.value = lightP;
        e.own.uStHot.value = e.hot;
      }
    },
    dispose() {
      roomGroup.remove(group);
      geometry.dispose();
      for (const e of entries) { e.mesh.material.map?.dispose(); e.mesh.material.dispose(); }
    },
  };
}
