// Bridge journey review (plan §4, §8 "Title and forward C&C" and "System and sites"): walks the ship frontend on phone
// viewports and saves the review frames, with assertions on the map's behaviour along the way.
// Needs a running dev server (npx vite --port 5191 --strictPort --host 127.0.0.1) or BRIDGE_ORIGIN.
// Run from the repo root: node scripts/bridge-review.mjs [outDir]   (default artifacts/pluto-loop/bridge)
// Uses the dev-only test catalogs ?catalog=epsilon-two-site / epsilon-three-site: Epsilon IV with 2 or 3 sites is a FIXTURE.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { launchBattleBrowser } from './battle-browser.mjs';

const origin = process.env.BRIDGE_ORIGIN ?? 'http://127.0.0.1:5191';
const out = process.argv[2] ?? 'artifacts/pluto-loop/bridge';
const EPSILON = '3771915158-661579380-3118479143-1294242304';
mkdirSync(out, { recursive: true });
const browser = await launchBattleBrowser();
const errors = [];

async function open(viewport, catalog, { reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true, reducedMotion });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${viewport.width}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${viewport.width}: ${m.text()}`); });
  await page.goto(`${origin}/?frontend=ship${catalog ? `&catalog=${catalog}` : ''}`);
  await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 60000 });
  return { context, page };
}
const targets = page => page.evaluate(() => window.__menu.mapTargets());
const target = async (page, id) => (await targets(page)).find(t => t.id === id);
const settled = page => page.waitForFunction(() => { const m = window.__menu.map; return m.ready && !m.travelling && !m.walking; }, null, { timeout: 30000 });
async function enter(page) {
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.locator('.bridge-label[data-map-kind=body]').first().waitFor({ timeout: 30000 });
  await settled(page);
}
/** Draw every pick area (circle) and label box over the page, for the tap-region review frame. */
async function overlayTapRegions(page) {
  await page.evaluate(() => {
    const layer = document.createElement('div');
    layer.id = 'tap-review';
    layer.style.cssText = 'position:fixed;inset:0;z-index:999;pointer-events:none';
    for (const t of window.__menu.mapTargets()) {
      if (!t.visible) continue;
      const ring = document.createElement('div');
      ring.style.cssText = `position:absolute;left:${t.x - t.radius}px;top:${t.y - t.radius}px;width:${t.radius * 2}px;height:${t.radius * 2}px;border:2px dashed #ff4fd8;border-radius:50%;background:#ff4fd822`;
      layer.append(ring);
    }
    for (const label of document.querySelectorAll('.bridge-label:not([data-off])')) {
      const r = label.getBoundingClientRect(), box = document.createElement('div');
      box.style.cssText = `position:absolute;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;outline:2px solid #4fd8ff`;
      layer.append(box);
    }
    document.body.append(layer);
  });
}

try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    const size = `${viewport.width}x${viewport.height}`;
    const shot = (page, name) => page.screenshot({ path: `${out}/${size}-${name}.png` });
    // --- Two-site Epsilon IV fixture: the full journey ---
    {
      const { context, page } = await open(viewport, 'epsilon-two-site');
      await page.waitForTimeout(1800); await shot(page, '01-exterior-above-pluto');
      await page.getByRole('button', { name: 'Start', exact: true }).click();
      await page.locator('.bridge-label[data-map-kind=body]').first().waitFor({ timeout: 30000 });
      await shot(page, '02-first-settled-interior');
      await settled(page);
      assert.equal(await page.locator('text=Simulate').count(), 0, 'no Simulate on the bridge');
      const hiddenShortcuts = page.locator('[data-go="armory"], [data-go="squads"], [data-go="settings"]');
      assert.equal(await hiddenShortcuts.count(), 0, 'the bridge has no Armory, Squads, or Settings shortcut');
      assert.equal(await page.locator('[data-go="campaign"]').count(), 0, 'the old Attack list is gone from the ship');
      const bodies = await page.evaluate(() => window.__menu.map.bodies);
      assert.ok(bodies.includes('pluto') && bodies.includes(EPSILON), 'Pluto and Epsilon IV are on the table');
      const labels = await page.locator('.bridge-label[data-map-kind="body"]').allTextContents();
      assert.deepEqual(labels, bodies.map(() => ''), 'system map buttons have no visible labels');
      assert.equal(await page.evaluate(() => window.__menu.map.shipLocation), 'pluto');
      const idle = await page.evaluate(() => window.__menu.cameraPose);
      await page.waitForTimeout(10000); await shot(page, '03-room-after-10s-idle');
      assert.deepEqual(await page.evaluate(() => window.__menu.cameraPose), idle, 'the camera holds still while idle (no drift round the table)');
      await shot(page, '04-system-map-locks');
      await overlayTapRegions(page); await shot(page, '04b-system-map-tap-regions');
      await page.evaluate(() => document.getElementById('tap-review')?.remove());

      // A drag across Epsilon IV never opens a card (it turns the player's head; turn him back after).
      const facing = await page.evaluate(() => window.__menu.player);
      const epsilon = await target(page, EPSILON);
      await page.mouse.move(epsilon.x, epsilon.y); await page.mouse.down();
      await page.mouse.move(epsilon.x + 60, epsilon.y + 10, { steps: 6 }); await page.mouse.up();
      await page.waitForTimeout(300);
      assert.equal(await page.locator('.bridge-card').count(), 0, 'a drag does not open a preview');
      await page.evaluate(({ x, z, yaw, pitch }) => window.__menu.setPlayer({ x, z, yaw, pitch }), facing);

      // A locked world explains the starter requirement; Back closes the preview.
      const locked = bodies.find(id => id !== 'pluto' && id !== EPSILON);
      await page.locator(`.bridge-label[data-map-id="${locked}"]`).focus(); await page.keyboard.press("Enter");
      await page.locator('.bridge-locked').waitFor();
      await page.waitForTimeout(400); await shot(page, '04c-locked-preview');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      assert.equal(await page.locator('.bridge-card').count(), 0, 'Back closes the preview first');

      // Epsilon IV by a touch on the body itself.
      const e2 = await target(page, EPSILON);
      await page.touchscreen.tap(e2.x, e2.y);
      await page.locator('.bridge-card [data-travel]').waitFor({ timeout: 5000 }).catch(async reason => { await shot(page, 'FAILED-tap'); console.log(JSON.stringify(e2), await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 200), e2)); throw reason; });
      assert.equal(await page.evaluate(() => window.__menu.map.shipLocation), 'pluto', 'the ship stays over Pluto while previewing');
      await page.waitForTimeout(400); await shot(page, '05-planet-preview');

      // A drag while the preview is up does nothing (locked), then confirm: the jump plays from where the player looks.
      await page.mouse.move(viewport.width * 0.2, viewport.height * 0.45); await page.mouse.down();
      await page.mouse.move(viewport.width * 0.8, viewport.height * 0.45, { steps: 8 }); await page.mouse.up();
      await page.waitForTimeout(300);
      await page.locator('.bridge-card [data-travel]').click();
      await page.waitForFunction(() => window.__menu.map.travelling);
      await page.waitForTimeout(1500); await shot(page, '06-mid-jump');
      await page.locator('.bridge-label[data-map-kind="site"]').first().waitFor({ timeout: 20000 });
      await settled(page); await page.waitForTimeout(1000);
      await shot(page, '07-above-epsilon-two-sites');
      const map = await page.evaluate(() => window.__menu.map);
      assert.ok(map.globe && map.sites.length === 2 && map.world.startsWith(EPSILON), 'the globe and the windows show Epsilon IV');
      const first = (await targets(page)).filter(t => t.visible);
      assert.ok(first.length >= 1, 'the first ready site faces the camera');

      await page.getByRole('button', { name: 'Next site' }).waitFor();
      assert.equal(await hiddenShortcuts.count(), 0, 'the globe only offers mission navigation in the dock');

      // Rear site: turn the globe until the hidden one comes round, then tap it. The globe is planet-sized (the camera
      // never approaches it), so on a short screen the mission card can cover it: then Next site is the way round.
      let rear = (await targets(page)).find(t => !t.visible) ?? (await targets(page))[1];
      const grip = () => page.evaluate(() => {
        const g = window.__menu.globeScreen(), canvas = document.querySelector('.ship-menu canvas, canvas');
        for (const [dx, dy] of [[0, 0], [0, -0.8], [-0.8, 0], [0.8, 0], [0, -1.3], [-1.3, 0], [1.3, 0]]) {
          const x = g.x + dx * g.radius, y = g.y + dy * g.radius;
          if (document.elementFromPoint(x, y) === canvas) return { x, y };
        }
        return null;
      });
      const start = await grip();
      for (let i = 0; start && i < 10 && !(await target(page, rear.id)).visible; i++) {
        const at = await grip() ?? start;
        await page.mouse.move(at.x, at.y); await page.mouse.down();
        await page.mouse.move(at.x + viewport.width * 0.3, at.y, { steps: 6 }); await page.mouse.up();
        await page.waitForTimeout(600);
      }
      if (start) {
        rear = await target(page, rear.id);
        assert.ok(rear.visible, 'a far-side site can be turned into view');
        await page.touchscreen.tap(rear.x, rear.y);
      } else {
        console.log(`${size}: the mission card covers the globe; reaching the far-side site with Next site`);
        await page.locator('[data-next-site]').click();
      }
      await page.locator('.bridge-card [data-launch="live"]').waitFor();
      await page.waitForTimeout(700); await shot(page, '08-rear-site-selected');
      assert.equal(await page.locator('.bridge-card button', { hasText: 'Simulate' }).count(), 0, 'Deploy is the only launch action');
      await overlayTapRegions(page); await shot(page, '08b-globe-tap-regions');
      await page.evaluate(() => document.getElementById('tap-review')?.remove());
      // Back: the globe's pane is always up, so one Back leaves the planet for the system map, without flying home.
      await page.getByRole('button', { name: 'Back' }).click();
      await page.locator('.bridge-label[data-map-kind="body"]').first().waitFor();
      assert.equal(await page.locator('[data-launch]').count(), 0, 'Back closes the site preview');
      assert.ok(await page.evaluate(() => window.__menu.player.control), 'back on the system map, the player has control again');
      await page.waitForTimeout(1200);
      assert.ok((await page.evaluate(() => window.__menu.map.world)).startsWith(EPSILON), 'Back to the system map keeps the ship above Epsilon IV');
      assert.equal(await page.evaluate(() => window.__menu.map.shipLocation), EPSILON, 'the ship marker follows the occupied world');
      await shot(page, '09-system-map-ship-at-epsilon');

      // Captured: win the starter through the dev console, then the table and its label mark it.
      await page.keyboard.press('Backquote');
      await page.locator('.pdc input').fill('complete epsilon');
      await page.locator('.pdc input').press('Enter');
      await page.locator('.pdc-log').filter({ hasText: /Completed: Epsilon IV/ }).waitFor();
      await page.keyboard.press('Escape');
      await page.locator(`.bridge-label[data-map-id="${EPSILON}"][data-status="captured"]`).waitFor({ timeout: 10000 });
      await page.waitForTimeout(800); await shot(page, '10-captured-marker');
      // The ship is at Epsilon IV: its planet goes straight to mission select (no Travel).
      await page.locator(`.bridge-label[data-map-id="${EPSILON}"]`).focus(); await page.keyboard.press('Enter');
      await page.locator('[data-next-site]').click();
      await page.locator('.bridge-status[data-status="won"]').waitFor();
      const completed = await page.locator('.bridge-card h2').innerText();
      await page.locator('[data-next-site]').click();
      assert.notEqual(await page.locator('.bridge-card h2').innerText(), completed, 'cycle past completed sites');
      assert.equal(await page.locator('[data-launch]').count(), 0, 'a completed site cannot be replayed');
      await context.close();
    }
    // --- Three-site fixture: the globe with three sites ---
    {
      const { context, page } = await open(viewport, 'epsilon-three-site');
      await enter(page);
      await page.locator(`.bridge-label[data-map-id="${EPSILON}"]`).focus(); await page.keyboard.press("Enter");
      await page.locator('.bridge-card [data-travel]').click();
      await page.locator('.bridge-label[data-map-kind="site"]').first().waitFor({ timeout: 20000 });
      await settled(page); await page.waitForTimeout(1200);
      assert.equal((await page.evaluate(() => window.__menu.map.sites)).length, 3, 'three sites on the three-site globe');
      await shot(page, '11-above-epsilon-three-sites');
      // Focus cycling reaches every site.
      await page.locator('[data-next-site]').click(); await page.locator('[data-launch="live"]').waitFor();
      await page.waitForTimeout(900); await shot(page, '12-next-site');
      await context.close();
    }
  }
  // --- Desktop: the arrival view on a wide screen ---
  {
    const { context, page } = await open({ width: 1280, height: 800 }, '');
    await enter(page); await page.waitForTimeout(800);
    await page.screenshot({ path: `${out}/1280x800-02-first-settled-interior.png` });
    await context.close();
  }
  // --- Real catalog (one Epsilon IV site) and reduced motion: the jump is a short fade ---
  {
    const { context, page } = await open({ width: 390, height: 844 }, '', { reducedMotion: 'reduce' });
    await enter(page);
    await page.locator(`.bridge-label[data-map-id="${EPSILON}"]`).focus(); await page.keyboard.press("Enter");
    await page.locator('.bridge-card [data-travel]').click();
    await page.waitForTimeout(250); await page.screenshot({ path: `${out}/390x844-13-reduced-motion-jump.png` });
    await page.locator('.bridge-label[data-map-kind="site"]').first().waitFor({ timeout: 10000 });
    await settled(page); await page.waitForTimeout(600);
    await page.screenshot({ path: `${out}/390x844-14-one-site-globe.png` });
    await context.close();
  }
} finally {
  await browser.close();
  const real = errors.filter(text => !/AudioContext/.test(text));
  console.log(real.length ? `Errors:\n${real.join('\n')}` : 'No page errors.');
  if (real.length) process.exitCode = 1;
}
