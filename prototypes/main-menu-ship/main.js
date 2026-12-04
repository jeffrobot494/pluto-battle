// Main menu prototype: the assault ship in space with a slow orbiting camera.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OutlinePass } from 'three/addons/postprocessing/OutlinePass.js';

const LIME = 0x75ff32;
const ORBIT_SPEED = 0.07; // radians per second, about 90 s per lap
const ORBIT_RADIUS = 34;
const ORBIT_HEIGHT = 9;
const SHIP_CENTER = new THREE.Vector3(-1.8, 1.6, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
const screen = document.getElementById('screen');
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

// Faceted purple planet far below the ship.
const planet = new THREE.Mesh(
  new THREE.IcosahedronGeometry(220, 4),
  new THREE.MeshStandardMaterial({ color: 0x5a2f86, roughness: 0.95, flatShading: true }),
);
{
  const p = planet.geometry.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); v.multiplyScalar(1 + (Math.random() - 0.5) * 0.02); p.setXYZ(i, v.x, v.y, v.z); }
  planet.geometry.computeVertexNormals();
}
planet.position.set(80, -330, -160);
scene.add(planet);
const atmosphere = new THREE.Mesh(
  new THREE.SphereGeometry(228, 64, 32),
  new THREE.MeshBasicMaterial({ color: 0x9a5cff, transparent: true, opacity: 0.12, side: THREE.BackSide, depthWrite: false }),
);
atmosphere.position.copy(planet.position);
scene.add(atmosphere);

// Lighting: warm-white key light, purple fill and a lavender rim. Lime comes only from the ship's own lights.
scene.add(new THREE.HemisphereLight(0x8a70c8, 0x1a0b2a, 0.9));
const key = new THREE.DirectionalLight(0xfff2e8, 2.4);
key.position.set(30, 40, 25);
scene.add(key);
const rim = new THREE.DirectionalLight(0x9b7bff, 1.2);
rim.position.set(-40, 10, -30);
scene.add(rim);

// Ship.
const shipRoot = new THREE.Group();
scene.add(shipRoot);
// Edge lines for the top view. From straight above every flat deck faces the light the same way, so
// levels only read apart when their outlines are drawn, like a plan drawing.
const edgeMaterial = new THREE.LineBasicMaterial({ color: 0xc7b3ff, transparent: true, opacity: 0, depthWrite: false });
// Command module: invisible boxes matching the tower's blocks in the model (ship-model space, Y up).
// They are only drawn by the outline pass and used for tap hit-testing; the visible tower is part of the model.
const proxyMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
const commandModule = new THREE.Group();
commandModule.position.set(-6.5, 0, 0);
for (const [sx, sy, sz, y] of [[3.2, 1.2, 3.6, 3.0], [2.6, 0.9, 3.0, 4.05], [2.2, 0.6, 3.4, 4.8], [1.4, 0.4, 1.8, 5.3]]) {
  const box = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), proxyMaterial);
  box.position.y = y;
  box.scale.setScalar(1.02); // just outside the real surfaces so the outline isn't hidden by them
  commandModule.add(box);
}
const COMMAND_CENTER = new THREE.Vector3(-6.5, 3.9, 0); // ship-model space

function onShipLoaded(gltf) {
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    m.flatShading = true;
    if (m.name === 'lime') {
      m.color.set(LIME);
      m.emissive.set(LIME);
      m.emissiveIntensity = 1.6;
    } else {
      m.color.set(0x4a2c6a);
      m.roughness = 0.8;
    }
    m.needsUpdate = true;
    if (m.name !== 'lime') o.add(new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 25), edgeMaterial));
  });
  gltf.scene.add(commandModule);
  gltf.scene.position.sub(SHIP_CENTER);
  shipRoot.add(gltf.scene);
  document.body.dataset.ready = '1';
}
function onShipError(err) {
  console.error('Ship model failed to load', err);
  document.body.dataset.ready = 'error';
}
// standalone.html embeds the model as base64 and parses it directly: no fetch, so it also runs in
// sandboxed previews that can't proxy fetch requests. Otherwise load the .glb next to this file.
const loader = new GLTFLoader();
if (window.SHIP_GLB_BASE64) {
  const bytes = Uint8Array.from(atob(window.SHIP_GLB_BASE64), (c) => c.charCodeAt(0));
  loader.parse(bytes.buffer, '', onShipLoaded, onShipError);
} else {
  loader.load(new URL('./assault-ship-v1.glb', import.meta.url).href, onShipLoaded, undefined, onShipError);
}

// Bloom so the lime lights and engines glow.
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.35, 0.92);
composer.addPass(bloom);
// Faint, slowly pulsing outline that hugs the command module's silhouette from any angle, so it reads as tappable.
const outline = new OutlinePass(new THREE.Vector2(1, 1), scene, camera, [commandModule]);
outline.visibleEdgeColor.set(0xa1ddd7);
outline.hiddenEdgeColor.set(0x000000);
outline.edgeThickness = 1.5;
outline.edgeGlow = 0;
outline.pulsePeriod = 3;
const OUTLINE_STRENGTH = 4, OUTLINE_PRESSED = 10;
outline.edgeStrength = OUTLINE_STRENGTH;
composer.addPass(outline);
composer.addPass(new OutputPass());

// The game is portrait only: size everything to the phone screen element, not the window.
function resize() {
  const w = screen.clientWidth, h = screen.clientHeight;
  renderer.setSize(w, h);
  composer.setSize(w, h);
  camera.aspect = w / h;
  // Portrait screens are narrow: pull back so the ship's full length stays in frame on any phone aspect.
  camera.userData.distance = ORBIT_RADIUS * Math.max(1, 1.15 / camera.aspect);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(screen);
resize();

const params = new URLSearchParams(location.search);
let angle = Number(params.get('angle') ?? 0.6);

// Camera views. "orbit" circles the ship; "top" is a fixed overhead view with the nose pointing up the screen.
const TRANSITION_SECONDS = 1.2;
const ORBIT_FOV = 40;
const TOP_FOV = 14; // narrow lens from far away: a near-flat, plan-like overhead view
let view = params.get('view') === 'top' ? 'top' : 'orbit';
let blend = view === 'top' ? 1 : 0; // 0 = orbit pose, 1 = top pose
const buttons = { top: document.getElementById('btn-top'), orbit: document.getElementById('btn-orbit') };
function setView(next) {
  view = next;
  for (const [name, el] of Object.entries(buttons)) el.setAttribute('aria-pressed', String(name === view));
}
buttons.top.addEventListener('click', () => setView('top'));
buttons.orbit.addEventListener('click', () => setView('orbit'));
setView(view);

const SHIP_LENGTH = 24; // nose to engine glow
const orbitPos = new THREE.Vector3(), topPos = new THREE.Vector3();
const orbitUp = new THREE.Vector3(0, 1, 0), topUp = new THREE.Vector3(1, 0, 0); // +X (the nose) is screen-up from above
const ease = (x) => x * x * (3 - 2 * x);

// Focus: tapping the command module zooms the camera to it; tapping anywhere else zooms back out.
// The view mode is kept: orbit keeps circling (tighter, around the module) and the top view stays overhead.
const FOCUS_SECONDS = 1.0;
const FOCUS_WIDTH = 9; // world units across the screen when zoomed in on the module
let focused = params.get('focus') === 'command';
let focusBlend = focused ? 1 : 0;
const target = new THREE.Vector3(), commandWorld = new THREE.Vector3();

const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
function hitsCommand(event) {
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set(((event.clientX - r.left) / r.width) * 2 - 1, -((event.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  return raycaster.intersectObject(commandModule, true).length > 0;
}
let down = null;
renderer.domElement.addEventListener('pointerdown', (e) => {
  down = { x: e.clientX, y: e.clientY, onModule: hitsCommand(e) };
  if (down.onModule) outline.edgeStrength = OUTLINE_PRESSED;
});
renderer.domElement.addEventListener('pointerup', (e) => {
  outline.edgeStrength = OUTLINE_STRENGTH;
  if (!down) return;
  const tap = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 12;
  if (tap) focused = down.onModule && hitsCommand(e);
  down = null;
});
renderer.domElement.addEventListener('pointercancel', () => { outline.edgeStrength = OUTLINE_STRENGTH; down = null; });
renderer.domElement.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') renderer.domElement.style.cursor = hitsCommand(e) ? 'pointer' : '';
});

// Test hook: where the command module is on screen, in CSS pixels (used by the screenshot script).
window.__menu = {
  commandScreenPoint() {
    const p = commandWorld.clone().project(camera), r = renderer.domElement.getBoundingClientRect();
    return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height };
  },
  get focused() { return focused; },
};

const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.1), t = clock.elapsedTime;
  blend = THREE.MathUtils.clamp(blend + (view === 'top' ? 1 : -1) * dt / TRANSITION_SECONDS, 0, 1);
  focusBlend = THREE.MathUtils.clamp(focusBlend + (focused ? 1 : -1) * dt / FOCUS_SECONDS, 0, 1);
  const k = ease(blend), f = ease(focusBlend);
  // The orbit pauses while the top view is showing, then carries on from where it stopped.
  if (!params.has('still') && blend === 0) angle += ORBIT_SPEED * dt;

  // Gentle hover in orbit; held still in the top view.
  shipRoot.position.y = Math.sin(t * 0.6) * 0.35 * (1 - k);
  shipRoot.rotation.z = Math.sin(t * 0.4) * 0.015 * (1 - k);
  shipRoot.updateMatrixWorld();

  // What the camera looks at: the ship's centre, or the command module when focused.
  commandWorld.copy(COMMAND_CENTER);
  if (commandModule.parent) commandModule.parent.localToWorld(commandWorld);
  target.set(0, 0, 0).lerp(commandWorld, f);

  // Zoomed-in orbit distance: far enough that FOCUS_WIDTH fits across the narrow portrait screen.
  const focusOrbitR = FOCUS_WIDTH / (2 * Math.tan(THREE.MathUtils.degToRad(ORBIT_FOV) / 2) * camera.aspect);
  const orbitR = THREE.MathUtils.lerp(camera.userData.distance, focusOrbitR, f);
  const orbitH = THREE.MathUtils.lerp(ORBIT_HEIGHT + Math.sin(angle * 0.5) * 2, focusOrbitR * 0.3, f);
  orbitPos.set(Math.cos(angle) * orbitR, orbitH, Math.sin(angle) * orbitR);

  // High enough that the ship's full length fits the screen height with a margin, or the module fits its width.
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(TOP_FOV) / 2);
  const shipTopHeight = (SHIP_LENGTH * 1.25) / (2 * tanHalf);
  const focusTopHeight = FOCUS_WIDTH / (2 * tanHalf * camera.aspect);
  const topHeight = THREE.MathUtils.lerp(shipTopHeight, focusTopHeight, f);
  topPos.set(0.0001, topHeight, 0);

  // Narrow the lens and pull back together, so the ship's size on screen changes smoothly.
  const fov = THREE.MathUtils.lerp(ORBIT_FOV, TOP_FOV, k);
  if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  // Interpolate direction and distance separately, keeping the camera off the ship's line of travel.
  const dist = THREE.MathUtils.lerp(orbitPos.length(), topHeight, k);
  camera.position.lerpVectors(orbitPos.normalize(), topPos.normalize(), k).normalize().multiplyScalar(dist).add(target);
  camera.up.lerpVectors(orbitUp, topUp, k).normalize();
  camera.lookAt(target);

  edgeMaterial.opacity = 0.75 * k;
  edgeMaterial.visible = k > 0.01;
  planet.rotation.y += dt * 0.004;
  composer.render();
  requestAnimationFrame(frame);
}
frame();
