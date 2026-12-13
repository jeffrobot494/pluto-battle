// Render the exported GLB in Three.js and compare the turnaround panels locally.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const folder = dirname(fileURLToPath(import.meta.url));
const three = resolve(folder, '../../../node_modules/three');
const chrome = process.env.BATTLE_CHROMIUM ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({
  executablePath: existsSync(chrome) ? chrome : undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 640, height: 940 } });
const baseUrl = 'https://hatch.test';
const panels = JSON.parse(readFileSync(resolve(folder, 'panels.json'), 'utf8'));
const html = String.raw`<!doctype html><meta charset="utf-8">
<style>
body{margin:0;background:#211e27;color:#fff;font:14px system-ui}
canvas{display:block}#comparison{padding:12px}h2{margin:8px 0 4px;font-size:15px}
.pair{display:flex;gap:8px}.pair img{width:460px;height:320px;object-fit:contain;background:#aaa}
</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<body><main id="comparison" hidden></main><script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.localClippingEnabled = true;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
const model = (await new GLTFLoader().loadAsync('/cargo-hatch.glb')).scene;
scene.add(model);
const center = new THREE.Box3().setFromObject(model).getCenter(new THREE.Vector3());
scene.add(new THREE.HemisphereLight(0xe8e6ff, 0x775962, 2.3));
scene.add(new THREE.AmbientLight(0xd5c9ed, 0.72));
const sun = new THREE.DirectionalLight(0xffe3bb, 3.2);
sun.position.set(-3, 5, 8);
scene.add(sun);
const cabin = new THREE.DirectionalLight(0xc9baff, 1.3);
cabin.position.set(1, 3, -5);
scene.add(cabin);
const vector = ([x,y,z]) => new THREE.Vector3(x,z,-y);
const paint = (camera, width, height, background, clip = []) => {
  renderer.setSize(width,height);
  renderer.clippingPlanes = clip;
  scene.background = new THREE.Color(background);
  renderer.render(scene,camera);
  return renderer.domElement.toDataURL();
};
window.renderInterior = (view) => {
  const camera = new THREE.PerspectiveCamera(view.fov, 640/940, 0.04, 100);
  camera.position.copy(vector(view.eye));
  camera.lookAt(vector(view.target));
  model.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(0,0), camera);
  if (ray.intersectObject(model, true).length) throw new Error('The hatch center is blocked');
  paint(camera, 640, 940, 0x9895ae);
};
window.renderComparisons = async (panels) => {
  const sheet = new Image();
  sheet.src = '/turnaround.png';
  await sheet.decode();
  const main = document.querySelector('#comparison');
  for (const panel of panels) {
    const [left,top,right,bottom] = panel.box;
    const canvas = document.createElement('canvas');
    canvas.width = right-left; canvas.height = bottom-top;
    canvas.getContext('2d').drawImage(sheet,left,top,canvas.width,canvas.height,0,0,canvas.width,canvas.height);
    const width=460, height=320, half=5.0;
    const camera = panel.interior
      ? new THREE.PerspectiveCamera(53,width/height,.03,80)
      : new THREE.OrthographicCamera(-half,half,half*height/width,-half*height/width,.01,80);
    camera.up.copy(vector(panel.up));
    if (panel.interior) {
      camera.position.copy(vector(panel.interior.eye));
      camera.lookAt(vector(panel.interior.target));
    } else {
      camera.position.copy(center).add(vector(panel.dir).normalize().multiplyScalar(18));
      camera.lookAt(center);
    }
    const planes = panel.section ? [new THREE.Plane(new THREE.Vector3(...panel.section.slice(0,3)), panel.section[3])] : [];
    const title = document.createElement('h2');
    title.textContent = panel.name;
    const pair = document.createElement('div');
    pair.className = 'pair';
    for (const src of [canvas.toDataURL(),paint(camera,width,height,0xa8a6a8,planes)]) {
      const image = new Image();
      image.src = src;
      await image.decode();
      pair.append(image);
    }
    main.append(title,pair);
  }
  renderer.domElement.hidden = true;
  renderer.domElement.style.display = 'none';
  main.hidden = false;
};
document.body.dataset.ready = 'true';
</script>`;

try {
  await page.route(`${baseUrl}/**`, route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
    const path = pathname.startsWith('/three/') ? resolve(three, pathname.slice(7)) : resolve(folder, pathname.slice(1));
    const contentType = extname(path) === '.js' ? 'text/javascript' : undefined;
    return route.fulfill({ path, contentType });
  });
  page.on('pageerror', error => console.error(error));
  await page.goto(baseUrl);
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  await page.evaluate(view => window.renderInterior(view), { eye: [0, 6.9, 2.32], target: [0, 0, 2.46], fov: 76 });
  await page.locator('canvas').screenshot({ path: resolve(folder, 'interior.png') });
  await page.setViewportSize({ width: 952, height: 1040 });
  await page.evaluate(views => window.renderComparisons(views), panels);
  await page.locator('#comparison').screenshot({ path: resolve(folder, 'comparisons.png') });
} finally {
  await browser.close();
}
