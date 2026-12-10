import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import library from '../tests/fixtures/campaign-library.json' with { type: 'json' };

const build = resolve('artifacts/squad-deploy-browser-build'), origin = 'http://squad-deploy.test';
await mkdir('artifacts', { recursive: true });
const seed = `
content.settings.squadGoOrders = !new URLSearchParams(location.search).has('no-go');
const { changeSquads } = await import('./campaign.ts');
await store.commit(save => {
  let next = save;
  next = changeSquads(next, { type: 'create', id: 'snipers', name: 'Snipers', leader: 91 });
  next = changeSquads(next, { type: 'add', id: 'snipers', soldiers: [92, 93, 94] });
  next = changeSquads(next, { type: 'create', id: 'scouts', name: 'Scouts', leader: 81 });
  next = changeSquads(next, { type: 'add', id: 'scouts', soldiers: [82, 83] });
  return { ...next, army: { ...next.army, soldiers: next.army.soldiers.map(s => s.id >= 91 && s.id <= 94 ? { ...s, inventory: s.inventory | 4 | 64 } : s) } };
});
`;
await buildVite({ mode: 'browser-test', resolve: { alias: { '../content/library.json': resolve('tests/fixtures/campaign-library.json') } },
  plugins: [{ name: 'squad-deploy-fixture', enforce: 'pre', transform(code, id) {
    if (id.replaceAll('\\', '/').endsWith('/src/frontend.ts')) return code.replace('const menu = document.createElement', seed + '\nconst menu = document.createElement');
  } }], build: { outDir: build } });
const browser = await launchBattleBrowser();
try {
  for (const viewport of [{ width: 320, height: 568 }, { width: 412, height: 915 }, { width: 915, height: 412 }, { width: 1280, height: 800, desktop: true }, { width: 390, height: 844, noGo: true }]) {
    const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: true, isMobile: !viewport.desktop, reducedMotion: 'reduce' });
    await ctx.route(`${origin}/**`, route => {
      const path = new URL(route.request().url()).pathname, file = resolve(build, `.${path === '/' ? '/index.html' : path}`);
      return file.startsWith(build + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
    });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button', { name, exact: true });
    const recordIds = () => page.evaluate(() => [...window.__mission.records.values()].map(s => s.id).sort((a, b) => a - b));
    const ready = async () => {
      await page.waitForFunction(() => window.__mission?.deploying);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    };
    const settled = () => page.waitForFunction(() => !window.__mission.deployment.saving);
    const ground = async (offset = 0) => page.evaluate(offset => {
      const { renderer, sim, deployment } = window.__mission, free = deployment.preview.freeNodes;
      const r = renderer.webgl.domElement.getBoundingClientRect(), panel = document.querySelector('.deploy-squads').getBoundingClientRect();
      const controls = [...document.querySelectorAll('.deploy-labels button')].map(b => b.getBoundingClientRect());
      let best, score = Infinity;
      for (let i = 0; i < free.nodes.length; i++) {
        const x = free.x[i], z = free.z[i];
        if (!sim.collision.static.canOccupy(x, z, sim.tuning.radius)) continue;
        const p = renderer.worldScreen(x, sim.terrain.heightAt(x, z), z);
        if (!p || p.x < 24 || p.x > panel.left - r.left - 24 || p.y < 80 || p.y > r.height - 110) continue;
        // Wide enough that the browser's touch adjustment does not snap the tap onto a nearby control.
        if (controls.some(b => p.x + r.left >= b.left - 24 && p.x + r.left <= b.right + 24 && p.y + r.top >= b.top - 24 && p.y + r.top <= b.bottom + 24)) continue;
        const d = (x + 5 + offset) ** 2 + (z - sim.grid.halfDepth * .48) ** 2;
        if (d < score) { score = d; best = { x: r.left + p.x, y: r.top + p.y }; }
      }
      if (!best) throw new Error('No visible legal deployment ground.'); return best;
    }, offset);
    await page.goto(origin + (viewport.noGo ? '/?no-go' : '')); await button('Campaign').click();
    // Campaign opens the planet list; the planet opens its missions.
    await button(`${library.campaigns[0].name}, Available`).click();
    await button(`${library.levels[0].name}, Ready`).click(); await ready();
    await page.getByRole('region', { name: 'Squads', exact: true }).waitFor();
    assert.equal(await page.locator('[data-deploy]').isVisible(), false);
    assert.equal(await page.locator('.deploy-label.enemy').count(), library.levels[0].groups.length);
    const box = await page.locator('.deploy-squads').boundingBox();
    assert.ok(box.x > viewport.width / 2 && box.x + box.width <= viewport.width);
    await button('Snipers').click(); assert.equal(await button('Snipers').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await recordIds(), []);
    await button('Snipers').click(); assert.equal(await button('Snipers').getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await recordIds(), []);
    await button('Scouts').click(); await button('Snipers').click();
    assert.equal(await button('Scouts').getAttribute('aria-pressed'), 'false');
    const one = await ground(); let two;
    await page.touchscreen.tap(one.x, one.y); await settled();
    const squadsBounds = await page.locator('.deploy-squads').boundingBox(), deployBounds = await page.locator('[data-deploy]').boundingBox();
    const squadsGap = deployBounds.y - squadsBounds.y - squadsBounds.height;
    assert.ok(squadsGap >= 8 && squadsGap <= 16, `Squads sit just above deployment buttons (${squadsGap}px gap).`);
    assert.equal(await page.locator('.squad-go').count(), viewport.noGo ? 0 : 1);
    if (!viewport.noGo) {
      assert.equal(await button('Go Snipers').getAttribute('aria-pressed'), 'false');
      await button('Go Snipers').click(); await settled();
      assert.equal(await button('Go Snipers').getAttribute('aria-pressed'), 'true');
      await button('Go Snipers').click(); await settled();
      assert.equal(await button('Go Snipers').getAttribute('aria-pressed'), 'false');
    }
    assert.deepEqual(await recordIds(), [91, 92, 93, 94]);
    assert.ok(await button('Snipers').isDisabled());
    assert.equal(await button('Snipers').getAttribute('aria-pressed'), 'false');
    await button('Scouts').click();
    two = await ground(6);
    await page.touchscreen.tap(two.x, two.y); await settled();
    assert.deepEqual(await recordIds(), [81, 82, 83, 91, 92, 93, 94]);
    const removeX = n => button(`Remove connected group, ${n} soldiers`);
    assert.equal(await page.locator('.deploy-remove').count(), 2, 'Separate squads keep separate X buttons.');
    await removeX(3).click(); await settled();
    assert.deepEqual(await recordIds(), [91, 92, 93, 94], 'Removing one cluster leaves the separate one deployed.');
    assert.ok(await button('Scouts').isEnabled()); assert.ok(await button('Snipers').isDisabled());
    assert.equal(await page.locator('[data-remaining]').textContent(), String(await page.evaluate(() => window.__mission.deployment.preview.army.soldiers.length - 4)));
    // A squad placed against another shares its X, which sits over the combined soldiers' center; Go arrows stay separate.
    // Ground one cell from a placed soldier lies under the X's touch area on small screens, so it goes through the
    // deploy phase's ground-tap entry (the same placement path as a screen tap).
    await button('Scouts').click();
    await page.evaluate(() => {
      const { sim, deployment } = window.__mission, free = deployment.preview.freeNodes, { dx, dz } = sim.terrain;
      const placed = [...deployment.preview.records.keys()].map(id => sim.byId.get(id));
      for (let i = 0; i < free.nodes.length; i++) {
        const x = free.x[i], z = free.z[i];
        const near = Math.min(...placed.map(s => Math.max(Math.abs(sim.x[s] - x) / dx, Math.abs(sim.z[s] - z) / dz)));
        if (near < .5 || near > 1.05 || !sim.collision.static.canOccupy(x, z, sim.tuning.radius)) continue;
        deployment.tap({ x, y: sim.terrain.heightAt(x, z), z }); return;
      }
      throw new Error('No ground beside the placed squad.');
    });
    await settled();
    assert.deepEqual(await recordIds(), [81, 82, 83, 91, 92, 93, 94]);
    assert.equal(await page.locator('.deploy-remove').count(), 1, 'Touching squads share one X.');
    await removeX(7).waitFor();
    assert.equal(await page.locator('.squad-go').count(), viewport.noGo ? 0 : 2);
    if (!viewport.noGo) {
      await button('Go Scouts').click(); await settled();
      assert.equal(await button('Go Scouts').getAttribute('aria-pressed'), 'true');
      assert.equal(await button('Go Snipers').getAttribute('aria-pressed'), 'false', 'Go arrows toggle independently.');
      await button('Go Scouts').click(); await settled();
    }
    const offset = await page.evaluate(() => {
      const { renderer, deployment } = window.__mission, [cluster] = deployment.clusters, { x, y, z } = cluster.center;
      const screen = renderer.worldScreen(x, y + 1.8, z), rect = renderer.webgl.domElement.getBoundingClientRect();
      const box = document.querySelector('.deploy-remove').getBoundingClientRect();
      return Math.hypot(box.left + box.width / 2 - rect.left - screen.x, box.bottom - rect.top - screen.y);
    });
    assert.ok(offset < 2, `The shared X sits over the cluster center (${offset}px off).`);
    await page.screenshot({ path: `artifacts/squad-cluster-${viewport.width}x${viewport.height}.png` });
    await removeX(7).click(); await settled();
    assert.deepEqual(await recordIds(), [], 'One X removes the whole connected cluster.');
    assert.ok(await button('Scouts').isEnabled()); assert.ok(await button('Snipers').isEnabled());
    assert.equal(await page.locator('.squad-go').count(), 0);
    await button('Snipers').click(); await page.touchscreen.tap(one.x, one.y); await settled();
    assert.deepEqual(await recordIds(), [91, 92, 93, 94]);
    await button('Scouts').click(); await button('Scouts').click();
    await page.touchscreen.tap(two.x, two.y); await settled();
    const loose = (await recordIds()).filter(id => ![91, 92, 93, 94].includes(id));
    assert.equal(loose.length, 5); assert.ok(loose.every(id => ![81, 82, 83].includes(id)), 'Loose placements use unassigned soldiers only.');
    await button('Clear All').click(); await settled();
    assert.deepEqual(await recordIds(), []); assert.ok(await button('Snipers').isEnabled()); assert.ok(await button('Scouts').isEnabled());
    assert.equal(await page.locator('[data-deploy]').isVisible(), false);
    await button('Snipers').click(); await page.touchscreen.tap(one.x, one.y); await settled();
    if (!viewport.noGo) { await button('Go Snipers').click(); await settled(); }
    await page.screenshot({ path: `artifacts/squad-deploy-${viewport.width}x${viewport.height}.png` });
    // Checkpoint save and return preserve exact identities and button availability.
    await page.keyboard.press('Escape'); await page.getByRole('dialog').getByRole('button', { name: 'Return to menu', exact: true }).click();
    await button(`${library.levels[0].name}, Ready`).click(); await ready();
    assert.deepEqual(await recordIds(), [91, 92, 93, 94]); assert.ok(await button('Snipers').isDisabled());
    await removeX(4).waitFor();
    if (!viewport.noGo) assert.equal(await button('Go Snipers').getAttribute('aria-pressed'), 'true', 'Auto-Go survives a checkpoint.');
    const another = await ground(6); await button('Scouts').click(); await page.touchscreen.tap(another.x, another.y); await settled();
    await page.locator('[data-deploy]').click(); await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
    assert.deepEqual(await recordIds(), [81, 82, 83, 91, 92, 93, 94]);
    assert.ok(await page.evaluate(() => {
      const { sim, records } = window.__mission;
      return [...records].every(([id, record]) => record.id < 91 || sim.inventory[sim.byId.get(id)] & 4 && sim.inventory[sim.byId.get(id)] & 64);
    }), 'Predefined squad equipment reaches the battle.');
    assert.equal(await page.locator('.deploy-squads').count(), 0);
    assert.equal(await page.locator('.deploy-remove').count(), 0);
    if (viewport.noGo) {
      assert.equal(await page.locator('.squad-go').count(), 0);
      assert.equal(await page.evaluate(() => [...window.__mission.sim.waitingForGo].filter(Boolean).length), 0);
    } else {
      await button('Go Scouts').waitFor();
      assert.equal(await button('Go Snipers').count(), 0, 'Auto-Go squad has no battle arrow.');
      const before = await page.evaluate(() => {
        const { sim, records } = window.__mission;
        return [...records].filter(([, r]) => r.id >= 81 && r.id <= 83).map(([id]) => { const i = sim.byId.get(id); return [id, sim.x[i], sim.z[i]]; });
      });
      await page.waitForFunction(() => window.__mission.sim.tick >= 45);
      assert.ok(await page.evaluate(before => {
        const { sim } = window.__mission;
        return before.every(([id, x, z]) => { const i = sim.byId.get(id); return i !== undefined && sim.x[i] === x && sim.z[i] === z && sim.waitingForGo[i]; });
      }, before), 'Waiting squad stays in position.');
      await page.screenshot({ path: `artifacts/squad-go-${viewport.width}x${viewport.height}.png` });
      await button('Go Scouts').click();
      await page.waitForFunction(() => [...window.__mission.sim.waitingForGo].filter(Boolean).length === 0);
      assert.equal(await button('Go Scouts').count(), 0, 'Go disappears permanently after the order.');
      await page.waitForFunction(before => {
        const { sim } = window.__mission;
        return before.some(([id, x, z]) => { const i = sim.byId.get(id); return i !== undefined && Math.hypot(sim.x[i] - x, sim.z[i] - z) > .1; });
      }, before);
    }
    assert.deepEqual(errors, []); await ctx.close();
  }
  console.log('Squad deployment and Go orders passed: deployment toggles, checkpoint restore, auto-Go, waiting and one-way release, setting off, exact gear and IDs on four mobile viewports and desktop.');
} finally { await browser.close(); }
