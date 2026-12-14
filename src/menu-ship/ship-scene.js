// Main menu ship scene, ported from prototypes/main-menu-ship/main.js. The prototype's module body is wrapped in
// createShipScene(screen) so the game can mount and dispose it. The changes from the prototype are:
// - there is no top bar or room overlay (the game's 2D menu sits on top);
// - only Mothership v6 is shown;
// - the C&C interior loads when it is first needed, behind the green window flash;
// - C&C is entered through its window with the Deck's green dive, not through the roof;
// - taps on the hull do nothing.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { MothershipArms, MOTHERSHIP_V6_ARMS } from '../mothership-arms.ts';
import { MothershipRings } from '../mothership-rings.ts';
import { createDeckInterior } from './deck-interior.js';
import { createExterior } from './exterior.js';
import { createJumpVortex, JUMP_STAGES, jumpEnd, jumpLevels, jumpPeak } from './jump-vortex.js';
import { createStationScreens, placeFrontStations } from './station-screens.js';
import { ROOM_SECONDS, WINDOWS, windowOf, MAP_CAMERA, mapRoomCamera, roomEntryPosition, createModelInterior, createRoomLights } from './room-view.js';

const SHIP_FILES = {
  'mothership-v6': new URL('../../art/mothership-v6-model/mothership-v6.glb', import.meta.url).href,
  'command-control-interior': new URL('../../art/command-control-interior/model/cc-room.glb', import.meta.url).href,
};
const LIME = 0xb8ff1a;
const ORBIT_SPEED = 0.07; // radians per second, about 90 s per lap
// Ship models whose download started before the scene was created; the next createShipScene takes them.
const preloads = {};
/** Starts downloading a menu model at boot (src/app.ts), so it loads alongside the code and the save. */
export function preloadShipModel(key, onProgress) {
  return (preloads[key] ??= new GLTFLoader().loadAsync(SHIP_FILES[key], onProgress));
}

/** Mounts the ship scene in `screen` (which it fills). See the returned object for the menu's controls. */
export function createShipScene(screen) {
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
// Neutral tone mapping keeps the hull's magenta-purple; ACES darkened it and shifted it toward indigo.
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.localClippingEnabled = true; // the room's cut-away shell (see shellClip)
renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
screen.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 4000);

// Space backdrop: a big inside-out sphere with a purple/green nebula shader.
scene.add(new THREE.Mesh(
  new THREE.SphereGeometry(1500, 48, 24),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {},
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      varying vec3 vDir;
      float hash(vec3 p){ p = fract(p*0.3183099+0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      float noise(vec3 x){ vec3 i=floor(x); vec3 f=fract(x); f=f*f*(3.0-2.0*f);
        return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
                   mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
      float fbm(vec3 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v+=a*noise(p); p*=2.03; a*=0.5; } return v; }
      void main(){
        vec3 d = normalize(vDir);
        vec3 col = vec3(0.012, 0.006, 0.03);
        float n1 = fbm(d*2.2 + vec3(3.0));
        float n2 = fbm(d*3.1 + vec3(11.0));
        float band = smoothstep(0.55, 0.0, abs(d.y + 0.15*sin(d.x*3.0)));
        col += vec3(0.32, 0.08, 0.5) * pow(n1, 2.2) * (0.35 + 0.9*band);
        col += vec3(0.05, 0.35, 0.12) * pow(smoothstep(0.5, 0.85, n2), 1.5) * 0.6 * band;
        gl_FragColor = vec4(col, 1.0);
      }`,
  }),
));

// Stars.
{
  const count = 3500, pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
  const tints = [new THREE.Color(0xffffff), new THREE.Color(0xd8c8ff), new THREE.Color(0xb8ffd0)];
  for (let i = 0; i < count; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(900 + Math.random() * 400);
    pos.set([v.x, v.y, v.z], i * 3);
    const c = tints[Math.random() < 0.7 ? 0 : Math.random() < 0.6 ? 1 : 2].clone().multiplyScalar(0.4 + Math.random() * 0.9);
    col.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false })));
}

// Outside: The occupied planet and the Sun (exterior.js).
const exterior = createExterior(scene);
exterior.setWorld({ id: 'pluto' });

// Lighting, tuned toward the concept art's deep value range: a strong, high, pink-white key so top faces catch
// bright magenta while vertical faces fall to mid purple, a magenta rim on the silhouette, and almost no fill
// (dim hemisphere with a near-black ground, a faint purple light from below, a whisper of room environment) so
// undersides and recesses go near-black instead of being lifted to a flat maroon. Lime comes only from the ship's
// own lights.
const hemi = new THREE.HemisphereLight(0x9a5ad0, 0x0e0618, 0.22);
scene.add(hemi);
const key = new THREE.DirectionalLight(0xffc4ee, 6.0);
const key_ = key; // (alias: `key` is shadowed in some functions below)
key.position.set(25, 60, 25);
scene.add(key);
const rim = new THREE.DirectionalLight(0xd890ff, 2.2);
rim.position.set(-40, 10, -30);
scene.add(rim);
const under = new THREE.DirectionalLight(0x8a3aa0, 0.12);
const LIGHT_BASE = { hemi: 0.22, key: 6.0, rim: 2.2, under: 0.12 }; // the ship's lights at full strength; an interior preview dims them
under.position.set(15, -40, 20);
scene.add(under);

// Sweeping spotlights, on top of the fixed lighting above: two white spots and one green beam sit out around the
// ship and aim at points that pan back and forth across the hull, so pools of light sweep over its surfaces.
// Positions, aim, reach and power scale with the current ship's size (R = half its bounding-box diagonal).
// ?lights=0 turns them off.
const SPOTS = [
  // orbit: source distance from the centre in R; height: source height in R; drift: how fast the source circles
  // (rad/s, sign = direction); pan: how fast the aim point sweeps; phase: offset; power: relative brightness;
  // cone: beam half-angle in degrees (default 12); edge: penumbra softness 0..1 (default 0.6).
  { color: 0xf2f6ff, orbit: 2.2, height: 1.0, drift: 0.05, pan: 0.42, phase: 0.0, power: 1.0 }, // white
  { color: 0xf2f6ff, orbit: 2.4, height: -0.4, drift: -0.04, pan: 0.33, phase: 2.6, power: 0.8 }, // white, low
].map((sp) => {
  const light = new THREE.SpotLight(sp.color, 0, 1, THREE.MathUtils.degToRad(sp.cone ?? 12), sp.edge ?? 0.6, 2);
  scene.add(light, light.target);
  return { ...sp, light };
});
const SPOT_POWER = 9; // intensity = SPOT_POWER * power * R^2 * orbit^2, roughly a key-light-bright pool on the hull

// Green beam: a stylised light wash rather than a real SpotLight. The purple hull reflects almost no green, so a
// physically lit green spot only darkens it. Instead the hull's shader adds green light in a narrow panning cone
// without multiplying it by the surface colour (only a little of it, so the hull's detail still shows), on faces
// turned toward the beam. Like the concept art's green glows, it reads as green on purple.
// The source stays on the camera's side of the ship, swinging up to `swing` radians either way, so the pool lands
// on faces the player can see (a beam from the far side would only light hidden faces).
const GREEN_BEAM = { color: 0x8dff3a, strength: 1.5, orbit: 2.0, height: 0.6, swing: 1.0, drift: 0.11, pan: 0.5, phase: 4.4, cone: 7, edge: 0.4 };
const washUniforms = {
  uWashPos: { value: new THREE.Vector3() }, // view space
  uWashDir: { value: new THREE.Vector3(0, 0, -1) }, // view space
  uWashCosOuter: { value: Math.cos(THREE.MathUtils.degToRad(GREEN_BEAM.cone)) },
  uWashCosInner: { value: Math.cos(THREE.MathUtils.degToRad(GREEN_BEAM.cone * (1 - GREEN_BEAM.edge))) },
  uWashColor: { value: new THREE.Color(0, 0, 0) }, // colour * strength, black when off
  uWashRange: { value: 1 },
};
function addGreenWash(material) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, washUniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uWashPos; uniform vec3 uWashDir; uniform float uWashCosOuter; uniform float uWashCosInner;
uniform vec3 uWashColor; uniform float uWashRange;`)
      .replace('#include <opaque_fragment>', `{
  vec3 toFrag = -vViewPosition - uWashPos;
  float d = length(toFrag);
  vec3 wl = toFrag / max(d, 1e-4);
  float cone = smoothstep(uWashCosOuter, uWashCosInner, dot(wl, uWashDir));
  float facing = max(dot(normal, -wl), 0.0);
  float fall = clamp(1.0 - d / uWashRange, 0.0, 1.0);
  outgoingLight += uWashColor * cone * facing * fall * mix(vec3(1.0), diffuseColor.rgb, 0.35);
}
#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'green-wash';
}
const washPos = new THREE.Vector3(), washAim = new THREE.Vector3();
function updateGreenBeam(t, on, R) {
  if (!on) { washUniforms.uWashColor.value.setRGB(0, 0, 0); return; }
  const b = GREEN_BEAM;
  const camAzimuth = Math.atan2(camera.position.z - target.z, camera.position.x - target.x);
  const a = camAzimuth + b.swing * Math.sin(b.drift * t + b.phase);
  washPos.set(Math.cos(a) * R * b.orbit, R * b.height, Math.sin(a) * R * b.orbit);
  washAim.set(Math.sin(t * b.pan + b.phase) * R * 0.7, Math.sin(t * b.pan * 0.63 + b.phase * 2) * R * 0.3, Math.cos(t * b.pan * 0.81 + b.phase) * R * 0.7);
  camera.updateMatrixWorld();
  const view = camera.matrixWorldInverse;
  washUniforms.uWashDir.value.copy(washAim).sub(washPos).normalize().transformDirection(view);
  washUniforms.uWashPos.value.copy(washPos).applyMatrix4(view);
  washUniforms.uWashRange.value = R * 6;
  washUniforms.uWashColor.value.set(b.color).multiplyScalar(b.strength);
}

function updateAccentLights(t, on) {
  const R = current.size.length() / 2;
  updateGreenBeam(t, on, R);
  for (const sp of SPOTS) {
    sp.light.visible = on;
    if (!on) continue;
    const a = sp.phase + sp.drift * t;
    sp.light.position.set(Math.cos(a) * R * sp.orbit, R * sp.height, Math.sin(a) * R * sp.orbit);
    // The aim point pans back and forth across the hull (a slow figure through the ship's middle).
    sp.light.target.position.set(
      Math.sin(t * sp.pan + sp.phase) * R * 0.7,
      Math.sin(t * sp.pan * 0.63 + sp.phase * 2) * R * 0.3,
      Math.cos(t * sp.pan * 0.81 + sp.phase) * R * 0.7,
    );
    sp.light.distance = R * 6;
    sp.light.intensity = SPOT_POWER * sp.power * R * R * sp.orbit * sp.orbit;
  }
}
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.04;
  pmrem.dispose();
}

// Ship.
const shipRoot = new THREE.Group();
scene.add(shipRoot);
// Edge lines for the top view. From straight above every flat deck faces the light the same way, so
// levels only read apart when their outlines are drawn, like a plan drawing.
const edgeMaterial = new THREE.LineBasicMaterial({ color: 0xc7b3ff, transparent: true, opacity: 0, depthWrite: false });
const roofEdgeMaterial = edgeMaterial.clone(); // a room's roof dissolves, so its edge lines fade on their own
// The window band of a room with an `interior` is still a solid piece of the model, so for now it is shown as a
// double-sided cut-away: everything above this plane is clipped once the roof lifts (model space, set per frame).
// The finished room supplies its own hollow window band; keep only the exterior support below its floor.
const SHELL_CUT_Y = 22.54; // below the new floor slab: replace the entire old solid window band
const shellClipModel = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1000), shellClipWorld = new THREE.Plane();

// ---------------------------------------------------------------------------------------------
// Tappable sections. Each one is a set of invisible proxy shapes matching part of the model
// (ship-model space, Y up, +X is the nose). The proxies are never drawn in the main scene: they are
// drawn into a section-ID buffer that the outline pass reads, and they are used for tap hit-testing.
// ---------------------------------------------------------------------------------------------
function proxy(geometry) {
  geometry.computeBoundingBox();
  const c = geometry.boundingBox.getCenter(new THREE.Vector3());
  geometry.translate(-c.x, -c.y, -c.z);
  const mesh = new THREE.Mesh(geometry);
  mesh.position.copy(c);
  mesh.scale.setScalar(1.02); // just outside the real surfaces, so they win the depth test
  return mesh;
}
const boxAt = (sx, sy, sz, x, y, z = 0) => proxy(new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z));
function deckGeometry() {
  // Upper deck outline from the Forma source (x along the ship, z across), 1.5 m to 2.4 m high.
  const shape = new THREE.Shape([[-8, -2.6], [4, -2.6], [6, -1.6], [6, 1.6], [4, 2.6], [-8, 2.6]].map(([x, z]) => new THREE.Vector2(x, z)));
  return new THREE.ExtrudeGeometry(shape, { depth: 0.9, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, 1.5, 0);
}
function hullSliceGeometry(x0, x1) {
  // Main hull cross-section from the Forma source (z across, y up), extruded along the ship from x0 to x1.
  const shape = new THREE.Shape([[-2.6, -1.6], [2.6, -1.6], [4, 0.6], [4, 0.8], [3.2, 1.6], [-3.2, 1.6], [-4, 0.8], [-4, 0.6]].map(([z, y]) => new THREE.Vector2(z, y)));
  return new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false }).rotateY(Math.PI / 2).translate(x0, 0, 0);
}
const ASSAULT_SECTIONS = [
  { key: 'command', label: 'Command module',
    meshes: [boxAt(2.6, 0.9, 3.0, -6.5, 4.05), boxAt(2.2, 0.6, 3.4, -6.5, 4.8), boxAt(1.4, 0.4, 1.8, -6.5, 5.3)] },
  // The tower's large base block is its own section. From above it only shows as a rim around the command
  // module, so its swipe anchor is its aft edge.
  { key: 'tower-base', label: 'Tower base', meshes: [boxAt(3.2, 1.2, 3.6, -6.5, 3.0)], anchor: new THREE.Vector3(-7.9, 3.0, 0) },
  { key: 'module-1', label: 'Deck module 1', meshes: [boxAt(1.8, 0.8, 2.0, -2.6, 2.8)] },
  { key: 'module-2', label: 'Deck module 2', meshes: [boxAt(1.8, 0.8, 2.0, -0.3, 2.8)] },
  { key: 'module-3', label: 'Deck module 3', meshes: [boxAt(1.8, 0.8, 2.0, 2.0, 2.8)] },
  // Swipe anchors sit where these sections are exposed rather than at their centres: the deck's open
  // forward end (its centre is under the modules), and the hangar on the hull's flank (the deck covers its middle).
  { key: 'deck', label: 'Upper deck', meshes: [proxy(deckGeometry())], anchor: new THREE.Vector3(4.9, 2.4, 0) },
  { key: 'hangar', label: 'Forward hangar', meshes: [proxy(hullSliceGeometry(2.5, 6.0))], anchor: new THREE.Vector3(4.25, 0.1, 3.6) },
];
const MIN_FOCUS_RADIUS = 1.1; // the smallest modules still get a little context around them when zoomed

// Ships that can be shown. Each is centred on the origin by its bounding box, and the camera framing is worked
// out from its size, so a tall portrait ship and a long flat one both fit the phone screen.
const SHIPS = [
  // The two ships kept for the main menu; the first one is the default. The Switch Ship button toggles between them.
  // topUp: the ship's front, which points up the screen in the top view.
  //
  // Mothership v6 in charcoal: the chosen design. Rebuilt from per-piece Forma models (art/mothership-v6-pieces,
  // assembled by art/mothership-v6-model/assemble-v6.mjs): wider head, fortress top, jutting bridge, arm roots spread
  // under the head. The model's purple armour is recoloured dark charcoal here (only the hull material). It is
  // modelled with its front face towards -Y in Forma, which is +Z here. Its arms sway (src/mothership-arms.ts).
  { key: 'mothership-v6-charcoal', file: 'mothership-v6', label: 'Mothership v6', sections: [], hover: 1.0, limeGlow: 0.5, topUp: new THREE.Vector3(0, 0, 1),
    recolor: { hull: { color: 0x2b2a2e, roughness: 0.6, metalness: 0.15 }, bronze: { color: 0xb07a2e, emissive: 0x2a1203, emissiveIntensity: 1, roughness: 0.55, metalness: 0.25 } },
    animatedArms: true, armsRest: MOTHERSHIP_V6_ARMS,
    // Tappable rooms, taken from the model's own ship/rooms/<key> groups (art/mothership-v6-model/split-rooms-v6.mjs),
    // so taps, outlines and zoom framing use the real geometry. Screen names for the three rim blocks are still to come.
    rooms: [
      // interior: the window band in model space (floorY/topY are heights; centre is [x, z]; floor and top are [across, deep]
      // in metres: the band leans outward), which the room camera is fitted to. Rooms with one can be entered.
      { key: 'command-control', label: 'Command & Control', // the cockpit on the top deck
        interiorFile: 'command-control-interior',
        interior: { floorY: 22.7, topY: 26.4, centre: [0, 24.4], floor: [21.4, 12.4], top: [24, 14], roofLift: 5 } },
      { key: 'front-left', label: 'Deck', deck: true, dive: { point: [-43.63, 0.5, 33.49] } }, // rim block 210-242 degrees: the Deck (working title), whose interior is deck-interior.js
      { key: 'front', label: 'Front block' }, // rim block 258-282 degrees, with the front hangar
      { key: 'front-right', label: 'Front-right block' }, // rim block 300-336 degrees
    ] },
];

// Section-ID scene: the real ship as a black occluder (so hidden parts of a section stay hidden), plus every
// section's proxies in its own flat ID colour. Mirrors shipRoot's transform each frame.
const idScene = new THREE.Scene();
const idRoot = new THREE.Group();
idScene.add(idRoot);
const occluderMaterial = new THREE.MeshBasicMaterial({ color: 0x000000 });
const idTarget = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });

// Give a ship's sections their IDs, bounds and ID-buffer materials, and add their meshes to its ID model.
// Runs at startup for hand-made proxy sections, and again after loading for sections built from model rooms.
function registerSections(ship) {
  for (const [i, section] of ship.sections.entries()) {
    section.id = i + 1; // 0 means "no section"
    const box = new THREE.Box3();
    for (const m of section.meshes) { m.updateMatrix(); box.union(m.geometry.boundingBox.clone().applyMatrix4(m.matrix)); m.userData.section = section; }
    section.center = box.getCenter(new THREE.Vector3());
    section.radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, MIN_FOCUS_RADIUS);
    section.anchor ??= section.center; // where swipes measure directions from/to
    const material = new THREE.MeshBasicMaterial({ toneMapped: false });
    material.color.setRGB(section.id / 255, 0, 0, THREE.LinearSRGBColorSpace);
    for (const m of section.meshes) { m.material = material; ship.idModel.add(m); }
  }
  ship.proxyMeshes = ship.sections.flatMap((s) => s.meshes);
  ship.sectionByKey = Object.fromEntries(ship.sections.map((s) => [s.key, s]));
}
for (const ship of SHIPS) {
  ship.model = new THREE.Group();   // the visible model, under shipRoot
  ship.idModel = new THREE.Group(); // its occluders and section proxies, under idRoot
  ship.model.visible = ship.idModel.visible = false;
  shipRoot.add(ship.model);
  idRoot.add(ship.idModel);
  registerSections(ship);
}

function onShipLoaded(ship, gltf, roomModels) {
  const roomMeshes = {}, roofs = {}, shellMeshes = {};
  for (const name of ship.hide ?? []) gltf.scene.getObjectByName(name)?.removeFromParent();
  gltf.scene.updateMatrixWorld(true); // nested nodes (v5's arm and ring segments) need their full transforms for the occluders
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    m.flatShading = true;
    if (m.name === 'plume' || m.name === 'plumecore') {
      // Afterburner flames (v6 arm thrusters): additive, unlit, no depth write, no edges or occluders.
      const core = m.name === 'plumecore';
      o.material = new THREE.MeshBasicMaterial({ name: m.name, color: core ? 0xeaffb0 : LIME, transparent: true,
        opacity: core ? 0.75 : 0.32, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      o.renderOrder = 2;
      // Re-pivot the flame on its nozzle so it can stretch along its own axis: the lathe's first ring is the
      // nozzle end and its last vertex is the tip (art/mothership-v6-model/extend-arms.mjs).
      const pos = o.geometry.attributes.position, base = new THREE.Vector3();
      for (let i = 0; i < 12; i++) base.add(new THREE.Vector3().fromBufferAttribute(pos, i));
      base.multiplyScalar(1 / 12);
      const axis = new THREE.Vector3().fromBufferAttribute(pos, pos.count - 1).sub(base).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(axis, new THREE.Vector3(0, 1, 0));
      o.geometry = o.geometry.clone().translate(-base.x, -base.y, -base.z).applyQuaternion(q);
      o.position.copy(base);
      o.quaternion.copy(q).invert();
      o.userData.plume = { core, flare: 1, peak: 0.5, lastY: null };
      (ship.plumes ??= []).push(o);
      return;
    }
    if (m.name === 'lime') {
      m.color.set(LIME);
      m.emissive.set(LIME);
      m.emissiveIntensity = 2.2 * (ship.limeGlow ?? 1); // limeGlow: per-ship scale for the windows and hull lights
    } else if (m.name === 'hull') {
      m.color.set(0x7a3aaa); // concept-art magenta-purple; was 0x4a2c6a, which read near-black and indigo
      m.roughness = 0.65;
      m.metalness = 0;
    } else if (m.name === 'dark') {
      m.color.set(0x120b16); // near-black recesses, bezels and hangar walls (v5), so the ship has real blacks
      m.roughness = 0.9;
      m.metalness = 0;
    } // other materials (the motherships' bronze antennas and dark bays) keep their exported colours
    const recolor = ship.recolor?.[m.name];
    if (recolor !== undefined) {
      // A plain colour, or { color, emissive, emissiveIntensity, roughness, metalness }.
      const r = typeof recolor === 'object' ? recolor : { color: recolor };
      m.color.set(r.color);
      if (r.emissive !== undefined) { m.emissive.set(r.emissive); m.emissiveIntensity = r.emissiveIntensity ?? 1; }
      m.metalness = r.metalness ?? 0;
      m.roughness = r.roughness ?? 0.6;
    }
    if (m.name !== 'lime' && m.isMeshStandardMaterial) addGreenWash(m);
    m.needsUpdate = true;
    if (m.name !== 'lime') o.add(new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 25), edgeMaterial));
    // A mesh in one of the ship's rooms (ship/rooms/<key>/...) becomes that section's hit-and-outline shape, at its
    // exact place, instead of an occluder.
    const roomKey = o.parent?.parent?.name === 'rooms' ? o.parent.name : null;
    // A room's roof (ship/rooms/<key>/roof/..., made by split-roof-v6.mjs) is part of the room for taps and outlines,
    // but lifts off and dissolves when the room is entered. It gets materials of its own, so fading it doesn't fade
    // the rest of the ship, which shares them.
    const roofKey = o.parent?.name === 'roof' && o.parent.parent?.parent?.name === 'rooms' ? o.parent.parent.name : null;
    const ownerKey = roomKey ?? roofKey;
    const owner = ownerKey && ship.rooms?.find((r) => r.key === ownerKey);
    if (owner) {
      const shape = new THREE.Mesh(o.geometry);
      o.matrixWorld.decompose(shape.position, shape.quaternion, shape.scale); // gltf.scene is still at the origin here
      o.geometry.computeBoundingBox();
      (roomMeshes[ownerKey] ??= []).push(shape);
      if (roofKey) {
        const own = m.clone();
        own.flatShading = true;
        own.alphaHash = true; // a dissolve (stochastic, so no sorting problems between overlapping tiers)
        if (m.name !== 'lime' && own.isMeshStandardMaterial) addGreenWash(own);
        o.material = own;
        for (const edges of o.children) if (edges.isLineSegments) edges.material = roofEdgeMaterial;
        shape.userData.roof = true;
        const roof = (roofs[roofKey] ??= { node: o.parent, baseY: o.parent.position.y, meshes: [], materials: [], proxies: [] });
        roof.meshes.push(o); roof.materials.push(own); roof.proxies.push(shape);
      } else if (owner.interior) {
        (shellMeshes[ownerKey] ??= []).push(o);
        const own = m.clone(); // the cut-away shell: double-sided, clipped above SHELL_CUT_Y once the roof is up
        own.flatShading = true;
        own.side = THREE.DoubleSide;
        own.clippingPlanes = [shellClipWorld];
        if (m.name !== 'lime' && own.isMeshStandardMaterial) addGreenWash(own);
        o.material = own;
      }
      return;
    }
    const occluder = new THREE.Mesh(o.geometry, occluderMaterial);
    occluder.matrixAutoUpdate = false;
    occluder.matrix.copy(o.matrixWorld); // gltf.scene is still at the origin here
    occluder.userData.source = o; // animated ships re-copy this every frame (see syncOccluders)
    ship.idModel.add(occluder);
  });
  if (ship.rooms) {
    ship.sections = ship.rooms.filter((r) => roomMeshes[r.key]).map((r) => ({ ...r, meshes: roomMeshes[r.key], roof: roofs[r.key] ?? null, shellMeshes: shellMeshes[r.key] ?? [] }));
    for (const r of ship.rooms) if (!roomMeshes[r.key]) console.warn(`${ship.key}: room "${r.key}" is not in the model (run split-rooms-v6.mjs)`);
    registerSections(ship);
  }
  ship.hitOccluders = ship.idModel.children.filter((c) => c.userData.source);
  if (ship.animatedArms || ship.animatedRings) {
    if (ship.animatedArms) ship.arms = new MothershipArms(gltf.scene, { rest: ship.armsRest });
    if (ship.animatedRings) { ship.rings = new MothershipRings(gltf.scene); ship.ringTime = 0; }
    ship.gltfScene = gltf.scene;
    ship.occluders = ship.idModel.children.filter((c) => c.userData.source);
  }
  const box = new THREE.Box3().setFromObject(gltf.scene);
  ship.center = box.getCenter(new THREE.Vector3());
  ship.size = box.getSize(new THREE.Vector3());
  gltf.scene.position.copy(ship.center).negate();
  ship.idModel.position.copy(ship.center).negate();
  ship.model.add(gltf.scene);
  ship.sceneRoot = gltf.scene;
  // The rooms' lights go in now, before the title's shaders compile, so entering a room never changes the light count.
  if (ship.sections?.some((s) => s.interiorFile)) { ship.roomLights = createRoomLights(); gltf.scene.add(ship.roomLights.group); }
  // Attach after exterior processing: room colours and meshes have their own material handling,
  // and must not become ship occluders or change the overview framing.
  ship.loaded = true;
  if (SHIPS.every((s) => s.loaded)) {
    setShip(current);
    if (params.has('zoom')) zoom = zoomTarget = Number(params.get('zoom')); // setShip resets zoom; keep ?zoom= for review shots
    const focus = current.sectionByKey[params.get('focus')];
    if (focus) { selected = focus; focusBlend = 1; focusCenter.copy(focus.center); focusRadius = focus.radius; }
    const startRoom = current.sectionByKey[params.get('room')]; // ?room=command-control starts inside it; ?roomp=<0..1> holds the transition there (review shots)
    if (startRoom?.interior) {
      enterRoom(startRoom);
      focusCenter.copy(startRoom.center); focusRadius = startRoom.radius;
      roomView.p = params.has('roomp') ? Number(params.get('roomp')) : 1;
      if (params.has('roomp')) roomView.hold = roomView.p;
    }
    resolveReady();
  }
}
function onShipError(err) {
  console.error('Ship model failed to load', err);
  rejectReady(err);
}
let resolveReady, rejectReady;
const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
// Loaded, shaders compiled and a frame drawn: safe to uncover without a freeze or a blank frame.
const shown = ready.then(async () => {
  await Promise.all([renderer.compileAsync(scene, camera), renderer.compileAsync(idScene, camera)]).catch(() => {});
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});
shown.catch(() => {}); // a failed load is reported through `ready`
const loader = new GLTFLoader();
const loadModel = (key) => {
  const early = preloads[key];
  if (!early) return loader.loadAsync(SHIP_FILES[key]);
  delete preloads[key];
  return early;
};
for (const ship of SHIPS) {
  loadModel(ship.file ?? ship.key).then((gltf) => onShipLoaded(ship, gltf)).catch(onShipError);
}
// A room's interior model, loaded and its shaders compiled the first time it is wanted (behind the green flash).
const roomLoads = {};
function ensureRoom(section) {
  if (!section?.interiorFile) return Promise.resolve();
  return roomLoads[section.key] ??= loadModel(section.interiorFile).then(async (gltf) => {
    if (disposed) return;
    const ship = current;
    placeFrontStations(gltf.scene); // Armory and Hangar stand between the front windows
    section.roomModel = createModelInterior(gltf.scene, ship.sceneRoot, new Set([...section.shellMeshes, ...(section.roof?.meshes ?? [])]), ship.roomLights);
    ship.sceneRoot.add(section.roomModel.group);
    // Three workstation screens are the menus (ARMORY, HANGAR, SETTINGS); the room group sits at the model origin, so
    // their positions are in the ship model's space.
    section.stations = createStationScreens(section.roomModel.group);
    stationTargets = section.stations.stations;
    section.roomModel.update(0);
    // The ticker ring names the screen being shown; only the campaign map exists so far.
    section.roomModel.setTicker('Cartologia Solara', true);
    // Compile for the composer's buffer, which the scene is drawn into: an offscreen target has its own colour space and
    // tone mapping, so programs compiled for the screen are never used and the room's would compile on its first frame.
    // Programs are picked synchronously, so the target is restored before anything else draws.
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(composer.readBuffer);
    const compiled = renderer.compileAsync(scene, camera);
    renderer.setRenderTarget(target);
    await compiled.catch(() => {});
    if (disposed) return;
    // Then draw the open room once, offscreen. A compiled program's first use still costs (the driver finishes linking
    // it then, ~50 ms for the room's), as does uploading its geometry; culling is off so all of it is drawn.
    const room = section.roomModel, culled = [];
    room.update(1);
    room.group.traverse((o) => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
    renderer.setRenderTarget(composer.readBuffer);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    for (const o of culled) o.frustumCulled = true;
    room.update(0);
  });
}

// Bloom so the lime lights and engines glow.
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
// The jump (jump-vortex.js): its vortex and shock ring are out in space ahead of the ship; its white-out pass goes before
// the bloom, so the flash and the green lightning glow.
const vortex = createJumpVortex();
scene.add(vortex.group);
composer.addPass(vortex.pass);
// The vortex's light on the room: purple from ahead, with a green kick when its lightning strikes.
const jumpLight = new THREE.DirectionalLight(0x8a4dff, 0);
jumpLight.position.set(0, 40, 400);
scene.add(jumpLight);
// Tight glow: radius 0 with fast-falling mip weights, so the lights glow without a wide lime veil over the whole
// frame (the veil lifted every dark to a green-grey and, through the tone mapper's toe, desaturated the hull).
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.6, 0, 0.95);
bloom.compositeMaterial.uniforms.bloomFactors.value = [1, 0.5, 0.18, 0.04, 0];
// Bloom's blur spreads a single non-finite pixel (NaN or Inf from some shader at some camera angle) through its mips
// into a flashing black box (seen near the Hangar station), so scrub the frame first: NaN to black, Inf clamped.
const scrubPass = new ShaderPass({
  uniforms: { tDiffuse: { value: null } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      if (any(isnan(c))) c = vec4(0.0, 0.0, 0.0, 1.0);
      gl_FragColor = clamp(c, 0.0, 64.0);
    }`,
});
composer.addPass(scrubPass);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// Section outlines: a line wherever the section ID changes between neighbouring pixels. Every section has its
// own strength, so unselected sections stay faint and only the selected one is clearly outlined.
const OUTLINE_UNSELECTED = 0, // the game has no tappable sections, so none are outlined
 OUTLINE_SELECTED = 0.75, OUTLINE_PULSE = 0.2, OUTLINE_PRESSED = 1.0;
const outlinePass = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null },
    tIds: { value: null }, // set below: ShaderPass clones its uniforms and drops render-target textures
    texel: { value: new THREE.Vector2() },
    color: { value: new THREE.Color(0xa1ddd7) },
    strengths: { value: new Array(16).fill(0) },
    selectedId: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse, tIds; uniform vec2 texel; uniform vec3 color; uniform float strengths[16]; uniform int selectedId;
    varying vec2 vUv;
    int idAt(vec2 uv) { return int(texture2D(tIds, uv).r * 255.0 + 0.5); }
    float strengthOf(int id) { return id > 0 && id < 16 ? strengths[id] : 0.0; }
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      int id0 = idAt(vUv);
      float a = 0.0;
      vec2 o[8] = vec2[](vec2(1,0), vec2(-1,0), vec2(0,1), vec2(0,-1), vec2(1,1), vec2(-1,1), vec2(1,-1), vec2(-1,-1));
      for (int i = 0; i < 8; i++) {
        int idn = idAt(vUv + o[i] * texel);
        if (idn != id0) a = max(a, max(strengthOf(id0), strengthOf(idn)));
        // Second, wider ring only for the selected section's edges, so its outline is twice as thick.
        int idw = idAt(vUv + o[i] * texel * 2.0);
        if (selectedId > 0 && idw != id0 && (idw == selectedId || id0 == selectedId)) a = max(a, strengthOf(selectedId));
      }
      gl_FragColor = vec4(mix(base.rgb, color, a), base.a);
    }`,
});
outlinePass.uniforms.tIds.value = idTarget.texture;
composer.addPass(outlinePass);

// The game is portrait only: size everything to the phone screen element, not the window.
let titleWorldDrop = 0;
function resize() {
  const w = screen.clientWidth, h = screen.clientHeight;
  if (!w || !h) return; // hidden behind a battle or the hangar
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  const dpr = renderer.getPixelRatio();
  idTarget.setSize(Math.round(w * dpr), Math.round(h * dpr));
  // Neighbour offset in UV units: lines ~1.5 CSS px wide whatever the pixel ratio.
  outlinePass.uniforms.texel.value.set(1.5 / w, 1.5 / h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  // On short portrait screens the logo takes up more of the sky above the ship.
  titleWorldDrop = w < h ? 52 * (1 - THREE.MathUtils.smoothstep(h, 568, 760)) : 0;
}
const resizer = new ResizeObserver(resize);
resizer.observe(screen);
resize();

const params = new URLSearchParams(); // the prototype's review options are off in the game
// The title looks back toward the bow, with a small sway to hold the planet in frame.
const TITLE_ANGLE = 1.40, TITLE_SWAY = 0.10;
let angle = Number(params.get('angle') ?? TITLE_ANGLE);
let titleClock = 0;

// Camera views. "orbit" circles the ship; "top" is a fixed overhead view with the nose pointing up the screen.
const TRANSITION_SECONDS = 1.2;
const ORBIT_FOV = 40;
const TOP_FOV = 14; // narrow lens from far away: a near-flat, plan-like overhead view
let view = params.get('view') === 'top' ? 'top' : 'orbit';
let blend = view === 'top' ? 1 : 0; // 0 = orbit pose, 1 = top pose
// The prototype's top bar is not shown: its buttons are detached stand-ins.
const detached = (tag = 'button') => document.createElement(tag);
const buttons = { top: detached(), orbit: detached() };
function setView(next) {
  view = next;
  for (const [name, el] of Object.entries(buttons)) el.setAttribute('aria-pressed', String(name === view));
}
buttons.top.addEventListener('click', () => setView('top'));
buttons.orbit.addEventListener('click', () => setView('orbit'));
setView(view);

// Ship switching. The button shows the current ship; tapping it switches to the next one.
let current = SHIPS.find((s) => s.key === params.get('ship')) ?? SHIPS[0];
const shipButton = detached();
function setShip(ship) {
  if (dive.section) { dive.section = null; dive.p = dive.goal = 0; }
  if (interiorView) setInterior(null);
  current = ship;
  for (const s of SHIPS) s.model.visible = s.idModel.visible = s === ship;
  shipButton.textContent = `${ship.label} ⇄`;
  shipButton.setAttribute('aria-label', `Ship: ${ship.label}. Tap to switch ship.`);
  selected = null;
  focusBlend = 0;
  framing.ready = false; // snap the camera framing to the new ship's size
  zoom = zoomTarget = 1;
}
shipButton.addEventListener('click', () => {
  if (!SHIPS.every((s) => s.loaded)) return;
  setShip(SHIPS[(SHIPS.indexOf(current) + 1) % SHIPS.length]);
});

// Camera framing for the current ship, from its size and the screen's aspect.
const ORBIT_MARGIN = 1.15, TOP_MARGIN = 1.25;
const framing = { ready: false, orbit: 1, top: 1 };
function orbitFit(ship) {
  const tanV = Math.tan(THREE.MathUtils.degToRad(ORBIT_FOV) / 2);
  const across = Math.hypot(ship.size.x, ship.size.z); // the widest it can look while the camera circles
  return Math.max(ship.size.y * ORBIT_MARGIN / (2 * tanV), across * ORBIT_MARGIN / (2 * tanV * camera.aspect));
}
function topFit(ship) {
  // From above the ship's front points up the screen: its length against the screen height, beam against the width.
  const tanV = Math.tan(THREE.MathUtils.degToRad(TOP_FOV) / 2);
  const alongX = Math.abs(ship.topUp.x) > 0.5;
  const length = alongX ? ship.size.x : ship.size.z, beam = alongX ? ship.size.z : ship.size.x;
  return Math.max(length * TOP_MARGIN / (2 * tanV), beam * TOP_MARGIN / (2 * tanV * camera.aspect));
}

const orbitPos = new THREE.Vector3(), topPos = new THREE.Vector3();
const orbitUp = new THREE.Vector3(0, 1, 0); // from above, each ship's topUp (its front) is screen-up
const ease = (x) => x * x * (3 - 2 * x);

// Selection: tapping a section selects it and zooms the camera to it; tapping another section moves there;
// tapping empty space deselects and zooms back out. The view mode is kept: orbit keeps circling (tighter,
// around the section) and the top view stays overhead.
const FOCUS_SECONDS = 1.0;
// Zoom: the section's bounding sphere is FOCUS_FRAME times the screen width. Below 1 it overflows the screen:
// the camera is meant to get close enough to see (later, cut-away) interiors and tap the consoles inside.
const FOCUS_FRAME = 0.8;
let selected = null; // set from ?focus= once the ships have loaded
let pressed = null;
let focusBlend = 0;
const focusCenter = new THREE.Vector3(); // eased towards the selected section
let focusRadius = 5;
const target = new THREE.Vector3(), focusWorld = new THREE.Vector3();

// Room view: tapping a room that has an `interior` zooms in, lifts its roof and moves the camera to an eye-level map orbit
// (see room-view.js). One progress value p (0 outside .. 1 inside) drives all of it, so Back plays it in reverse.
// Inside C&C, one-finger drags orbit its map. Wheel and pinch adjust the map distance; ship selection stays off.
const roomView = { section: null, p: 0, goal: 0, hold: null, radius: MAP_CAMERA.radius, radiusTarget: MAP_CAMERA.radius, azimuth: Math.PI, lookHeight: MAP_CAMERA.lookHeight };
const mapReady = () => roomView.section?.key === 'command-control' && roomView.p === 1 && roomView.goal === 1;
// The bridge's forward pose: just ahead of the commander's chair, looking over the hologram table at the windows (+Z),
// where the current planet is visible. Arrival and travel both end here.
const FORWARD = { azimuth: Math.PI, radius: 4.6, lookHeight: 3.5 };
const LOOK_HEIGHT = [1.4, 3.9];
// Face the windows before a jump, easing azimuth, radius and look height together.
let settle = null;
function settleTo(pose, seconds) {
  settle?.resolve(false);
  return new Promise((resolve) => {
    const from = { azimuth: roomView.azimuth, radius: roomView.radius, lookHeight: roomView.lookHeight };
    // Never through the far side of the commander: the swing goes round the shorter way (ties go anticlockwise).
    const to = { ...pose, azimuth: from.azimuth + wrapAngle(pose.azimuth - from.azimuth) };
    if (seconds <= 0 || roomReduceMotion?.matches) {
      Object.assign(roomView, to); roomView.radiusTarget = to.radius;
      if (seconds > 0) dissolve();
      settle = null; resolve(true); return;
    }
    settle = { from, to, p: 0, seconds, resolve };
  });
}
// The lens: a close camera on one thing in the room (a planet on the table, the globe, a workstation's screen), with the
// projection shifted so that thing sits in the centre of the top half of the view (portrait) or of the left half
// (landscape), leaving the other half to the 2D pane. It eases from wherever the camera is to the goal and back to the
// room camera when the goal is cleared. Drags that would orbit the room are off while a goal is set.
const LENS_SECONDS = 0.6;
// Apparent radius as a fraction of the half-extent of the focus region (its half-height or half-width, whichever is less).
const LENS_FILL = { body: 0.62, globe: 0.62, station: 0.95 };
// Portrait: the share of the view's height the subject gets at the top; the pane takes the rest. A planet's preview
// card is tall, so a planet gets a smaller strip (keep in step with .bridge-card[data-lens=body] in menu-ship.css).
const LENS_TOP = { body: 0.36, globe: 0.5, station: 0.5 };
// A planet or the globe is framed in the screen's measured free area instead (below the top bar, above the pane), when
// the menu reports one: `lensArea()` gives { left, top, right, bottom } in CSS px of the view. Eased so a pane that
// changes size moves the subject smoothly.
let lensArea = null;
const lensFree = { ready: false, l: 0, t: 0, r: 1, b: 1 };
function stepLensFree(dt) {
  const w = screen.clientWidth, h = screen.clientHeight, a = w && h ? lensArea?.() : null;
  if (!a || a.right - a.left < w * 0.2 || a.bottom - a.top < h * 0.15) { lensFree.ready = false; return; }
  const k = lensFree.ready ? 1 - Math.exp(-dt * 8) : 1;
  lensFree.l += (a.left / w - lensFree.l) * k; lensFree.t += (a.top / h - lensFree.t) * k;
  lensFree.r += (a.right / w - lensFree.r) * k; lensFree.b += (a.bottom / h - lensFree.b) * k;
  lensFree.ready = true;
}
const lens = { goal: null, p: 1, seconds: LENS_SECONDS, from: null, cur: null, resolve: null, settled: true };
const lensPose = () => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), shift: 0, top: 0.5, fx: 0, fy: 0 });
const lensCentre = new THREE.Vector3(), lensDir = new THREE.Vector3(), lensBase = lensPose(), lensGoalPose = lensPose();
let stationTargets = []; // [{ id, center, normal, width }] in the room model's space (set when the room loads)
/** Point the lens at `goal` ({ kind: 'body' | 'globe' | 'station', id }) or back at the room (null). Resolves when there. */
function setLens(goal, seconds = LENS_SECONDS) {
  lens.resolve?.(false);
  return new Promise((resolve) => {
    const same = goal && lens.goal && goal.kind === lens.goal.kind && goal.id === lens.goal.id;
    if (same || (!goal && !lens.goal && lens.p >= 1)) { lens.resolve = null; resolve(true); return; }
    lens.from = lens.cur ? { position: lens.cur.position.clone(), quaternion: lens.cur.quaternion.clone(), shift: lens.cur.shift, top: lens.cur.top, fx: lens.cur.fx, fy: lens.cur.fy } : null;
    lens.goal = goal;
    lens.settled = false;
    lens.seconds = seconds;
    lens.p = seconds <= 0 || roomReduceMotion?.matches ? 1 : 0;
    if (lens.p === 1 && seconds > 0) dissolve();
    lens.resolve = resolve;
    if (lens.p === 1) { lens.resolve = null; resolve(true); }
  });
}
/** The camera pose that frames lens goal `goal`, seen from the room camera's side; false if it can't be found. */
function lensGoalFor(goal, base, out) {
  const map = holo();
  let radius = 0, fill = LENS_FILL[goal.kind];
  if (goal.kind === 'body') radius = map?.bodyFocus(goal.id, lensCentre) ?? 0;
  else if (goal.kind === 'globe') radius = map?.globeFocus(lensCentre) ?? 0;
  else if (goal.kind === 'station') {
    const station = stationTargets.find((s) => s.id === goal.id);
    if (station) {
      current.sceneRoot.updateWorldMatrix(true, false);
      lensCentre.copy(station.center).applyMatrix4(current.sceneRoot.matrixWorld);
      lensDir.copy(station.normal).transformDirection(current.sceneRoot.matrixWorld);
      radius = station.width / 2;
    }
  }
  if (!radius) return false;
  if (goal.kind !== 'station') lensDir.copy(base.position).sub(lensCentre).normalize();
  const landscape = camera.aspect > 1;
  // Half-extent of the focus region in NDC-y units (the full view is 2 high and 2 * aspect wide).
  const top = LENS_TOP[goal.kind];
  const free = goal.kind !== 'station' && lensFree.ready;
  // Free area: half-extents in NDC-y units (2 = the view's height), and its centre as the offset of the view's centre.
  const region = free ? Math.min(lensFree.b - lensFree.t, (lensFree.r - lensFree.l) * camera.aspect)
    : landscape ? Math.min(1, camera.aspect / 2) : Math.min(top, camera.aspect);
  const distance = radius / (Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * region * fill);
  out.position.copy(lensCentre).addScaledVector(lensDir, distance);
  out.quaternion.setFromRotationMatrix(lookM.lookAt(out.position, lensCentre, UP));
  out.shift = 1;
  out.top = top;
  out.fx = free ? 0.5 - (lensFree.l + lensFree.r) / 2 : landscape ? 0.25 : 0;
  out.fy = free ? 0.5 - (lensFree.t + lensFree.b) / 2 : landscape ? 0 : (1 - top) / 2;
  return true;
}
function stepLens(dt) {
  if (!lens.goal && lens.p >= 1) {
    lens.cur = null;
    if (camera.view?.enabled) camera.clearViewOffset();
    return;
  }
  lensBase.position.copy(camera.position); lensBase.quaternion.copy(camera.quaternion); lensBase.shift = 0;
  stepLensFree(dt);
  const goal = lens.goal && lensGoalFor(lens.goal, lensBase, lensGoalPose) ? lensGoalPose : lensBase;
  lens.p = Math.min(1, lens.p + dt / lens.seconds);
  const k = ease(lens.p), from = lens.from ?? lensBase;
  const pose = (lens.cur ??= lensPose());
  pose.position.lerpVectors(from.position, goal.position, k);
  pose.quaternion.slerpQuaternions(from.quaternion, goal.quaternion, k);
  pose.shift = THREE.MathUtils.lerp(from.shift, goal.shift, k);
  pose.top = goal === lensBase ? from.top ?? 0.5 : THREE.MathUtils.lerp(from === lensBase ? goal.top : from.top ?? 0.5, goal.top, k);
  // The offset's direction: a lens leaving for the room keeps its last one while the shift fades out.
  const ox = goal === lensBase ? from.fx : from === lensBase ? goal.fx : THREE.MathUtils.lerp(from.fx, goal.fx, k);
  const oy = goal === lensBase ? from.fy : from === lensBase ? goal.fy : THREE.MathUtils.lerp(from.fy, goal.fy, k);
  pose.fx = ox; pose.fy = oy;
  if (lens.p >= 1 && lens.resolve) { const done = lens.resolve; lens.resolve = null; done(true); }
  if (!lens.goal && lens.p >= 1) { lens.cur = null; lens.from = null; if (camera.view?.enabled) camera.clearViewOffset(); return; }
  camera.position.copy(pose.position);
  camera.quaternion.copy(pose.quaternion);
  const w = screen.clientWidth, h = screen.clientHeight;
  if (w && h && pose.shift > 0.0005) {
    camera.setViewOffset(w, h, pose.shift * pose.fx * w, pose.shift * pose.fy * h, w, h);
  } else if (camera.view?.enabled) camera.clearViewOffset();
  if (lens.p >= 1 && !lens.settled) {
    lens.settled = true;
    // On the globe: a site turned to the front before the camera got here faces the old viewpoint; turn it again.
    const map = holo();
    const site = map?.focusedSite ?? (mapView?.mode === 'globe' ? mapView.selectedId : null);
    if (lens.goal?.kind === 'globe' && site) { camera.updateMatrixWorld(); map.focus(site, camera); }
  }
}
const atForward = () => Math.abs(wrapAngle(roomView.azimuth - FORWARD.azimuth)) < 0.05 && Math.abs(roomView.lookHeight - FORWARD.lookHeight) < 0.1;
/** Reduced motion's cut: the canvas dips and fades back in over a quarter second. */
function dissolve() {
  const el = renderer.domElement;
  el.style.transition = 'none'; el.style.opacity = '0.25';
  requestAnimationFrame(() => { el.style.transition = 'opacity 250ms ease-out'; el.style.opacity = '1'; });
}
const topbar = detached('div');
const overlay = { setRoom() {}, setProgress() {} }; // the game's 2D menu replaces the prototype's room overlay
const wrapAngle = (a) => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
// The map orbit azimuth whose camera position is nearest `from` (a position in model space).
const azimuthNearest = (from) => Math.atan2(from.x - MAP_CAMERA.x, from.z - MAP_CAMERA.z);
function closestAzimuth() {
  const local = camera.position.clone();
  current.sceneRoot.worldToLocal(local);
  return azimuthNearest(local);
}
function enterRoom(section) {
  if (!section?.interior) return;
  if (roomView.section !== section) {
    roomView.radius = roomView.radiusTarget = MAP_CAMERA.radius;
    roomView.azimuth = closestAzimuth(); // land on the side of the map nearest the camera, so the move is straight in
    roomView.lookHeight = MAP_CAMERA.lookHeight;
  }
  roomView.section = section;
  roomView.goal = 1;
  selected = section;
  setView('orbit');
  overlay.setRoom(section.label, section.menu);
}
function leaveRoom() { roomView.goal = 0; }
// The Deck: tapping the front-left block flies the camera at its glowing window, flashes, swaps to a separate interior scene
// (the ship is hidden and its lights dimmed), flies on through a matching window in the interior and rises to the squad
// camera. One progress value dive.p (0 outside .. 1 inside) drives it, so Back plays it in reverse. The swap happens at
// DIVE_SWAP, under the flash, and the interior never has to match the pod's real size.
const DIVE_SECONDS = 2.4, DIVE_SWAP = 0.6;
const DIVE_FLASH = { up: [0.55, 0.595], down: [0.625, 0.725] };
const COMMAND_WINDOW_CROSSING = 0.6;
const COMMAND_FLASH = { up: [0.575, COMMAND_WINDOW_CROSSING], down: [COMMAND_WINDOW_CROSSING, 0.6833] };
const dive = { section: null, p: 0, goal: 0, hold: null };
const interiors = {}; // room key -> interior ({ group, step(dt, aspect), ... }), made on first use
let interiorView = null;
let interiorOverride = null; // review aid: a free camera { position, target, fov } for looking round an interior
const deckReady = () => !!interiorView && dive.p >= 0.95 && dive.goal === 1; // arrived: swiping between squads is on
const flash = document.createElement('div');
flash.style.cssText = 'position:absolute;inset:0;z-index:2;pointer-events:none;opacity:0;background:radial-gradient(circle at 50% 50%,#f6ffd6 0%,#d6ff5a 45%,#8fcf00 100%);';
screen.appendChild(flash);
function enterDeck(section) {
  if (!section?.deck || dive.section || roomView.section) return;
  dive.section = section;
  dive.goal = 1;
  spin = 0;
  selected = null;
  setView('orbit');
  overlay.setRoom(section.label, []);
}
function leaveDeck() { dive.goal = 0; }
function setInterior(key) {
  const section = key ? current.sectionByKey[key] : null;
  if (key && !section?.deck) return;
  if (interiorView) interiorView.group.visible = false;
  interiorView = null;
  if (section) {
    interiors[key] ??= (() => { const made = createDeckInterior(); scene.add(made.group); return made; })();
    interiorView = interiors[key];
    interiorView.group.visible = true;
    interiorView.focus(0);
    interiorView.reset(camera.aspect);
  }
  current.model.visible = current.idModel.visible = !interiorView;
  const inside = !!interiorView;
  hemi.intensity = LIGHT_BASE.hemi * (inside ? 1.6 : 1);
  key_.intensity = LIGHT_BASE.key * (inside ? 0.08 : 1);
  rim.intensity = LIGHT_BASE.rim * (inside ? 0.1 : 1);
  under.intensity = inside ? 0 : LIGHT_BASE.under;
}

const roomUp = new THREE.Vector3(), roomPos = new THREE.Vector3(), roomTarget = new THREE.Vector3();
// Move the camera from where the ship view put it to the room camera, c = 0..1, as ONE motion with no legs or pauses. Its
// position follows one smooth curve (roomEntryPosition) that crosses over the hull and drops through the open roof.
// Its pitch always follows a look-at point that glides from what the ship view was looking at to the map, so the ship and then
// the room stay in frame. Its heading (yaw) is NOT taken from the look-at: when the camera is overhead the direction to the map
// flips by 180 degrees in an instant (that was the snap), so the heading is turned smoothly from the starting heading to the room
// camera's during the drop through the roof, the short way round. The room camera is fixed in the ship, so the ship's hover
// doesn't shake the room on screen.
const startQ = new THREE.Quaternion(), endQ = new THREE.Quaternion(), lookM = new THREE.Matrix4(); // (the Deck dive uses these too)
const roomStart = new THREE.Vector3(), roomPath = new THREE.Vector3(), roomLook = new THREE.Vector3(), roomEnd = new THREE.Vector3();
const headFrom = new THREE.Vector3(), headTo = new THREE.Vector3(), headNow = new THREE.Vector3(), roomEuler = new THREE.Euler();
const headingOf = (v) => Math.atan2(-v.x, -v.z);
const ROOM_YAW = [0.45, 1.0]; // when the heading turns (it is looking steeply down for most of this, so it reads as a swing over the map)
function applyRoomCamera(c) {
  const ship = current, section = roomView.section;
  ship.sceneRoot.updateWorldMatrix(true, false);
  roomStart.copy(camera.position); ship.sceneRoot.worldToLocal(roomStart);
  // After orbiting the map by hand, leaving first unwinds the orbit to the side nearest the ship view, so Back doesn't swing round either.
  const nearest = azimuthNearest(roomStart);
  const azimuth = nearest + wrapAngle(roomView.azimuth - nearest) * windowOf(c, [0.85, 1]);
  const pose = mapRoomCamera(section.interior, azimuth, roomView.lookHeight, roomView.radius);
  const clearanceY = ship.center.y + ship.size.y / 2 + section.interior.roofLift + 2;
  roomPath.copy(roomEntryPosition(roomStart, pose.position, c, clearanceY));
  roomPos.copy(roomPath).applyMatrix4(ship.sceneRoot.matrixWorld);
  roomTarget.copy(pose.target).applyMatrix4(ship.sceneRoot.matrixWorld);
  roomEnd.copy(pose.position).applyMatrix4(ship.sceneRoot.matrixWorld);
  roomLook.copy(target).lerp(roomTarget, windowOf(c, [0, 0.75])); // centred on the map by the time it is overhead
  headFrom.set(0, 0, -1).applyQuaternion(camera.quaternion); // the ship view's own heading
  headTo.copy(roomTarget).sub(roomEnd).normalize(); // the room camera's heading
  headNow.copy(roomLook).sub(roomPos).normalize();
  const yaw0 = headingOf(headFrom);
  let turn = headingOf(headTo) - yaw0;
  turn -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI; // the short way round
  camera.position.copy(roomPos);
  camera.quaternion.setFromEuler(roomEuler.set(Math.asin(THREE.MathUtils.clamp(headNow.y, -1, 1)), yaw0 + turn * windowOf(c, ROOM_YAW), 0, 'YXZ'));
}
// The dive, outside part: the camera turns to face the Deck's window and flies at it (ease-in, so it is moving as it crosses),
// c = 0..1. Same construction as applyRoomCamera: one slerp, the look-at point glides to the window, distance falls exponentially.
// Progress along the approach: a Hermite curve that starts from rest and arrives slowly (end speed 0.1 of the average), so the
// last stretch to the window takes long enough for the window to be seen growing to fill the screen.
const diveApproach = (x) => { const x2 = x * x, x3 = x2 * x; return (3 * x2 - 2 * x3) + 0.1 * (x3 - x2); };
const DIVE_STANDOFF = 4; // m from the window at c = 1
const diveWin = new THREE.Vector3(), diveOut = new THREE.Vector3(), diveEnd = new THREE.Vector3(), diveStart = new THREE.Vector3(), diveCtl = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
function applyDiveExterior(c) {
  const ship = current, w = dive.section.dive;
  ship.sceneRoot.updateWorldMatrix(true, false);
  diveWin.fromArray(w.point).applyMatrix4(ship.sceneRoot.matrixWorld);
  diveOut.set(w.point[0] - ship.center.x, 0, w.point[2] - ship.center.z).normalize().transformDirection(ship.sceneRoot.matrixWorld); // outward from the ship's centre
  diveEnd.copy(diveWin).addScaledVector(diveOut, DIVE_STANDOFF);
  startQ.copy(camera.quaternion);
  diveStart.copy(camera.position);
  // A quadratic curve from where the camera was to the end point, whose control point sits straight out from the window,
  // so the last stretch is a straight run along the window's normal. The ship is held still (no hover or roll, no orbit)
  // as the dive starts, so none of this is moving under the camera.
  diveCtl.copy(diveEnd).addScaledVector(diveOut, diveStart.distanceTo(diveEnd) * 0.3);
  endQ.setFromRotationMatrix(lookM.lookAt(diveEnd, diveWin, UP));
  camera.quaternion.slerpQuaternions(startQ, endQ, c);
  const u = 1 - c;
  camera.position.set(0, 0, 0).addScaledVector(diveStart, u * u).addScaledVector(diveCtl, 2 * u * c).addScaledVector(diveEnd, c * c);
}
// Meet in an outer front pane, already beside the projector.
const COMMAND_WINDOW = new THREE.Vector3(7.5, 25.1, 30.6);
const COMMAND_IN = new THREE.Vector3(-0.82, 0, -0.57).normalize();
const commandTitlePosition = new THREE.Vector3(), commandTitleRotation = new THREE.Quaternion();
const commandFacing = new THREE.Quaternion(), commandModel = new THREE.Matrix4();
let commandPath = null;
let commandExitPose = null;

function buildCommandPath() {
  if (!dive.goal) {
    commandTitlePosition.copy(camera.position);
    commandTitleRotation.copy(camera.quaternion);
  }
  const arrival = commandExitPose ?? mapRoomCamera(dive.section.interior, FORWARD.azimuth, FORWARD.lookHeight, FORWARD.radius);
  // Use the resting ship transform. Its title-screen hover eases out during the approach.
  commandModel.copy(shipRoot.matrixWorld).invert().multiply(current.sceneRoot.matrixWorld);
  const side = commandTitlePosition.clone().applyMatrix4(commandModel.clone().invert()).x < 0 ? -1 : 1;
  const pane = COMMAND_WINDOW.clone();
  pane.x *= side;
  pane.applyMatrix4(commandModel);
  const inward = new THREE.Vector3(COMMAND_IN.x * side, COMMAND_IN.y, COMMAND_IN.z).transformDirection(commandModel);
  const end = arrival.position.clone().applyMatrix4(commandModel);
  const alongside = new THREE.Vector3(4.5 * side, arrival.position.y, 20).applyMatrix4(commandModel);
  const approach = new THREE.CubicBezierCurve3(commandTitlePosition.clone(),
    commandTitlePosition.clone().lerp(pane, 0.52), pane.clone().addScaledVector(inward, -4.8), pane);
  const interior = new THREE.CubicBezierCurve3(pane, pane.clone().addScaledVector(inward, 1.44), alongside, end);
  // The short approach handle needs finer distance samples than the long fly-in.
  approach.arcLengthDivisions = 2048;
  const lead = pane.clone().addScaledVector(inward, 2);
  const entryFacing = new THREE.Quaternion().setFromRotationMatrix(lookM.lookAt(pane, lead, UP));
  const finalFacing = new THREE.Quaternion().setFromRotationMatrix(lookM.lookAt(end, arrival.target.clone().applyMatrix4(commandModel), UP));
  // The interior covers its length with constant deceleration. Convert that
  // initial speed and acceleration to the approach's normalized distance and time.
  const timeRatio = COMMAND_WINDOW_CROSSING / (1 - COMMAND_WINDOW_CROSSING);
  const windowSpeed = 2 * interior.getLength() * timeRatio / approach.getLength();
  return { approach, interior, lead, entryFacing, finalFacing, windowSpeed, windowAcceleration: -windowSpeed * timeRatio };
}

function applyCommandDive(progress) {
  commandPath ??= buildCommandPath();
  const { approach, interior, lead, entryFacing, finalFacing, windowSpeed, windowAcceleration } = commandPath;
  if (progress < COMMAND_WINDOW_CROSSING) {
    const t = progress / COMMAND_WINDOW_CROSSING;
    const remaining = 1 - t;
    // Start at rest, then meet the interior with matching speed and acceleration.
    const distance = t ** 3 * (10 - 15 * t + 6 * t * t
      - windowSpeed * remaining * (4 - 3 * t) + 0.5 * windowAcceleration * remaining * remaining);
    approach.getPointAt(distance, camera.position);
    commandFacing.setFromRotationMatrix(lookM.lookAt(camera.position, lead, UP));
    camera.quaternion.slerpQuaternions(commandTitleRotation, commandFacing, ease(t));
  } else {
    const t = (progress - COMMAND_WINDOW_CROSSING) / (1 - COMMAND_WINDOW_CROSSING);
    interior.getPointAt(t * (2 - t), camera.position);
    camera.quaternion.slerpQuaternions(entryFacing, finalFacing, ease(t));
  }
}
// The dive, inside part: from just outside the interior's entry window, through it, then curving up and turning down to the squad
// camera `pose`. s = 0..1 (ease-out, so it settles).
const entryP0 = new THREE.Vector3(), entryQ0 = new THREE.Quaternion(), entryQ1 = new THREE.Quaternion(), entryAhead = new THREE.Vector3();
function applyDeckEntry(pose, s) {
  // At the squad camera's own height and along its line: a straight glide in through the window while the view tilts down.
  const entry = interiorView.entry, slide = THREE.MathUtils.smoothstep(s, 0.35, 1); // x and height only move once through the window (they differ if you swiped to another squad before leaving)
  entryP0.set(entry.x, entry.y, entry.z + DIVE_STANDOFF + 1);
  camera.position.set(THREE.MathUtils.lerp(entry.x, pose.position.x, slide), THREE.MathUtils.lerp(entry.y, pose.position.y, slide), THREE.MathUtils.lerp(entryP0.z, pose.position.z, s));
  entryQ0.setFromRotationMatrix(lookM.lookAt(entryP0, entryAhead.copy(entryP0).setZ(entryP0.z - 10), UP));
  entryQ1.setFromRotationMatrix(lookM.lookAt(pose.position, pose.target, UP));
  camera.quaternion.slerpQuaternions(entryQ0, entryQ1, THREE.MathUtils.smoothstep(s, 0.1, 1));
  camera.up.set(0, 1, 0);
}
// Lift a room's roof off and dissolve it: lift 0 (on) .. 1 (gone).
function updateRoof(section, lift) {
  const roof = section.roof;
  if (!roof) return;
  const alpha = 1 - lift, visible = alpha > 0.02;
  roof.node.position.y = roof.baseY + lift * (section.interior?.roofLift ?? 5);
  for (const mesh of roof.meshes) mesh.visible = visible;
  for (const material of roof.materials) material.opacity = Math.max(alpha, 0.02);
  for (const shape of roof.proxies) shape.visible = !(lift > 0.02); // out of the section-ID buffer once it lifts
}

const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
function sectionAt(event) {
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set(((event.clientX - r.left) / r.width) * 2 - 1, -((event.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  // Test the rest of the ship too, so a tap on something in front of a section (such as a swaying arm) doesn't
  // select the section behind it: only the nearest hit counts.
  const hit = raycaster.intersectObjects([...current.proxyMeshes, ...(current.hitOccluders ?? [])], false)[0];
  return hit?.object.userData.section ?? null;
}
// Manual camera: with nothing selected in the orbit view, dragging rotates the camera (left/right spins
// around the ship, up/down tilts it), with a little coast after release. Auto-rotate resumes MANUAL_HOLD_SECONDS
// after the last manual adjustment, easing back in from wherever the camera was left.
const MANUAL_HOLD_SECONDS = 10;
const DRAG_RADIANS_PER_PX = 0.008, TILT_RADIANS_PER_PX = 0.005; // tilt is gentler: its range is much smaller
const ELEVATION_MIN = -0.6, ELEVATION_MAX = 1.2; // radians: a little from below up to steeply above
const autoElevation = () => Math.atan(0.1 + Math.sin(angle * 0.5) * 0.025); // the gentle bob of the auto orbit
let elevation = params.has('elev') ? Number(params.get('elev')) : autoElevation(); // ?elev= (radians) for review shots
let lastManual = -Infinity; // performance.now() seconds of the last manual adjustment
let spin = 0; // coasting angular velocity after a drag, radians per second
let autoRamp = 1; // 0..1, eases auto-rotation back in
const now = () => performance.now() / 1000;
const canRotateManually = () => !selected && view === 'orbit' && blend === 0 && !dive.section;

// Zoom: the mouse wheel and a two-finger pinch scale the camera's distance in every mode (orbit, top view,
// zoomed into a section). It counts as a manual adjustment, so auto-rotation holds as after a drag.
const ZOOM_MIN = 0.35, ZOOM_MAX = 2.0; // distance multiplier: 0.35 is ~3x closer, 2 is twice as far
let zoom = Number(params.get('zoom') ?? 1), zoomTarget = zoom; // zoom eases towards zoomTarget (wheel); a pinch sets both directly. ?zoom= sets the start (review shots)
function setMapZoom(value, immediate = false) {
  if (!mapReady()) return;
  roomView.radiusTarget = THREE.MathUtils.clamp(value, MAP_CAMERA.minRadius, MAP_CAMERA.maxRadius);
  if (immediate) roomView.radius = roomView.radiusTarget;
}
function setZoom(value, immediate = false) {
  if (roomView.section || dive.section) return; // a room has its own camera controls
  zoomTarget = THREE.MathUtils.clamp(value, ZOOM_MIN, ZOOM_MAX);
  if (immediate) zoom = zoomTarget;
  lastManual = now();
  autoRamp = 0;
}
renderer.domElement.addEventListener('wheel', (e) => {
  e.preventDefault();
  const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
  if (mapReady()) { if (!lens.goal) setMapZoom(roomView.radiusTarget * Math.exp(px * 0.0008)); }
  else setZoom(zoomTarget * Math.exp(px * 0.0008)); // wheel down: zoom out (a trackpad pinch arrives as ctrl+wheel, same rule)
}, { passive: false });

const pointers = new Map(); // active pointers, for pinch
let pinch = null; // { d0, z0 } while two fingers are down
const pointerSpread = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };

let down = null;
renderer.domElement.addEventListener('pointerdown', (e) => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* synthetic or already-released pointer */ }
  if (pointers.size >= 2) {
    // A second finger turns the gesture into a pinch: cancel whatever the first finger was doing.
    if (pointers.size === 2) pinch = { d0: Math.max(pointerSpread(), 1), z0: mapReady() ? roomView.radius : zoomTarget, map: mapReady() };
    if (down) { if (down.dragging) lastManual = now(); down.cancelled = true; }
    pressed = null;
    spin = 0;
    return;
  }
  down = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, lastT: now(), t0: now(), section: null, dragging: false, globe: false };
  current.sectionByKey?.['command-control']?.stations?.setPressed(stationAt(e.clientX, e.clientY));
  const map = mapReady() && holo();
  if (map?.globeActive) {
    const r = renderer.domElement.getBoundingClientRect(), g = map.globeScreen(camera, { width: r.width, height: r.height });
    down.globe = Math.hypot(e.clientX - r.left - g.x, e.clientY - r.top - g.y) < g.radius * 1.35 + 24;
  }
  pressed = null;
  spin = 0;
});
// Swipe (with a section selected): move to the nearest section in that direction on screen. Like a carousel,
// content follows the finger, so swiping left brings in the section to the right. Directions come from where the
// sections are on screen right now, so they follow the camera: up/down along the ship in the top view, and
// changing as the orbit turns.
const SWIPE_MIN_PX = 40;
const MAX_SWIPE_ANGLE = THREE.MathUtils.degToRad(60); // candidates must lie within this of the swipe direction
function screenPoint(section) {
  const p = section.anchor.clone();
  current.idModel.localToWorld(p);
  p.project(camera);
  const r = renderer.domElement.getBoundingClientRect();
  return new THREE.Vector2((p.x + 1) / 2 * r.width, (1 - p.y) / 2 * r.height);
}
function sectionInDirection(from, dir) {
  const origin = screenPoint(from);
  let best = null, bestScore = Infinity;
  for (const s of current.sections) {
    if (s === from) continue;
    const v = screenPoint(s).sub(origin);
    const len = v.length();
    if (len < 1) continue;
    const angle = Math.acos(THREE.MathUtils.clamp(v.dot(dir) / len, -1, 1));
    if (angle > MAX_SWIPE_ANGLE) continue;
    const score = len * (1 + 2 * angle); // prefer close and straight ahead
    if (score < bestScore) { best = s; bestScore = score; }
  }
  return best;
}
function releasePointer(e) {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = null;
}
renderer.domElement.addEventListener('pointerup', (e) => {
  releasePointer(e);
  pressed = null;
  current.sectionByKey?.['command-control']?.stations?.setPressed(null);
  if (deckReady() && down && e.pointerId === down.id && !down.cancelled) { // swipe left/right: move between squads
    const sx = e.clientX - down.x;
    if (Math.abs(sx) >= SWIPE_MIN_PX && Math.abs(sx) > Math.abs(e.clientY - down.y)) interiorView.focus(interiorView.index + (sx < 0 ? 1 : -1));
  }
  if (down && e.pointerId === down.id && mapReady()) {
    // A tap on the hologram: one finger, short and still, never part of a pinch or a drag.
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (down.globe && down.dragging && !down.cancelled) holo()?.dragGlobe(0, 0, { x: down.vx ?? 0, y: down.vy ?? 0 });
    if (down.dragging) emit('pose', holo()?.pose);
    else if (!down.cancelled && moved < 10 && now() - down.t0 < 0.8 && !jump && !settle) pickAt(e.clientX, e.clientY);
  }
  if (roomView.section || dive.section) { down = null; return; } // taps inside a room go to the hologram map (above)
  if (!down || e.pointerId !== down.id) return;
  const dx = e.clientX - down.x, dy = e.clientY - down.y, moved = Math.hypot(dx, dy);
  if (down.cancelled) {
    // part of a pinch: no tap, swipe or coast
  } else if (down.dragging) {
    lastManual = now(); // the camera was rotated by hand: coast, then hold for MANUAL_HOLD_SECONDS
  } else if (moved < 12) {
    // Taps on the hull do nothing in the game: the 2D menu drives the rooms.
  } else if (selected && moved >= SWIPE_MIN_PX) {
    const next = sectionInDirection(selected, new THREE.Vector2(-dx, -dy).normalize());
    if (next) selected = next;
  }
  down = null;
});
renderer.domElement.addEventListener('pointercancel', (e) => {
  releasePointer(e);
  pressed = null;
  if (down?.dragging) lastManual = now();
  if (down && e.pointerId === down.id) down = null;
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!down && e.pointerType === 'mouse') { // hover glow on a menu workstation (mouse only)
    const id = stationAt(e.clientX, e.clientY);
    current.sectionByKey?.['command-control']?.stations?.setHover(id);
    renderer.domElement.style.cursor = id ? 'pointer' : '';
  }
  if (pinch && pointers.size >= 2) {
    const distance = pinch.z0 * pinch.d0 / Math.max(pointerSpread(), 1);
    if (pinch.map) { if (!lens.goal) setMapZoom(distance, true); }
    else setZoom(distance, true); // fingers apart: zoom in
    return;
  }
  if (down && e.pointerId === down.id) {
    if (down.cancelled) return;
    if (mapReady()) {
      if (jump || settle) return; // travel owns the camera
      if (lens.goal && !down.globe) return; // a close-up holds still: only the globe turns
      if (!down.dragging && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8) return;
      down.dragging = true;
      const r = renderer.domElement.getBoundingClientRect();
      if (down.globe) { // a drag that starts on the globe turns the globe, not the room
        const t = now(), dt = Math.max(t - down.lastT, 1 / 120), dx = (e.clientX - down.lastX) / r.width, dy = (e.clientY - down.lastY) / r.height;
        down.vx = THREE.MathUtils.lerp(down.vx ?? 0, dx / dt, 0.5); down.vy = THREE.MathUtils.lerp(down.vy ?? 0, dy / dt, 0.5);
        holo()?.dragGlobe(dx, dy);
        down.lastX = e.clientX; down.lastY = e.clientY; down.lastT = t;
        return;
      }
      // One screen-width swipe moves half a lap, independent of device pixels; the slow auto orbit pauses meanwhile.
      roomView.azimuth -= (e.clientX - down.lastX) / r.width * Math.PI;
      roomView.lookHeight = THREE.MathUtils.clamp(roomView.lookHeight + (e.clientY - down.lastY) / r.height * 2, ...LOOK_HEIGHT);
      down.lastX = e.clientX; down.lastY = e.clientY;
      return;
    }
    if (roomView.section) return; // ignore gestures during entry/exit
    if (!down.dragging && canRotateManually() && Math.hypot(e.clientX - down.x, e.clientY - down.y) >= 12) {
      down.dragging = true;
      pressed = null;
    }
    if (down.dragging) {
      const ddx = e.clientX - down.lastX, ddy = e.clientY - down.lastY, t = now(), dt = Math.max(t - down.lastT, 1 / 120);
      angle += ddx * DRAG_RADIANS_PER_PX; // drag right: the camera swings right around the ship
      elevation = THREE.MathUtils.clamp(elevation + ddy * TILT_RADIANS_PER_PX, ELEVATION_MIN, ELEVATION_MAX); // drag down: look from higher
      spin = THREE.MathUtils.lerp(spin, (ddx * DRAG_RADIANS_PER_PX) / dt, 0.5);
      down.lastX = e.clientX; down.lastY = e.clientY; down.lastT = t;
      lastManual = t;
      autoRamp = 0;
    }
    return;
  }
});

// Test hook for the screenshot script: a section's centre on screen in CSS pixels, and the selection.
window.__menu = {
  sectionScreenPoint(key) {
    const p = current.sectionByKey[key].center.clone();
    current.idModel.localToWorld(p);
    p.project(camera);
    const r = renderer.domElement.getBoundingClientRect();
    return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height };
  },
  get selected() { return selected?.key ?? null; },
  // Which section a swipe would move to from the selected one (dx, dy: the finger's movement in px).
  swipeTarget(dx, dy) { return selected ? sectionInDirection(selected, new THREE.Vector2(-dx, -dy).normalize())?.key ?? null : null; },
  get sections() { return current.sections.map((s) => s.key); },
  get ship() { return current.key; },
  modelPointOnScreen(x, y, z) { // review aid: where a point of the ship's model lands on screen, in CSS px
    const p = new THREE.Vector3(x, y, z); current.sceneRoot.localToWorld(p); p.project(camera);
    const r = renderer.domElement.getBoundingClientRect();
    return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height };
  },
  enterRoom: (key) => enterRoom(current.sectionByKey[key]),
  leaveRoom,
  setRoomView(v) { Object.assign(roomView, v); roomView.radiusTarget = v.radius ?? roomView.radiusTarget; }, // review aid: place the room camera ({ azimuth, radius, lookHeight })
  get room() { return { key: roomView.section?.key ?? null, p: roomView.p, goal: roomView.goal, model: roomView.section?.roomModel?.group.name ?? null, azimuth: roomView.azimuth, lookHeight: roomView.lookHeight, radius: roomView.radius, radiusTarget: roomView.radiusTarget, holoMeshes: roomView.section?.roomModel?.holoMeshes ?? 0, ticker: roomView.section?.roomModel?.ticker ?? null, buttons: roomView.section?.roomModel?.buttons ?? 0 }; },
  holdRoom(p) { roomView.hold = p; }, // freeze the transition at p (null lets it run), for review shots
  setInteriorCamera(position, target, fov) { interiorOverride = position ? { position: new THREE.Vector3(...position), target: new THREE.Vector3(...target), fov } : null; },
  enterDeck: (key) => enterDeck(current.sectionByKey[key]),
  leaveDeck,
  get cameraPose() { return { position: camera.position.toArray(), quaternion: camera.quaternion.toArray(),
    modelPosition: current.sceneRoot.worldToLocal(camera.position.clone()).toArray() }; }, // review aid
  get dive() { return { key: dive.section?.key ?? null, p: dive.p, goal: dive.goal }; },
  holdDive(p) { dive.hold = p; }, // freeze the dive at p (null lets it run), for review shots
  showInterior(key) { if (key) { dive.section = current.sectionByKey[key]; dive.p = dive.goal = 1; } else { dive.section = null; dive.p = dive.goal = 0; } }, // jump straight inside / back out
  get interior() { return interiorView ? { soldiers: interiorView.soldierCount, squad: interiorView.index, squads: interiorView.layout.formations.length } : null; },
  placeExterior: (spec) => exterior.place(spec),
  setExteriorWorld: (world) => exterior.setWorld(world), // review aid: show a world outside ({ id, appearance? })
  get map() { return { ready: mapReady(), travelling: !!jump, settling: !!settle, world: exterior.worldKey, shipLocation: holo()?.shipLocation ?? null, bodies: holo()?.bodies ?? [], sites: holo()?.sites ?? [], globe: holo()?.globeActive ?? false, pose: holo()?.pose ?? null, frame: holo()?.frame ?? null }; },
  globeScreen() { const map = holo(), r = screen.getBoundingClientRect(); if (!map) return null; const g = map.globeScreen(camera, { width: r.width, height: r.height }); return { x: g.x + r.left, y: g.y + r.top, radius: g.radius }; },
  mapTargets() { const map = holo(); return map ? map.targets(camera, { width: screen.clientWidth, height: screen.clientHeight }).map(t => ({ ...t, x: t.x + screen.getBoundingClientRect().left, y: t.y + screen.getBoundingClientRect().top })) : []; },
  setOrbit(a, e) { angle = a; if (e !== undefined) elevation = e; lastManual = now(); autoRamp = 0; }, // review aid: hold the title camera at an angle
  get camera() { return { angle, elevation, zoom, manual: now() - lastManual < MANUAL_HOLD_SECONDS || !!down?.dragging }; },
  // Section ID under a CSS-pixel point, read back from the ID buffer (debugging aid).
  idAt(x, y) {
    const dpr = renderer.getPixelRatio(), px = new Uint8Array(4);
    renderer.readRenderTargetPixels(idTarget, Math.round(x * dpr), Math.round(idTarget.height - y * dpr), 1, 1, px);
    return px[0];
  },
  strengths: () => [...outlinePass.uniforms.strengths.value.slice(0, 8)],
};

// Keep an animated ship's ID-buffer occluders on its moving parts: each occluder takes its source mesh's
// transform relative to the model root, which matches how the occluders sit under idModel.
const rootInverse = new THREE.Matrix4();
function syncOccluders(ship) {
  ship.gltfScene.updateMatrixWorld(true);
  rootInverse.copy(ship.gltfScene.matrixWorld).invert();
  for (const occluder of ship.occluders) occluder.matrix.multiplyMatrices(rootInverse, occluder.userData.source.matrixWorld);
}

// ---------------------------------------------------------------------------------------------
// The hologram map and travel. The frontend passes immutable view data down (setMap) and gets ids back ('select');
// everything is tagged with the view's token so a pick made against an older map is recognisably stale.
// ---------------------------------------------------------------------------------------------
const holo = () => current.sectionByKey?.['command-control']?.roomModel?.holoMap ?? null;
let mapView = null, mapApplied = null, pendingSite = null;
function pickAt(clientX, clientY) {
  const map = holo();
  if (!map || !mapView) return;
  const r = renderer.domElement.getBoundingClientRect();
  let best = null, bestDistance = Infinity;
  for (const target of map.targets(camera, { width: r.width, height: r.height })) {
    if (!target.visible) continue;
    const d = Math.hypot(clientX - r.left - target.x, clientY - r.top - target.y);
    // Nearest wins, then the one in front.
    if (d < target.radius && (d < bestDistance - 4 || (Math.abs(d - bestDistance) <= 4 && target.depth < best.depth))) { best = target; bestDistance = d; }
  }
  // Nothing on the table: a tap on a menu workstation opens it.
  const station = !best ? stationAt(clientX, clientY) : null;
  if (station) { emit('station', station); return; }
  emit('select', { kind: best?.kind ?? null, id: best?.id ?? null, token: mapView.token, x: clientX, y: clientY });
}
// The menu workstations (station-screens.js): picked by an enlarged box round each console, only from the room camera.
const stationBox = new THREE.Box3(), stationHit = new THREE.Vector3();
function stationAt(clientX, clientY) {
  const screens = current.sectionByKey?.['command-control']?.stations;
  if (!screens || lens.goal || lens.cur || !mapReady()) return null;
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set((clientX - r.left) / r.width * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  camera.updateMatrixWorld();
  raycaster.setFromCamera(pointer, camera);
  current.sceneRoot.updateWorldMatrix(true, false);
  let best = null, bestDistance = Infinity;
  for (const station of screens.stations) {
    stationBox.copy(station.hitBox).applyMatrix4(current.sceneRoot.matrixWorld);
    if (!raycaster.ray.intersectBox(stationBox, stationHit)) continue;
    const d = stationHit.distanceTo(raycaster.ray.origin);
    if (d < bestDistance) { best = station.id; bestDistance = d; }
  }
  return best;
}
/** Where each menu workstation's screen is on screen (CSS px in the scene element), for its accessible button. */
// `side`: off screen to the left (-1) or right (1), from the camera's own view space (so behind the camera works too).
const stationPoint = new THREE.Vector3(), stationView = new THREE.Vector3();
function stationTargetsOnScreen(w, h) {
  const screens = current.sectionByKey?.['command-control']?.stations;
  if (!screens) return [];
  return screens.stations.map((station) => {
    stationPoint.copy(station.center).applyMatrix4(current.sceneRoot.matrixWorld);
    stationView.copy(stationPoint).applyMatrix4(camera.matrixWorldInverse);
    stationPoint.project(camera);
    const onScreen = stationView.z < 0 && Math.abs(stationPoint.x) < 0.92 && Math.abs(stationPoint.y) < 0.92;
    return { id: station.id, x: (stationPoint.x + 1) / 2 * w, y: (1 - stationPoint.y) / 2 * h,
      visible: !lens.goal, side: onScreen ? 0 : stationView.x < 0 ? -1 : 1,
      angle: Math.atan2(stationView.x, -stationView.z) };
  });
}
// Travel: face the windows, then the jump plays outside the ship (jump-vortex.js): a vortex opens ahead, the ship runs
// down the wormhole, and the light at its end whites out the view; at that peak the world outside and the table change
// unseen, then the ship comes out the other side. Reduced motion: a short dark fade over the same peak.
let jump = null, jumpFov = 0, jumpShake = 0, jumpView = null;
function startJump(world, { quick = false, stay = false, onPeak, onPunch, onBurst } = {}) {
  jump?.resolve(false);
  const reduced = !!roomReduceMotion?.matches;
  return new Promise((resolve) => {
    const job = { world, onPeak, onPunch, onBurst, punched: false, burst: false, stages: JUMP_STAGES[reduced ? 'reduced' : quick ? 'quick' : 'normal'], reduced, t: 0, running: false, swapped: false, waiting: false, resolve };
    jump = job;
    // From a close-up or turned away from the windows: ease back to the forward view first (lens and orbit together).
    // `stay` keeps the camera where it is (an Attack from a planet's close-up jumps while still looking at the planet).
    const seconds = quick ? 0.4 : 0.8;
    const unlens = !stay && (lens.goal || lens.cur) ? setLens(null, seconds) : Promise.resolve(true);
    void Promise.all([unlens, stay ? true : settleTo(FORWARD, atForward() ? 0 : seconds)]).then(() => {
      if (jump !== job) return;
      job.running = true;
      jumpView = null; // placed on the next frame, from the camera as it stands facing the windows
    });
  });
}
/** True while the jump fully covers the view: the world, the table and the camera can change unseen. */
const jumpCovered = () => !!jump?.swapped && jump.t <= jumpPeak(jump.stages);
let jumpNow = jumpLevels(0, JUMP_STAGES.normal, false);
function stepJump(dt) {
  const job = jump;
  if (!job?.running) { jumpNow = jumpLevels(0, JUMP_STAGES.normal, false); return; }
  // An onPeak that returns a promise holds the jump at its peak (fully covered) until it settles.
  if (!job.waiting) job.t += dt;
  const peak = jumpPeak(job.stages), end = jumpEnd(job.stages);
  if (!job.swapped && job.t >= peak) {
    job.swapped = true; job.t = peak;
    exterior.setWorld(job.world);
    const pending = job.onPeak?.();
    if (pending && typeof pending.then === 'function') {
      job.waiting = true;
      const release = () => { job.waiting = false; };
      pending.then(release, release);
    }
  }
  const t = job.t;
  if (!job.punched && t >= job.stages.open + job.stages.tunnel) { job.punched = true; job.onPunch?.(); }
  jumpNow = jumpLevels(t, job.stages, job.reduced);
  if (!job.burst && t > peak) { job.burst = true; job.onBurst?.(); }
  if (t >= end) { jump = null; job.resolve(true); jumpNow = jumpLevels(0, job.stages, false); }
}
function stepSettle(dt) {
  if (!settle) return;
  settle.p = Math.min(1, settle.p + dt / settle.seconds);
  const k = ease(settle.p), { from, to } = settle;
  roomView.azimuth = THREE.MathUtils.lerp(from.azimuth, to.azimuth, k);
  roomView.radius = roomView.radiusTarget = THREE.MathUtils.lerp(from.radius, to.radius, k);
  roomView.lookHeight = THREE.MathUtils.lerp(from.lookHeight, to.lookHeight, k);
  if (settle.p >= 1) { const done = settle.resolve; settle = null; done(true); }
}

const listeners = { arrived: new Set(), left: new Set(), select: new Set(), targets: new Set(), pose: new Set(), station: new Set() };
const emit = (name, value) => { for (const fn of listeners[name]) fn(value); };
function enterCommand() {
  const section = current.sectionByKey?.['command-control'];
  if (!section || dive.section || roomView.section) return false;
  void ensureRoom(section);
  commandTitlePosition.copy(camera.position);
  commandTitleRotation.copy(camera.quaternion);
  commandPath = null;
  commandExitPose = null;
  dive.section = section; dive.p = 0; dive.goal = 1;
  spin = 0; selected = null; setView('orbit');
  return true;
}
function leaveCommand() {
  const section = roomView.section;
  if (jump || settle) return false;
  if (!section || dive.section || !mapReady()) return false;
  if (lens.goal) return false; // close-ups come back to the room first
  if (lens.cur) { lens.p = 1; lens.cur = lens.from = null; lens.resolve?.(true); lens.resolve = null; if (camera.view?.enabled) camera.clearViewOffset(); }
  commandExitPose = mapRoomCamera(section.interior, roomView.azimuth, roomView.lookHeight, roomView.radius);
  commandPath = null;
  dive.section = section; dive.p = 1; dive.goal = 0;
  return true;
}
function stepCommandDive() {
  const s = dive.section;
  if (dive.goal === 1 && !s.roomModel) dive.p = Math.min(dive.p, COMMAND_WINDOW_CROSSING - 0.001);
  const inside = dive.p >= COMMAND_WINDOW_CROSSING;
  if (inside && roomView.section !== s) {
    enterRoom(s);
    Object.assign(roomView, FORWARD);
    roomView.radiusTarget = FORWARD.radius;
    roomView.p = 1;
  }
  else if (!inside && roomView.section === s) { roomView.section = null; roomView.p = roomView.goal = 0; selected = null; }
  if (dive.p === 1 && dive.goal === 1) {
    dive.section = null; dive.p = dive.goal = 0;
    firstOrbit = true;
    emit('arrived');
  }
  else if (dive.p === 0 && dive.goal === 0) { dive.section = null; commandExitPose = null; emit('left'); }
}

const ROOM_ORBIT_SPEED = 2 * Math.PI / 90; // rad/s: one lap of the map in a minute and a half
const ROOM_ORBIT_HOLD_SECONDS = 4; // after a manual drag of the room camera
// On the clear table (the presenter turns it on: idleOrbit) the camera slowly circles the map, so the player sees the
// room turns and comes across the workstations. Off under a close-up, a settle, a jump or a drag (eases back after).
let idleOrbitOn = false;
// The first lap starts the moment the camera's entrance ends, at full speed (no hold, no ease-in, before the menu fades
// in). The first drag or close-up ends it; from then on the orbit waits ROOM_ORBIT_HOLD_SECONDS and eases back in.
let firstOrbit = false;
const roomReduceMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const smoothRamp = (x) => x * x * (3 - 2 * x);
let roomOrbitRamp = 0;
const clock = new THREE.Clock();
const plumeInverse = new THREE.Matrix4(), plumeTip = new THREE.Vector3();
let raf = 0, active = true, disposed = false;
const schedule = () => { raf = active && !disposed ? requestAnimationFrame(frame) : 0; };
function frame() {
  const dt = Math.min(clock.getDelta(), 0.1), t = clock.elapsedTime;
  if (!current.loaded) { schedule(); return; }
  blend = THREE.MathUtils.clamp(blend + (view === 'top' ? 1 : -1) * dt / TRANSITION_SECONDS, 0, 1);
  // Room progress: drives the zoom, roof, lights, camera swing and overlay (see WINDOWS in room-view.js).
  if (roomView.section) {
    roomView.p = roomView.hold ?? THREE.MathUtils.clamp(roomView.p + (roomView.goal ? 1 : -1) * dt / ROOM_SECONDS, 0, 1);
    if (roomView.p === 0 && roomView.goal === 0) { roomView.section = null; selected = null; } // fully back out: the ship view is free again
  }
  if (dive.section) {
    const skip = dive.section.interior && roomReduceMotion?.matches;
    dive.p = dive.hold ?? (skip ? dive.goal : THREE.MathUtils.clamp(dive.p + (dive.goal ? 1 : -1) * dt / DIVE_SECONDS, 0, 1));
    if (dive.section.interior) stepCommandDive();
    else {
      const inside = dive.p >= DIVE_SWAP;
      if (inside !== !!interiorView) setInterior(inside ? dive.section.key : null); // the swap, under the flash
      if (dive.p === 0 && dive.goal === 0) dive.section = null;
    }
  }
  const dp = dive.section ? dive.p : 0;
  const rp = roomView.section ? roomView.p : 0;
  const commandDive = !!dive.section?.interior;
  stepSettle(dt);
  stepJump(dt);
  exterior.setWarp(jumpNow.tunnel, jumpNow.speed);
  jumpFov = jumpNow.fov;
  jumpShake = jumpNow.shake;
  const map = holo();
  if (map && mapView && mapView !== mapApplied) {
    map.setView(mapView, camera);
    if (jumpCovered()) map.settleMode(); // arriving under the vortex: the globe is simply there when it clears
    mapApplied = mapView;
  }
  // A site focused before its globe was built (the same render that set the view) turns to the front now.
  if (map && pendingSite && map.sites.includes(pendingSite)) { map.focus(pendingSite, camera); pendingSite = null; }
  if (roomView.section) {
    const limit = roomView.section.roomModel.maxCameraRadius(roomView.azimuth, roomView.section.interior.floorY);
    // Enforce clearance immediately while orbiting, and ease wheel zoom within that limit.
    const distance = Math.min(roomView.radiusTarget, limit);
    roomView.radius = Math.min(limit, THREE.MathUtils.lerp(roomView.radius, distance, 1 - Math.exp(-dt * 14)));
  }
  // Inside C&C the camera slowly circles the map on its own. A drag takes over; it eases back in a few seconds after.
  if (firstOrbit && (down?.dragging || lens.goal || jump || settle || !roomView.section)) firstOrbit = false;
  if ((idleOrbitOn || firstOrbit) && mapReady() && !dive.section && !lens.goal && !settle && !jump && !down?.dragging && !params.has('still') && !roomReduceMotion?.matches) {
    roomOrbitRamp = firstOrbit ? 1 : now() - lastManual < ROOM_ORBIT_HOLD_SECONDS ? 0 : Math.min(1, roomOrbitRamp + dt / 2.5);
    roomView.azimuth += ROOM_ORBIT_SPEED * smoothRamp(roomOrbitRamp) * dt;
  } else roomOrbitRamp = 0;
  if (roomView.section) focusBlend = 0; // the room's own camera move does the zooming (see applyRoomCamera)
  else focusBlend = THREE.MathUtils.clamp(focusBlend + (selected ? 1 : -1) * dt / FOCUS_SECONDS, 0, 1);
  const k = ease(blend), f = ease(focusBlend);
  // Auto-rotation pauses in the top view and for MANUAL_HOLD_SECONDS after a manual adjustment, then eases back in.
  const dragging = !!down?.dragging;
  if (!dragging && spin) { angle += spin * dt; spin *= Math.exp(-dt * 4); if (Math.abs(spin) < 0.002) spin = 0; }
  const manualHold = dragging || now() - lastManual < MANUAL_HOLD_SECONDS;
  if (!commandDive && !params.has('still') && blend === 0 && !manualHold) {
    autoRamp = Math.min(1, autoRamp + dt / 2);
    const r = ease(autoRamp);
    const orbiting = (1 - windowOf(dp, [0, 0.15])) * (1 - windowOf(rp, [0, 0.15])); // the dive stops the orbit
    titleClock += dt * r * orbiting;
    const swayTo = TITLE_ANGLE + TITLE_SWAY * Math.sin(titleClock * ORBIT_SPEED / TITLE_SWAY);
    angle += wrapAngle(swayTo - angle) * (1 - Math.exp(-dt * 0.6 * r * orbiting));
    elevation += (autoElevation() - elevation) * (1 - Math.exp(-dt * 1.2 * r * orbiting)); // drift back to the default tilt
  }

  // Gentle hover in orbit; held still in the top view.
  // The dive and the room hold the ship still. Both count: the C&C dive ends (dp drops 1 -> 0 in one frame) with the room
  // already open, and keying on the dive alone snapped the hover and roll back on at arrival, a visible hop.
  const still = 1 - windowOf(Math.max(dp, rp), [0, 0.25]);
  shipRoot.position.y = Math.sin(t * 0.6) * current.hover * (1 - k) * still;
  shipRoot.rotation.z = Math.sin(t * 0.4) * 0.015 * (1 - k) * still;
  // Arm sway; the arms settle to their rest pose as the camera goes overhead (k = top-view blend).
  if (current.arms) {
    current.arms.intensity = 1 - k;
    current.arms.update(t);
  }
  // Afterburners flare while their arm tip rises and die down while it sinks. Vertical speed is measured in the
  // model's own Y-up space (so the hover bob and ship turning don't count) and scaled by each flame's recent peak.
  if (current.plumes && dt > 0) {
    current.gltfScene.updateMatrixWorld(true);
    plumeInverse.copy(current.gltfScene.matrixWorld).invert();
    for (const [i, p] of current.plumes.entries()) {
      const u = p.userData.plume;
      const y = plumeTip.setFromMatrixPosition(p.matrixWorld).applyMatrix4(plumeInverse).y;
      const vy = u.lastY === null ? 0 : (y - u.lastY) / dt;
      u.lastY = y;
      u.peak = Math.max(u.peak * Math.exp(-dt * 0.2), Math.abs(vy), 0.2);
      const target = 1 + 0.75 * THREE.MathUtils.clamp(vy / u.peak, -1, 1); // 0.25 (sinking) .. 1.75 (rising)
      u.flare += (target - u.flare) * (1 - Math.exp(-dt * 6));
      const flicker = 0.9 + 0.1 * Math.sin(t * 11.5 + i * 1.7);
      p.scale.set(0.75 + 0.25 * u.flare, u.flare * flicker, 0.75 + 0.25 * u.flare);
      p.material.opacity = (u.core ? 0.75 : 0.32) * THREE.MathUtils.clamp(0.35 + 0.65 * u.flare, 0.2, 1.3) * flicker;
    }
  }
  // Rings: their own clock slows to a stop as the camera goes overhead, so they freeze in place. (Their
  // intensity setting scales the total angle turned, which would whip them backwards through every turn.)
  if (current.rings) {
    current.ringTime += dt * (1 - k);
    current.rings.update(current.ringTime);
  }
  if (current.arms || current.rings) syncOccluders(current);
  current.sceneRoot.updateWorldMatrix(true, false);
  shellClipModel.constant = rp > 0 && windowOf(rp, WINDOWS.roof) > 0 ? SHELL_CUT_Y : 1000; // the solid band is cut open once the roof is lifting
  shellClipWorld.copy(shellClipModel).applyMatrix4(current.sceneRoot.matrixWorld);
  for (const s of current.sections) {
    const mine = s === roomView.section;
    updateRoof(s, mine ? windowOf(rp, WINDOWS.roof) : 0);
    s.roomModel?.update(mine ? windowOf(rp, WINDOWS.lights) : 0, camera, dt);
    s.stations?.update(mine ? windowOf(rp, WINDOWS.lights) : 0, t);
    // Exterior plan-view edges use an unclipped shared material. Hide those with the replaced shell.
    for (const mesh of s.shellMeshes ?? []) for (const child of mesh.children) {
      if (child.isLineSegments) child.visible = !mine || windowOf(rp, WINDOWS.roof) === 0;
    }
  }
  topbar.style.opacity = String(1 - windowOf(Math.max(rp, dp), [0, 0.3]));
  topbar.style.pointerEvents = rp > 0 || dp > 0 ? 'none' : '';
  overlay.setProgress(dive.section ? (dp >= 0.85 ? 0.8 + 0.2 * windowOf(dp, [0.85, 1]) : 0) : rp);
  const flashTiming = commandDive ? COMMAND_FLASH : DIVE_FLASH;
  flash.style.opacity = String(windowOf(dp, flashTiming.up) * (1 - windowOf(dp, flashTiming.down)));
  idRoot.position.copy(shipRoot.position);
  idRoot.rotation.copy(shipRoot.rotation);
  idScene.updateMatrixWorld();

  // Glide between sections when the selection changes; keep the last one while zooming out.
  if (selected) {
    const s = 1 - Math.exp(-dt * 5);
    focusCenter.lerp(selected.center, s);
    focusRadius += (selected.radius - focusRadius) * s;
  }
  focusWorld.copy(focusCenter);
  current.idModel.localToWorld(focusWorld);

  // Ease the framing towards the current ship's size (snapping after a ship switch).
  const fitOrbit = orbitFit(current), fitTop = topFit(current), sf = framing.ready ? 1 - Math.exp(-dt * 3) : 1;
  framing.orbit += (fitOrbit - framing.orbit) * sf;
  framing.top += (fitTop - framing.top) * sf;
  framing.ready = true;
  target.set(0, 0, 0).lerp(focusWorld, f);

  // Zoomed-in distances: far enough that the section's bounding sphere fits across the narrow portrait screen.
  const focusWidth = focusRadius * 2 * FOCUS_FRAME;
  const focusOrbitR = focusWidth / (2 * Math.tan(THREE.MathUtils.degToRad(ORBIT_FOV) / 2) * camera.aspect);
  zoom += (zoomTarget - zoom) * (1 - Math.exp(-dt * 12));
  const orbitR = THREE.MathUtils.lerp(framing.orbit, focusOrbitR, f) * zoom;
  const el = THREE.MathUtils.lerp(elevation, Math.atan(0.3), f); // zoomed in: a fixed, slightly raised angle
  orbitPos.set(Math.cos(angle) * Math.cos(el) * orbitR, Math.sin(el) * orbitR, Math.sin(angle) * Math.cos(el) * orbitR);

  const tanHalf = Math.tan(THREE.MathUtils.degToRad(TOP_FOV) / 2);
  const shipTopHeight = framing.top;
  const focusTopHeight = focusWidth / (2 * tanHalf * camera.aspect);
  const topHeight = THREE.MathUtils.lerp(shipTopHeight, focusTopHeight, f) * zoom;
  topPos.set(0, topHeight, 0).addScaledVector(current.topUp, -0.0001); // tiny tilt keeps lookAt stable straight down

  // Narrow the lens and pull back together, so the ship's size on screen changes smoothly.
  const interiorPose = interiorView ? interiorView.step(dt, camera.aspect) : null;
  const entryS = dive.section ? 1 - Math.pow(1 - THREE.MathUtils.clamp((dive.p - DIVE_SWAP) / (1 - DIVE_SWAP), 0, 1), 3) : 1;
  const fov = roomView.section ? THREE.MathUtils.lerp(ORBIT_FOV, MAP_CAMERA.fov, windowOf(rp, WINDOWS.camera)) : interiorView ? (interiorOverride?.fov ?? THREE.MathUtils.lerp(ORBIT_FOV, interiorPose.fov, entryS)) : THREE.MathUtils.lerp(ORBIT_FOV, TOP_FOV, k);
  const kicked = commandDive ? THREE.MathUtils.lerp(ORBIT_FOV, MAP_CAMERA.fov, windowOf(dp, [0.29, COMMAND_WINDOW_CROSSING])) : fov + (roomView.section ? jumpFov : 0);
  if (camera.fov !== kicked) { camera.fov = kicked; camera.updateProjectionMatrix(); }
  // Interpolate direction and distance separately, keeping the camera off the ship's line of travel.
  const dist = THREE.MathUtils.lerp(orbitPos.length(), topHeight, k);
  camera.position.lerpVectors(orbitPos.normalize(), topPos.normalize(), k).normalize().multiplyScalar(dist).add(target);
  camera.up.lerpVectors(orbitUp, current.topUp, k).normalize();
  camera.lookAt(target);
  const swing = windowOf(rp, WINDOWS.camera);
  if (commandDive) applyCommandDive(dp);
  else if (swing > 0) applyRoomCamera(swing);
  if (dive.section && !commandDive && !interiorView && dp > 0) applyDiveExterior(diveApproach(THREE.MathUtils.clamp(dp / DIVE_SWAP, 0, 1))); // flying at the window
  if (interiorView) { // the interior's own camera: through the entry window and up to the squad view
    if (interiorOverride) {
      camera.position.copy(interiorOverride.position);
      camera.up.set(0, 1, 0);
      camera.lookAt(interiorOverride.target);
    } else applyDeckEntry(interiorPose, entryS);
  }
  if (roomView.section && swing >= 1 && !commandDive) stepLens(dt);
  else if (lens.goal || lens.cur) { lens.goal = null; lens.p = 1; lens.cur = lens.from = null; lens.resolve?.(false); lens.resolve = null; if (camera.view?.enabled) camera.clearViewOffset(); }
  if (jump?.running && !jumpView && !jump.reduced) { vortex.place(camera); exterior.aimWarp(vortex.axisFrom, vortex.centre); jumpView = true; } // the vortex opens ahead of where the camera faces
  vortex.update({ active: !!jump?.running, levels: jumpNow, time: t, aspect: camera.aspect, reduced: !!jump?.reduced, camera });
  jumpLight.intensity = jumpNow.glow * 2.2 + vortex.flicker * 5;
  jumpLight.color.setRGB(0.54 + 0.3 * vortex.flicker, 0.3 + 0.7 * vortex.flicker, 1 - 0.7 * vortex.flicker);
  if (jumpShake > 0.001) { // the ship bucks: a small, fast jolt of the camera (the room shakes with the view)
    const a = 0.006 * jumpShake;
    camera.rotateX(a * Math.sin(t * 53.1) * Math.sin(t * 7.3));
    camera.rotateY(a * Math.sin(t * 61.7 + 1.3) * Math.cos(t * 5.1));
  }

  // Outline strengths: every section faint; the selected one pulses slowly; a pressed one flashes bright.
  const strengths = outlinePass.uniforms.strengths.value;
  const pulse = OUTLINE_SELECTED + OUTLINE_PULSE * Math.sin(t * (2 * Math.PI / 3));
  outlinePass.uniforms.selectedId.value = selected?.id ?? 0;
  strengths.fill(0);
  const outlineFade = 1 - windowOf(rp, WINDOWS.outline);
  for (const s of current.sections) strengths[s.id] = outlineFade * (s === pressed ? OUTLINE_PRESSED : s === selected ? pulse : OUTLINE_UNSELECTED);

  edgeMaterial.opacity = 0.75 * k;
  edgeMaterial.visible = k > 0.01;
  roofEdgeMaterial.opacity = 0.75 * k * (roomView.section?.roof ? THREE.MathUtils.clamp(1 - windowOf(rp, WINDOWS.roof), 0, 1) : 1);
  roofEdgeMaterial.visible = k > 0.01;
  const titleWorld = commandDive ? 1 - windowOf(dp, [0.40, 0.82]) : roomView.section || interiorView ? 0 : 1;
  exterior.update(t, !roomReduceMotion?.matches, titleWorld, titleWorldDrop);
  updateAccentLights(t, params.get('lights') !== '0');
  // The room has neutral local lighting; ease away from the strong pink exterior key, then restore it on Back.
  const roomLight = windowOf(rp, WINDOWS.lights);
  if (!interiorView) {
    key_.intensity = LIGHT_BASE.key * (1 - 0.9 * roomLight);
    rim.intensity = LIGHT_BASE.rim * (1 - 0.9 * roomLight);
    hemi.intensity = LIGHT_BASE.hemi;
    under.intensity = LIGHT_BASE.under;
  }
  // Inside a room the ship's sweeping lights would wash over the walls: fade them down as the camera swings in.
  if (rp > 0 || interiorView || dp > 0) {
    const calm = interiorView ? 0 : 1 - 0.9 * Math.max(windowOf(rp, WINDOWS.camera), windowOf(dp, [0, DIVE_SWAP]));
    washUniforms.uWashColor.value.multiplyScalar(calm);
    for (const sp of SPOTS) sp.light.intensity *= calm;
  }

  if (listeners.targets.size && roomView.section) {
    camera.updateMatrixWorld();
    const ready = mapReady() && !dive.section;
    const list = ready && map ? map.targets(camera, { width: screen.clientWidth, height: screen.clientHeight }) : [];
    const stations = ready ? stationTargetsOnScreen(screen.clientWidth, screen.clientHeight) : [];
    emit('targets', { list, stations, token: mapView?.token, moving: !!jump || !!settle || lens.p < 1 || !ready });
  }
  renderer.setRenderTarget(idTarget);
  renderer.setClearColor(0x000000, 1);
  renderer.clear();
  renderer.render(idScene, camera);
  renderer.setRenderTarget(null);
  composer.render();
  schedule();
}
frame();

return {
  /** Resolves once the ship has loaded and is on screen. */
  ready,
  /** Resolves once the ship is on screen with its shaders compiled. */
  shown,
  /** Start: fly in through the C&C window. False if not possible right now. */
  enterCommand,
  /** Back from C&C to the ship outside. False if not possible right now. */
  leaveCommand,
  /** Starts loading the C&C interior early. */
  preloadCommand: () => ensureRoom(current.sectionByKey?.['command-control']),
  get inCommand() { return mapReady() && !dive.section; },
  get moving() { return !!dive.section || (!!roomView.section && roomView.p !== roomView.goal); },
  on(name, fn) { listeners[name].add(fn); return () => listeners[name].delete(fn); },
  /** The hologram's view data (immutable; replaced, never mutated). */
  setMap(view) { mapView = view; },
  idleOrbit(on) { idleOrbitOn = !!on; },
  /** Turn the globe to bring a site to the front. */
  focusSite(id) { const map = holo(); if (map?.sites.includes(id)) map.focus(id, camera); else pendingSite = id; },
  /** The world outside, without travel (session start, returning from a battle). Ignored while a jump runs. */
  setWorld(world) { if (!jump) exterior.setWorld(world); },
  /** Travel to `world`; resolves true once settled there, false if replaced or disposed. */
  jump: startJump,
  get travelling() { return !!jump; },
  /**
   * Close-up on a planet of the system map (`id`), or back to the room camera (null). The planet sits in the centre of
   * the top half of the view (portrait) or the left half (landscape). Resolves true once there.
   */
  focusBody: (id, { seconds = LENS_SECONDS } = {}) => setLens(id ? { kind: 'body', id } : null, seconds),
  /** Close-up on the globe, framed like a planet close-up (seconds 0: at once, e.g. under the jump vortex). */
  focusGlobe: ({ seconds = LENS_SECONDS } = {}) => setLens({ kind: 'globe', id: 'globe' }, seconds),
  /** Close-up on a workstation's screen, or back to the room camera (null). */
  /** Where planet and globe close-ups go: a function giving the free area { left, top, right, bottom } in CSS px of the view, or null. */
  setLensArea(fn) { lensArea = fn; },
  focusStation: (id, { seconds = 0.9 } = {}) => setLens(id ? { kind: 'station', id } : null, seconds),
  /** What the lens is on: { kind, id } or null. */
  get focus() { return lens.goal ? { ...lens.goal } : null; },
  /** Ease the room camera back to the forward view. */
  faceForward: (seconds = 0.8) => settleTo(FORWARD, atForward() ? 0 : seconds),
  /** Pause rendering while another screen (a mission or the squad hangar) covers the menu. */
  setActive(on) {
    if (active === on) return;
    active = on;
    if (on && !raf) { clock.getDelta(); schedule(); }
  },
  dispose() {
    disposed = true;
    jump?.resolve(false); jump = null; settle?.resolve(false); settle = null; lens.resolve?.(false); lens.resolve = null;
    for (const set of Object.values(listeners)) set.clear();
    if (raf) cancelAnimationFrame(raf);
    resizer.disconnect();
    composer.dispose?.();
    idTarget.dispose();
    vortex.dispose();
    renderer.dispose();
    renderer.domElement.remove();
    flash.remove();
  },
};
}
