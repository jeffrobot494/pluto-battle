import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';

// The game runs on the shared dev server (BATTLE_URL, default 5193). The level editor is its own Vite app
// (vite.editor.config.ts, `npm run editor`); without EDITOR_URL this script serves it on 5194 itself.
const editorServer = process.env.EDITOR_URL ? null
  : await createServer({ configFile: 'vite.editor.config.ts', server: { host: '127.0.0.1', port: 5194, strictPort: true } });
await editorServer?.listen();
const browser = await launchBattleBrowser();
const errors = [];
try {
  await mkdir('artifacts', { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(process.env.BATTLE_URL ?? 'http://127.0.0.1:5193/?sandbox=1');
  await page.waitForFunction(() => window.__battle?.ready);
  const generated = await page.evaluate(() => {
    const g = window.__battle; g.restart(100, 74319, 2); g.setPaused(true);
    const describe = () => g.sim.terrain.cover.objects.map(p => [p.id, p.kind, p.style, p.x, p.z, p.angle]);
    const before = describe(); g.replay(); g.setPaused(true);
    return { count: before.length, variants: [...new Set(before.map(p => p[1] + ':' + p[2]))], before, restart: describe(), anchors: g.sim.terrain.cover.anchors.length };
  });
  assert.ok(generated.count > 0); assert.ok(generated.variants.length >= 2);
  assert.deepEqual(generated.restart, generated.before); assert.ok(generated.anchors > 0);
  await page.screenshot({ path: 'artifacts/cover-generated-desktop.png' });
  const batches = await page.evaluate(async () => {
    const { Terrain } = await import('/src/terrain.ts');
    const { BattleSimulation } = await import('/src/simulation.ts');
    const { COVER_KINDS } = await import('/src/cover.ts');
    const terrain = Terrain.flat(); terrain.rebuild();
    for (let row = 0; row < 2; row++) for (let col = 0; col < 6; col++) terrain.cover.add({ id: row * 6 + col + 1,
      kind: COVER_KINDS[col], style: row ? 'sectoid' : 'human', x: -12.5 + col * 5, z: row ? 4 : -4, angle: 0.25, version: 1 });
    const s = new BattleSimulation(0, 74319, 64, undefined, terrain); s.weaponsEnabled = false;
    for (const o of s.terrain.cover.objects) s.spawn(o.style === 'sectoid' ? 1 : 0, o.x - 2, o.z);
    window.__coverFixture = s;
    const r = window.__battle.renderer, update = r.update.bind(r);
    r.update = (_, alpha, time) => update(s, alpha, time);
    r.update(s, 1, s.time); r.controls.target.set(0, 0, 0); r.camera.position.set(9, 24, 28); r.controls.update();
    r.webgl.render(r.scene, r.camera);
    return { meshes: r.coverRenderer.group.children.length, objects: s.terrain.cover.objects.length, memory: { ...r.webgl.info.memory } };
  });
  assert.equal(batches.objects, 12); assert.ok(batches.meshes <= 7);
  await page.locator('#viewport canvas').screenshot({ path: 'artifacts/cover-kit-desktop.png' });
  const destruction = await page.evaluate(() => {
    const s = window.__coverFixture, r = window.__battle.renderer;
    const before = s.terrain.cover.objects.filter(o => o.style === 'sectoid' && o.kind === 'barricade')[0];
    s.terrain.cover.blast(before.x, before.base + 0.5, before.z, 3, 1000); s.step();
    r.update(s, 1, s.time); r.webgl.render(r.scene, r.camera);
    return { state: before.state, passes: s.terrain.visible(before.x, before.base + 0.5, before.z - 2, before.x, before.base + 0.5, before.z + 2) };
  });
  assert.equal(destruction.state, 2); assert.equal(destruction.passes, true);
  await page.locator('#viewport canvas').screenshot({ path: 'artifacts/cover-destroyed.png' });

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  phone.on('pageerror', e => errors.push(e.message));
  await phone.goto(process.env.BATTLE_URL ?? 'http://127.0.0.1:5193/?sandbox=1');
  await phone.waitForFunction(() => window.__battle?.ready); await phone.evaluate(() => { window.__battle.restart(100, 74319, 2); window.__battle.setPaused(true); });
  assert.ok(await phone.evaluate(() => window.__battle.sim.terrain.cover.objects.length) > 0);
  await phone.screenshot({ path: 'artifacts/cover-generated-phone.png' });

  // Intercept editor saves: exercise authoring without touching the user's content library.
  const editor = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); editor.on('pageerror', e => errors.push(e.message));
  let saved;
  await editor.route('**/api/library', async route => {
    if (route.request().method() === 'PUT') { saved = JSON.parse(route.request().postData()); return route.fulfill({ status: 204 }); }
    const data = JSON.parse(await readFile('tests/fixtures/campaign-library.json', 'utf8'));
    data.levels[0].terrain = 'terraces'; data.levels[0].seed = 74319;
    data.levels[0].cover = { density: 0, placements: [] };
    await route.fulfill({ json: data });
  });
  await editor.route('**/api/game-settings', async route => {
    if (route.request().method() === 'PUT') return route.fulfill({ status: 204 });
    await route.fulfill({ body: await readFile('content/game-settings.json', 'utf8'), contentType: 'application/json' });
  });
  await editor.goto(process.env.EDITOR_URL ?? 'http://127.0.0.1:5194/');
  await editor.waitForSelector('[data-field="cover-kind"]');
  await editor.locator('[data-field="cover-style"]').selectOption('sectoid');
  await editor.locator('[data-field="cover-kind"]').selectOption('barricade');
  await editor.click('[data-action="place-cover"]');
  const map = editor.locator('.terrain-map canvas'), rect = await map.boundingBox();
  // Try open ground until a support/route-valid location is accepted; invalid placement stays armed.
  const points = [];
  let placedAt;
  for (const y of [0.5, 0.2, 0.8, 0.35, 0.65]) for (const x of [0.75, 0.25, 0.9, 0.1, 0.6, 0.4]) points.push([x, y]);
  for (const [x, y] of points) {
    await map.click({ position: { x: rect.width * x, y: rect.height * y } });
    if (await editor.locator('[data-field="cover-active"] option').count() > 1) { placedAt = [x, y]; break; }
  }
  assert.equal(await editor.locator('[data-field="cover-active"] option').count(), 2, await editor.locator('[data-editor-status]').innerText());
  await editor.click('[data-action="rotate-cover"]');
  await editor.click('[data-action="move-cover"]');
  for (const offset of [0.02, -0.02, 0.04, -0.04]) {
    await map.click({ position: { x: rect.width * (placedAt[0] + offset), y: rect.height * placedAt[1] } });
    if (await editor.locator('[data-action="place-cover"]').innerText() !== 'Cancel placement') break;
  }
  assert.notEqual(await editor.locator('[data-action="place-cover"]').innerText(), 'Cancel placement');
  await editor.locator('[data-field="cover-density"]').fill('100'); await editor.locator('[data-field="cover-density"]').press('Tab');
  await editor.click('[data-action="save"]'); await editor.waitForFunction(() => document.querySelector('[data-editor-status]')?.textContent === 'Saved.');
  assert.equal(saved.levels[0].cover.placements.length, 1); assert.equal(saved.levels[0].cover.placements[0].style, 'sectoid');
  assert.equal(saved.levels[0].cover.placements[0].angle, Math.PI / 4); assert.equal(saved.levels[0].cover.density, 1);
  await editor.screenshot({ path: 'artifacts/cover-editor.png' });
  await editor.click('[data-action="delete-cover"]');
  assert.equal(await editor.locator('[data-field="cover-active"] option').count(), 1);
  assert.deepEqual(errors, []);
  const report = { passed: true, generated, batches, destruction, editor: { placement: true, movement: true, rotation: true, density: true, save: true, deletion: true }, errors };
  await writeFile('artifacts/cover-kit-browser.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); await editorServer?.close(); }
