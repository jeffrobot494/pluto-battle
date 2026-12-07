import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import library from '../tests/fixtures/campaign-library.json' with { type: 'json' };
import { exerciseSquadManagement } from './squad-management-smoke.mjs';
import { exerciseSquadEquipment } from './squad-equipment-smoke.mjs';
import { pinchHangar } from './squad-touch-helpers.mjs';

await mkdir('artifacts', { recursive: true });
const build = resolve('artifacts/hangar-browser-build');
const fixture = structuredClone(library);
fixture.campaigns[0].army.count = 240;
await writeFile('artifacts/hangar-library.json', JSON.stringify(fixture));
// Seed the real CampaignStore only in this test build. Production has no preview roster.
const seedRoster = `
if (new URLSearchParams(location.search).has('equipment-fixture')) {
  const { changeSquads } = await import('./campaign.ts');
  await store.commit(save => {
    let next = changeSquads(save, { type: 'create', id: 'equip-test', name: 'Equipment squad', leader: 1 });
    next = changeSquads(next, { type: 'add', id: 'equip-test', soldiers: Array.from({ length: 19 }, (_, i) => i + 2) });
    return { ...next, equipment: ['sniper', 'shotgun', 'rocket', 'jumpjets'], army: { ...next.army, credits: 1000 } };
  });
}
if (new URLSearchParams(location.search).has('empty-fixture')) await store.commit(save => ({ ...save, army: { ...save.army, soldiers: [] } }));
if (new URLSearchParams(location.search).has('roster-fixture')) {
  const { beginCampaign, changeSquads, recruitSoldiers } = await import('./campaign.ts');
  await store.commit(save => {
    let next = { ...save, army: { ...save.army, credits: 10000 } };
    while (next.army.soldiers.length < 240) next = recruitSoldiers(next, 10, content.settings);
    next = beginCampaign(next, content, content.library.campaigns[0], 'hangar-test');
    next = { ...next, army: { ...next.army, credits: 100 } };
    next = { ...next, army: { ...next.army, soldiers: next.army.soldiers.map((s, i) => ({ ...s, level: 1 + i % 5,
      inventory: i >= 64 && i < 100 ? s.inventory | (1 << 2) | (1 << 6) : s.inventory })) } };
    for (const [id, name, start, end] of [['vanguard', 'Vanguard', 0, 64], ['longshot', 'Longshot', 64, 100], ['breach', 'Breach', 100, 116]]) {
      const members = next.army.soldiers.slice(start, end).map(s => s.id);
      next = changeSquads(next, { type: 'create', id, name, leader: members[0] });
      next = changeSquads(next, { type: 'add', id, soldiers: members.slice(1) });
    }
    return next;
  });
}`;
await buildVite({ mode: 'browser-test',
  resolve: { alias: { '../content/library.json': resolve('artifacts/hangar-library.json') } },
  plugins: [{ name: 'hangar-test-campaign', enforce: 'pre', transform(code, id) {
    if (id.replaceAll('\\', '/').endsWith('/src/frontend.ts')) return code.replace('const menu = document.createElement', seedRoster + '\nconst menu = document.createElement');
  } }], build: { outDir: build } });
const browser = await launchBattleBrowser();
const origin = 'http://hangar.test';
const PHONE_AGENT = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36';
try {
  for (const viewport of [{ width: 320, height: 568 }, { width: 412, height: 915 }, { width: 915, height: 412 }]) {
    // A phone user agent: detectPlatform() must keep saying mobile (no desktop UI frame) even after the CDP touch helpers
    // detach, which leaves Chromium reporting a fine pointer.
    const ctx = await browser.newContext({ viewport, isMobile: true, hasTouch: true, reducedMotion: 'reduce', userAgent: PHONE_AGENT });
    await ctx.route(`${origin}/**`, route => {
      const path = new URL(route.request().url()).pathname;
      const file = resolve(build, `.${path === '/' ? '/index.html' : path}`);
      return file.startsWith(build + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
    });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button', { name, exact: true });
    await page.goto(origin + '/?empty-fixture');
    await button('Squads').click();
    await page.waitForFunction(() => window.__hangar);
    await page.getByText('No soldiers in army', { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.__hangar.layout.formations.map(f => f.slots.length)), [0]);
    await button('Back').click();
    await page.goto(origin);
    await button('Campaign').click();
    await page.getByRole('button', { name: `${fixture.campaigns[0].name}, Available`, exact: true }).click();
    await button('Squads').click(); await page.waitForFunction(() => window.__hangar);
    assert.deepEqual(await page.evaluate(() => window.__hangar.layout.formations.map(f => f.slots.length)), [100], 'Campaign troops replace the empty hangar without creating demo squads.');
    assert.ok(await page.getByText('Preview army', { exact: true }).count() === 0);
    // Reload with a persisted-roster fixture, then exercise the full formation navigation.
    await page.goto(origin + '/?roster-fixture');
    await button('Squads').click();
    await page.waitForFunction(() => window.__hangar);
    assert.deepEqual(await page.evaluate(() => window.__hangar.layout.formations.map(f => f.slots.length)), [64, 36, 16, 124]);
    assert.match(await page.locator('.hangar-current').innerText(), /Vanguard.*64/);
    assert.equal(await page.evaluate(() => window.__hangar.camera.isPerspectiveCamera), true);
    const dimensions = await page.evaluate(() => ({ panel: document.querySelector('.hangar-controls').getBoundingClientRect().height, height: innerHeight,
      overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
      meshes: (() => { let count = 0; window.__hangar.scene.traverse(n => { if (n.name.startsWith('Hangar ')) count++; }); return count; })() }));
    assert.ok(dimensions.panel <= dimensions.height / 4 && !dimensions.overflow);
    assert.ok(dimensions.meshes > 0, 'Blender environment loaded');
    // Exercise the same pointer events used by a one-finger swipe.
    const canvas = page.locator('.hangar-stage canvas'), box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width * .8, box.y + box.height * .7);
    await page.mouse.down(); await page.mouse.move(box.x + box.width * .2, box.y + box.height * .7, { steps: 8 }); await page.mouse.up();
    assert.match(await page.locator('.hangar-current').innerText(), /Longshot.*36/);
    await page.screenshot({ path: `artifacts/hangar-squad-${viewport.width}x${viewport.height}.png` });
    assert.equal(await button('Whole army').count(), 0);
    await pinchHangar(page);
    assert.equal(await page.evaluate(() => window.__hangar.viewMode), 'army');
    await page.screenshot({ path: `artifacts/hangar-army-${viewport.width}x${viewport.height}.png` });
    const target = await page.evaluate(() => {
      const hangar = window.__hangar, f = hangar.layout.formations[2];
      const point = hangar.camera.position.clone().set(f.x, 0, 0).project(hangar.camera);
      const box = document.querySelector('.hangar-stage canvas').getBoundingClientRect();
      return { x: box.x + (point.x + 1) * box.width / 2, y: box.y + (1 - point.y) * box.height / 2 };
    });
    await page.mouse.click(target.x, target.y);
    assert.match(await page.locator('.hangar-current').innerText(), /Breach.*16/);
    let reopenName = 'Breach';
    await button('Back').click();
    // Retained 3D title has four physical controls as well as four hit targets.
    if (viewport.width === 412) {
      reopenName = 'Vanguard';
      await page.goto(origin + '/?frontend=3d&roster-fixture');
      await page.locator('.start-screen[data-live]').waitFor();
      await button('Squads').click(); await page.waitForFunction(() => window.__hangar);
      await button('Back').click(); await page.locator('.start-screen[data-live]').waitFor();
      await page.goto(origin + '/?roster-fixture');
      await page.route('**/squad-hangar-*.glb', route => route.fulfill({ status: 404 }));
      await button('Squads').click();
      await page.getByText('Hangar could not load. Please go back and try again.', { exact: true }).waitFor();
      assert.equal(await page.locator('.hangar-stage canvas').count(), 0);
      await button('Back').click(); await button('Squads').waitFor();
      await page.unroute('**/squad-hangar-*.glb');
    }
    assert.equal(await page.locator('.squad-hangar').count(), 0);
    assert.equal(await page.evaluate(() => '__hangar' in window), false);
    await button('Squads').click(); await page.waitForFunction(() => window.__hangar);
    assert.ok((await page.locator('.hangar-current').innerText()).startsWith(reopenName), 'Reopening preserves the last focused squad.');
    await button('Back').click();
    await page.goto(origin);
    await exerciseSquadManagement(page, viewport);
    await page.goto(origin + '/?equipment-fixture');
    await exerciseSquadEquipment(page, viewport);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  console.log('Squad hangar browser checks passed: three phone viewports, swipe, overview, focus, exit/reopen.');
} finally { await browser.close(); }
