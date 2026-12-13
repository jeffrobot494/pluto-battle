import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const viewport = document.querySelector('#viewport');
const canvas = viewport.querySelector('canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.13;
const camera = new THREE.PerspectiveCamera(52, 390 / 844, 0.025, 100);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9a1b4);
scene.add(new THREE.HemisphereLight(0xf1e8ff, 0xbeb1cc, 2.5));
const daylight = new THREE.DirectionalLight(0xffe4bf, 2.1);
daylight.position.set(-2, 6, 7);
scene.add(daylight);
const cabinLight = new THREE.DirectionalLight(0xccbdff, 1.2);
cabinLight.position.set(0.6, 2.2, -6.4);
scene.add(cabinLight);

let model;
let mode = 'cabin';
const mark = (id, pressed) => document.getElementById(id).setAttribute('aria-pressed', String(pressed));

function frame() {
  camera.aspect = viewport.clientWidth / viewport.clientHeight;
  const vertical = Math.tan(THREE.MathUtils.degToRad(26));
  const portraitFov = THREE.MathUtils.radToDeg(2 * Math.atan(vertical * Math.max(1, (390 / 844) / camera.aspect)));
  camera.fov = mode === 'cabin' ? portraitFov : 42;
  camera.updateProjectionMatrix();
  renderer.setSize(viewport.clientWidth, viewport.clientHeight, false);
}

function setView(next) {
  mode = next;
  mark('cabin', mode === 'cabin');
  mark('orbit', mode === 'orbit');
  controls.enabled = mode === 'orbit';
  if (mode === 'cabin') {
    camera.position.set(0, 2.17, -5.65);
    controls.target.set(0, 2.29, 0);
    camera.lookAt(controls.target);
  } else {
    camera.position.set(5.35, 5.85, 12.5);
    controls.target.set(0, 1.62, -2.9);
    controls.update();
  }
  frame();
}

function setSignal(safe) {
  for (const [name, active] of [['jump-safe', safe], ['jump-hold', !safe]]) {
    model?.getObjectByName(name)?.traverse(node => {
      if (!node.isMesh) return;
      node.material.emissiveIntensity = active ? 1.6 : 0;
      node.material.color.setHex(active ? (name === 'jump-safe' ? 0x94d739 : 0xc84229) : 0x281d24);
    });
  }
  mark('safe', safe);
  mark('hold', !safe);
  const goLamp = model?.getObjectByName('go-cap')?.children.find(node => node.material?.name === 'lime');
  if (goLamp) {
    goLamp.material.emissiveIntensity = safe ? 1 : 0;
    goLamp.material.color.setHex(safe ? 0x94d739 : 0x6b8348);
  }
}

document.getElementById('cabin').onclick = () => setView('cabin');
document.getElementById('orbit').onclick = () => setView('orbit');
document.getElementById('safe').onclick = () => setSignal(true);
document.getElementById('hold').onclick = () => setSignal(false);
new ResizeObserver(frame).observe(viewport);
try {
  const raw = document.getElementById('model').textContent.trim();
  model = (await new GLTFLoader().parseAsync(Uint8Array.from(atob(raw), ch => ch.charCodeAt(0)).buffer, '')).scene;
  scene.add(model);
  setView('cabin');
  setSignal(true);
  document.getElementById('status').textContent = '';
  renderer.setAnimationLoop(() => {
    if (mode === 'orbit') controls.update();
    renderer.render(scene, camera);
  });
} catch (error) {
  document.getElementById('status').textContent = `Could not load the hatch. ${error.message}`;
  throw error;
}
