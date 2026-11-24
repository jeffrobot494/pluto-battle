import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';

// Functional integration only; no screenshots or visual changes.
const build = resolve('artifacts/squad-navigation-build');
await buildVite({ mode: 'browser-test', build: { outDir: build } });
const browser = await launchBattleBrowser();
const origin = 'http://localhost:5181';
try {
  for (const viewport of [{ width: 320, height: 568 }, { width: 1280, height: 800 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    context.setDefaultTimeout(15000);
    await context.route(`${origin}/**`, route => {
      const path = new URL(route.request().url()).pathname, file = resolve(build, path.slice(1) || 'index.html');
      return file.startsWith(build + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button', { name, exact: true });
    const settled = async () => {
      await page.waitForFunction(() => window.__hangar && document.querySelector('.squad-hangar')?.getAttribute('aria-busy') === 'false');
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    };
    const squads = () => page.evaluate(() => window.__hangar.layout.formations.filter(f => f.id !== 'unassigned').map(f => f.id));
    const chooseLeader = async () => {
      await settled();
      const point = await page.evaluate(() => {
        const scene = window.__hangar, soldier = scene.layout.formations.find(f => f.id === 'unassigned').slots[0];
        const p = scene.camera.position.clone().set(soldier.x, .75, soldier.z).project(scene.camera);
        const bounds = scene.renderer.domElement.getBoundingClientRect();
        return { x: bounds.left + (p.x + 1) * bounds.width / 2, y: bounds.top + (1 - p.y) * bounds.height / 2 };
      });
      await page.mouse.click(point.x, point.y); await settled();
    };
    await page.goto(origin);
    await button('Squads').click(); await settled();
    await button('New squad').click();
    await page.keyboard.press('Escape'); await settled();
    assert.deepEqual(await squads(), [], 'Back removes an uncommitted formation preview.');
    await button('New squad').click(); await chooseLeader();
    assert.equal((await squads()).length, 1);
    await page.keyboard.press('Escape'); await settled();
    assert.deepEqual(await squads(), [], 'Back cancels a fresh assembly through its delete command.');
    await button('New squad').click(); await chooseLeader();
    await button('Add 5').click(); await settled(); await button('Done').click(); await settled();
    const first = (await squads())[0];
    await button('Equip').click(); await button('All').click();
    await button('Choose equipment').click(); await button('Sniper rifle').click();
    await button('Give 3 · 90 cr').click(); await settled();
    await page.keyboard.press('Escape'); await button('More equipment').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.hangar-current').textContent(), 'Equip · 6 selected');
    await page.keyboard.press('Escape'); await button('Members').waitFor();
    await button('Members').click(); await button('Add').click(); await button('Add 5').click(); await settled();
    await page.keyboard.press('Escape'); await settled();
    assert.equal(await page.evaluate(() => window.__hangar.formation.slots.length), 11, 'Back from adding to an existing squad preserves committed members.');
    await button('Members').click(); await button('Remove').click();
    await page.keyboard.press('Escape'); await button('Leader').waitFor();
    await page.keyboard.press('Escape'); await button('Manage').click();
    await button('Delete').click(); await page.keyboard.press('Escape'); await button('Rename').click();
    const name = page.getByRole('textbox', { name: 'Squad name' });
    await name.fill('Unsaved rename'); await page.keyboard.press('Escape');
    await button('Done').click();
    assert.ok(!(await page.locator('.hangar-current').textContent()).includes('Unsaved rename'));
    await button('New squad').click(); await chooseLeader(); await button('Done').click(); await settled();
    await page.evaluate(id => window.__hangar.focusId(id), first); await settled();
    await button('Whole army').click(); await button('Back').click();
    await button('Squads').click(); await settled();
    assert.equal(await page.evaluate(() => window.__hangar.formation.id), first, 'Reopen restores squad identity instead of sorted index.');
    assert.equal(await page.evaluate(() => window.__hangar.viewMode), 'army');
    await button('Squad view').click(); await button('Manage').click(); await button('Delete').click();
    await button('Delete squad').click(); await settled();
    assert.equal(await page.evaluate(() => window.__hangar.formation.id), 'unassigned');
    await button('Back').click();
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Squad navigation passed at phone/desktop sizes: draft cancellation, equipment/membership Back, input Escape, immutable command snapshots and focus/view restoration.');
} catch (error) {
  for (const ctx of browser.contexts()) for (const page of ctx.pages())
    console.log('Squad navigation failure:', await page.locator('.hangar-current, .hangar-error, .hangar-actions, .hangar-status').allTextContents());
  throw error;
} finally { await browser.close(); }
