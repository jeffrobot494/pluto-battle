import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';

const origin = 'http://campaign-expansion-editor.test';
const out = resolve('artifacts/campaign-expansion-browser'), bundle = resolve(out, 'editor');
await mkdir(out, { recursive: true });
let library = await readFile('content/library.json', 'utf8');
const fixture = JSON.parse(library).levels.find(level => level.name === 'Editor-Test-11-23');
await build({ configFile: false, root: resolve('editor'), publicDir: resolve('public'), base: './', mode: 'browser-test', logLevel: 'warn',
  define: { 'import.meta.env.DEV': 'true', __BUILD_ID__: JSON.stringify('campaign-expansion-editor') },
  build: { outDir: bundle, target: 'es2022' } });
const browser = await launchBattleBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(origin + '/**', async route => {
    const request = route.request(), { pathname } = new URL(request.url()), method = request.method();
    if (pathname === '/api/library') {
      if (method === 'PUT') { library = request.postData(); return route.fulfill({ status: 204 }); }
      return route.fulfill({ contentType: 'application/json', body: library });
    }
    if (['/api/game-settings', '/api/tuning-defaults'].includes(pathname)) return method === 'PUT'
      ? route.fulfill({ status: 204 }) : route.fulfill({ contentType: 'application/json', body: await readFile('content/' + pathname.slice(5) + '.json') });
    const file = resolve(bundle, '.' + (pathname === '/' ? '/index.html' : pathname));
    return file.startsWith(bundle + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  const select = name => page.locator(`[data-field="${name}"]`);
  const action = name => page.locator(`[data-action="${name}"]`);
  const assetPanel = page.locator('[data-detail="battlefield-assets"]');
  const openAssets = () => assetPanel.locator('summary').click();
  const pins = page.locator('.terrain-marker.asset');
  await page.goto(origin);
  await select('active-level').selectOption(fixture.id);
  await openAssets();
  await pins.filter({ hasText: 'Sniper' }).click();
  await page.screenshot({ path: resolve(out, 'editor-assets.png') });
  assert.equal(await pins.count(), 3);
  await pins.filter({ hasText: 'Sniper' }).click();
  await select('asset-count').fill('5');
  await select('asset-count').press('Tab');
  await action('duplicate-asset').click();
  assert.equal(await pins.count(), 4);
  const copied = pins.filter({ hasText: '×5' }).last(), box = await copied.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 75, box.y + box.height / 2 + 36, { steps: 5 });
  await page.mouse.up();
  await action('delete-asset').click();
  assert.equal(await pins.count(), 3);
  await action('place-fleet').click();
  const map = page.locator('.terrain-map canvas').first(), mapBox = await map.boundingBox();
  await map.click({ position: { x: mapBox.width * .53, y: mapBox.height * .75 } });
  await action('save').click();
  await page.getByText('Saved.', { exact: true }).waitFor();
  const saved = JSON.parse(library).levels.find(level => level.id === fixture.id);
  assert.equal(saved.weaponRacks[0].count, 5);
  assert.notDeepEqual(saved.vehicleSpawn, fixture.vehicleSpawn);
  await page.reload();
  await select('active-level').selectOption(fixture.id);
  await openAssets();
  assert.equal(await pins.filter({ hasText: '×5' }).count(), 1);
  const download = page.waitForEvent('download');
  await action('export-level').click();
  const exported = await readFile(await (await download).path());
  await select('import-level').setInputFiles({ name: 'battlefield.json', mimeType: 'application/json', buffer: exported });
  await page.waitForFunction(id => document.querySelector('[data-field="active-level"]')?.value !== id, fixture.id);
  assert.equal(await pins.filter({ hasText: '×5' }).count(), 1);
  await action('test-level').click();
  await page.waitForFunction(() => window.__mission?.deploying && window.__mission.sim.vehicles.authoredIds.size === 1);
  assert.equal(await page.evaluate(() => [...window.__mission.sim.battleAssets.pickups.values()][0].count), 5);
  assert.deepEqual(errors, []);
  console.log('Campaign expansion editor: drag, count, duplicate, delete, write, reload, export, import and test play passed.');
} finally { await browser.close(); }
