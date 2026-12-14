import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';

await mkdir('artifacts', { recursive: true });
const build = resolve('artifacts/vehicle-registry-browser-build');
const seed = `
if (new URLSearchParams(location.search).has('vehicle-registry-fixture')) {
  const { withVehicles } = await import('./owned-vehicles.ts');
  await store.commit(save => ({ ...save, nextSoldier: 13, nextTruck: 4,
    equipment: [...new Set([...save.equipment, 'truck', 'walker', 'dozer'])],
    squads: [{ id: 'registry', name: 'Vehicle registry', leader: 1, members: Array.from({ length: 12 }, (_, i) => i + 1) }],
    army: withVehicles({ ...save.army, credits: 10000, soldiers: Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: 'Plutonian ' + (i + 1), level: 3, inventory: 1 })) }, [
      { id: 1, type: 'truck', team: 0, crew: [1,2,3], squadId: 'registry' },
      { id: 2, type: 'walker', team: 0, crew: [4,5], squadId: 'registry' },
      { id: 3, type: 'dozer', team: 0, crew: [6], squadId: 'registry' },
    ]) }));
}`;
await buildVite({ mode: 'browser-test', plugins: [{ name: 'vehicle-registry-fixture', enforce: 'pre', transform(code, id) {
  if (id.replaceAll('\\', '/').endsWith('/src/frontend.ts')) return code.replace('const menu = document.createElement', seed + '\nconst menu = document.createElement');
} }], build: { outDir: build } });
const browser = await launchBattleBrowser(), origin = 'http://vehicle-registry.test', errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 960, height: 1000 }, reducedMotion: 'reduce' });
  await context.route(`${origin}/**`, route => {
    const file = resolve(build, `.${new URL(route.request().url()).pathname === '/' ? '/index.html' : new URL(route.request().url()).pathname}`);
    return file.startsWith(build + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin + '/?vehicle-registry-fixture&squads');
  await page.getByRole('button', { name: 'Squads', exact: true }).click();
  await page.waitForFunction(() => window.__hangar);
  await page.waitForFunction(() => !document.querySelector('.hangar-status')?.textContent.includes('Loading'));
  const hangar = await page.evaluate(() => {
    const h = window.__hangar; h.focusId('registry');
    return { kinds: h.layout.formations.find(f => f.id === 'registry').vehicles.map(v => v.type), meshes: h.actors.children.map(m => ({ name: m.name, count: m.count })) };
  });
  assert.deepEqual(hangar.kinds.sort(), ['dozer', 'truck', 'walker']);
  assert.ok(hangar.meshes.some(m => m.name === 'Squad dozer bodies' && m.count === 1));
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'artifacts/vehicle-registry-hangar.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'artifacts/vehicle-registry-hangar-mobile.png' });
  await page.getByRole('button', { name: 'Equip', exact: true }).click();
  await page.getByRole('button', { name: /Armored dozer, 1 crew/ }).click();
  assert.equal(await page.evaluate(() => window.__hangar.onSoldierTap(7, 'registry')), true);
  await page.waitForFunction(() => window.__hangar.layout.formations.find(f => f.id === 'registry').vehicles.filter(v => v.type === 'dozer').length === 2);
  await page.goto(origin + '/?sandbox=1&flat=1');
  await page.waitForFunction(() => window.__battle?.ready);
  const battle = await page.evaluate(() => {
    const api = window.__battle; api.setPaused(true); api.restart(1);
    const s = api.sim; s.weaponsEnabled = false;
    for (let i = 0; i < s.used; i++) if (s.hp[i] > 0) s.withdraw(i);
    for (const [type, x, size] of [[0, -7, 3], [1, 0, 2], [2, 7, 1]]) {
      const ids = Array.from({ length: size }, (_, i) => s.spawn(0, x + (i - (size - 1) / 2) * .7, 0));
      s.queue({ type: 'deployVehicleCrew', vehicle: type, ids }); s.flushCommands();
    }
    s.spawn(1, 20, -20);
    for (let i = 0; i < 20; i++) s.vehicles.place(true);
    api.renderer.update(s, 1, s.time);
    return api.renderer.vehicleMeshes.map(p => ({ body: p.body?.count, turret: p.turret?.count, walker: p.walker?.hulls.count }));
  });
  assert.equal(battle[0].body, 1); assert.equal(battle[0].turret, 1);
  assert.equal(battle[1].walker, 1); assert.equal(battle[2].body, 1); assert.equal(battle[2].turret, undefined);
  assert.deepEqual(errors, []);
  await writeFile('artifacts/vehicle-registry-browser.json', JSON.stringify({ hangar, battle, errors }, null, 2));
  console.log('Vehicle registry browser checks passed');
} finally { await browser.close(); }
