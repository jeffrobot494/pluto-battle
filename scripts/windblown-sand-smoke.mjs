import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';

const server = await createServer({ mode: 'browser-test', server: { host: '127.0.0.1', port: 5197, strictPort: true } });
await server.listen();
const browser = await launchBattleBrowser();
const errors = [];
try {
  await mkdir('artifacts', { recursive: true });
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1 });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/sand-preview.html', route => route.fulfill({ contentType: 'text/html', body: '<head><link rel="icon" href="data:,"></head><body style="margin:0"><script type="module">window.ready = true;</script>' }));
  await page.goto('http://127.0.0.1:5197/sand-preview.html');
  await page.evaluate(async () => {
    const THREE = await import('/node_modules/three/build/three.module.js');
    const { addTerrainWorld, loadBedrockDetail } = await import('/src/terrain-renderer.ts');
    const { levelTerrain } = await import('/src/mission.ts');
    const library = await fetch('/content/library.json').then(r => r.json());
    const campaign = library.campaigns.find(c => c.planet === 'Zenovia IV');
    const level = library.levels.find(l => l.id === campaign.levels[0]);
    const terrain = levelTerrain({ ...level, appearance: campaign.appearance }).terrain;
    const scene = new THREE.Scene(), world = new THREE.Group(); scene.add(world);
    const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
    renderer.setSize(innerWidth, innerHeight); renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
    document.body.append(renderer.domElement);
    scene.background = new THREE.Color(terrain.palette.sky);
    scene.add(new THREE.HemisphereLight(terrain.palette.hemiSky, terrain.palette.hemiGround, 2.3));
    const sun = new THREE.DirectionalLight(terrain.palette.sun, terrain.palette.sunIntensity); sun.position.set(-25, 50, 10); scene.add(sun);
    const rim = new THREE.DirectionalLight('#b7a0ff', 1.9); rim.position.set(25, 20, -35); scene.add(rim);
    const detail = loadBedrockDetail();
    await new Promise((resolve, reject) => { const poll = () => detail.strength.value ? resolve() : setTimeout(poll, 20); poll(); setTimeout(() => reject(new Error('Ground detail did not load')), 10000); });
    addTerrainWorld(world, terrain, detail);
    const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.1, 500);
    camera.position.set(20, 100, 82); camera.lookAt(0, 0, 0);
    const skirt = world.getObjectByName('terrain-skirt'), material = skirt.material;
    // Keep the actual shader uniforms to compare two fixed animation frames on the GPU.
    const compile = material.onBeforeCompile;
    material.onBeforeCompile = function(shader, renderer) { compile.call(this, shader, renderer); window.sandShader = shader; };
    const pixels = () => { const gl = renderer.getContext(), p = new Uint8Array(innerWidth * innerHeight * 4); gl.readPixels(0, 0, innerWidth, innerHeight, gl.RGBA, gl.UNSIGNED_BYTE, p); return p; };
    const draw = () => renderer.render(scene, camera);
    draw();
    window.sandPreview = { scene, world, renderer, camera, material, draw, pixels, terrain };
  });
  const firstTime = await page.evaluate(() => { window.sandPreview.draw(); return window.sandShader.uniforms.sandTime.value; });
  await page.waitForTimeout(80);
  assert.ok(await page.evaluate(() => { window.sandPreview.draw(); return window.sandShader.uniforms.sandTime.value; }) > firstTime);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.evaluate(() => { window.sandPreview.draw(); return window.sandShader.uniforms.sandTime.value; }), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const report = await page.evaluate(() => {
    const p = window.sandPreview, shader = window.sandShader;
    if (!shader) throw new Error('Sand shader was not compiled');
    p.material.onBeforeRender = () => {};
    shader.uniforms.sandTime.value = 0; p.draw(); const first = p.pixels();
    shader.uniforms.sandTime.value = 6; p.draw(); const second = p.pixels();
    let changed = 0; for (let i = 0; i < first.length; i += 4) if (Math.abs(first[i] - second[i]) + Math.abs(first[i+1] - second[i+1]) + Math.abs(first[i+2] - second[i+2]) > 2) changed++;
    return { changedPixels: changed, drawCalls: p.renderer.info.render.calls, textures: p.renderer.info.memory.textures, geometries: p.renderer.info.memory.geometries, transparent: p.material.transparent };
  });
  await page.screenshot({ path: 'artifacts/zenovia-sand-mobile.png' });
  assert.deepEqual(errors, []);
  assert.ok(report.changedPixels > 1000, JSON.stringify(report));
  assert.equal(report.transparent, false);
  const scenery = await page.evaluate(() => {
    const p = window.sandPreview, items = p.world.getObjectByName('sand-scenery').userData.placements;
    return {
      bones: items.filter(v => v.kind === 'bones').length,
      grass: items.filter(v => v.kind === 'grass').length,
      outsideBattle: items.every(v => Math.abs(v.x) > p.terrain.halfWidth + v.radius || Math.abs(v.z) > p.terrain.halfDepth + v.radius),
    };
  });
  assert.equal(scenery.bones, 1);
  assert.ok(scenery.grass >= 100);
  assert.equal(scenery.outsideBattle, true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => { const p = window.sandPreview; p.renderer.setSize(innerWidth, innerHeight); p.camera.aspect = innerWidth / innerHeight; p.camera.updateProjectionMatrix(); p.draw(); });
  await page.screenshot({ path: 'artifacts/zenovia-sand-desktop.png' });
  // Exercise the normal game's render loop, with the battle paused, rather than only
  // manually changing a shader uniform. Dust must visibly advance on its own.
  const game = await browser.newPage({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1 });
  game.on('pageerror', e => errors.push(e.message));
  game.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await game.goto('http://127.0.0.1:5197/?sandbox=1&map=canyon&terrain=74319');
  await game.waitForFunction(() => window.__battle?.ready);
  await game.evaluate(() => window.__battle.setPaused(true));
  await game.waitForTimeout(500);
  await game.evaluate(() => {
    window.captureSandFrame = () => {
      const g = window.__battle, r = g.renderer; r.update(g.sim, 1, g.sim.time);
      const gl = r.webgl.getContext(), pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    window.firstSandFrame = window.captureSandFrame();
  });
  await game.waitForTimeout(1200);
  const motion = await game.evaluate(() => {
    const a = window.firstSandFrame, b = window.captureSandFrame(); let total = 0, changed = 0;
    for (let i = 0; i < a.length; i += 4) {
      const delta = Math.abs(a[i] - b[i]) + Math.abs(a[i+1] - b[i+1]) + Math.abs(a[i+2] - b[i+2]);
      total += delta; if (delta > 15) changed++;
    }
    return { changedPixels: changed, meanChannelDelta: total / (a.length / 4 * 3) };
  });
  assert.ok(motion.changedPixels > 2000 && motion.meanChannelDelta > 1, JSON.stringify(motion));
  await game.screenshot({ path: 'artifacts/zenovia-sand-ingame-mobile.png' });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, ...report, scenery, realTimeMotion: motion, errors }, null, 2));
} finally { await browser.close(); await server.close(); }
