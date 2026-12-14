/**
 * Live results and Battle Honors (plan §6 E1/E2, §7 D1 receipt). Builds its own bundle in `browser-test` mode against a
 * copy of tests/fixtures/campaign-library.json and serves it by routing requests (no server). Per viewport (390×844,
 * 320×568, 1280×800 with reduced motion), on the plain button frontend:
 *
 * 1. Test Planet A, mission 1: a 14-way tie for the most kills (a fallen soldier outkills them and is excluded). The
 *    result opens minimized (no scrim, battlefield takes touches), in both layouts (?results=strip|tab over the same
 *    battle). Expand / collapse / Back, one individual promotion, then Promote All (13): one award save, one celebration.
 *    While awards wait only Promote shows; once none wait, Next Mission is the large primary action, Return to Ship the
 *    smaller secondary. Promote and Return/Next are never visible together.
 * 2. Next Mission goes straight into mission 2's deployment. Its win completes the planet: Promote All alone, then one primary Return to
 *    Ship, which returns once; the bridge shows the capture receipt.
 * 3. Test Planet B: a defeat (single Return to Ship, no awards), then a win with a very large balance and a capture bonus.
 *
 * Screenshots go to artifacts/pluto-loop/results/. PROMOTION_SKIP_BUILD=1 reuses the last bundle; PROMOTION_WIDTHS=390
 * runs one viewport.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import library from '../tests/fixtures/campaign-library.json' with { type: 'json' };

const fixture = structuredClone(library);
for (const level of fixture.levels) { level.spawnMode = 'free'; level.zones = []; }
// Planet B: a one-time capture bonus and a very large victory payout (the large-balance layout check).
fixture.campaigns[1].creditReward = 99_999;
fixture.levels.find(level => level.id === 'test-landing').victoryPayout = 99_999;
const shots = 'artifacts/pluto-loop/results';
await mkdir(shots, { recursive: true });
await writeFile('artifacts/promotion-library.json', JSON.stringify(fixture));
const bundle = resolve('artifacts/promotion-browser-build');
if (process.env.PROMOTION_SKIP_BUILD !== '1' || !existsSync(resolve(bundle, 'index.html'))) {
  // Seed known participants through the placement fixture. Cockpit launch is covered separately.
  process.env.VITE_PLAN_DEPLOYMENT = '1';
  await build({ mode: 'browser-test', logLevel: 'warn', resolve: { alias: { '../content/library.json': resolve('artifacts/promotion-library.json') } }, build: { outDir: bundle } });
}
const browser = await launchBattleBrowser(), origin = 'http://promotion.local';
const only = process.env.PROMOTION_WIDTHS?.split(',').map(Number);
try {
  for (const width of only ?? [390, 320, 1280]) {
    const height = width === 320 ? 568 : width === 1280 ? 800 : 844, size = `${width}x${height}`, mobile = width < 600;
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile, reducedMotion: width === 1280 ? 'reduce' : 'no-preference' });
    ctx.setDefaultTimeout(20000);
    await ctx.route(origin + '/**', route => {
      const path = new URL(route.request().url()).pathname, file = resolve(bundle, '.' + (path === '/' ? '/index.html' : path));
      return file.startsWith(bundle + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
    });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // Count promotion fanfares (their top note) as they actually start on the shared audio engine.
    await page.addInitScript(() => {
      window.__fanfares = 0;
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function(...args) { if (this.frequency.value === 1046.5) window.__fanfares++; return start.apply(this, args); };
    });
    const tap = locator => mobile ? locator.tap() : locator.click();
    const results = page.locator('.mission-result[data-results]');
    const compact = results.locator('[data-expand]'), report = results.locator('.results-report');
    const action = name => results.locator(`[data-result-action="${name}"]`);
    const setLayout = async layout => {
      await page.evaluate(layout => history.replaceState(null, '', `?results=${layout}`), layout);
      // Any render picks the layout up; expanding and collapsing changes nothing else.
      await tap(compact); await report.waitFor(); await tap(results.locator('[data-collapse]')); await compact.waitFor();
      await page.waitForFunction(layout => document.querySelector('.mission-result[data-results]')?.dataset.results === layout, layout);
    };
    const promoted = () => page.evaluate(() => (window.__journeyEvents ?? []).filter(event => event.name === 'honors_promoted').map(event => event.payload));
    const settled = () => page.waitForFunction(() => !document.querySelector('.mission-result[data-results]')?.hasAttribute('data-busy'));
    const fanfares = () => page.evaluate(() => window.__fanfares);

    /** Opens `levelId` live, places at least `soldiers` and starts the battle. */
    async function launch(levelId, soldiers, opened = false) {
      if (!opened) await page.locator(`[data-mission="${levelId}"][data-mode="live"]`).click();
      await page.waitForFunction(() => window.__mission?.deploying);
      const spawn = fixture.levels.find(level => level.id === levelId).spawn;
      await page.evaluate(async ({ spawn, soldiers }) => {
        const { sim, deployment } = window.__mission;
        for (const dz of [0, -4, 4, 8, -8, 12]) for (const dx of [0, -4, 4, 8, -8, 12]) {
          const x = ((spawn.x + dx) / 50 - 1) * sim.grid.halfWidth, z = ((spawn.z + dz) / 50 - 1) * sim.grid.halfDepth;
          deployment.tap({ x, y: sim.terrain.heightAt(x, z), z });
          await deployment.flush();
          if (deployment.preview.records.size >= soldiers) return;
        }
        throw new Error(`Could not place ${soldiers} soldiers`);
      }, { spawn, soldiers });
      await page.locator('[data-deploy]').click();
      await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
    }
    /** Ends the battle: `tie` survivors share the top kill count (a fallen soldier outkills them), or the army falls. */
    async function finish({ tie = 0, lose = false } = {}) {
      const outcome = await page.evaluate(({ tie, lose }) => {
        const { sim, records } = window.__mission;
        sim.weaponsEnabled = false;
        const ids = [...records.keys()], enemies = [];
        for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1 && sim.hp[i] > 0) enemies.push(i);
        if (lose) { for (const id of ids) if (sim.byId.has(id)) sim.damage(id, 1e9); }
        else {
          const tied = ids.slice(0, tie), leader = ids[tie];
          // Each tied soldier kills one enemy; the leader kills the rest and then falls.
          enemies.forEach((slot, i) => sim.queueDamage(slot, 1e9, i < tie ? tied[i] : leader, 0));
          sim.applyPendingDamage(); sim.damage(leader, 1e9);
        }
        for (let n = 0; n < 240 && sim.result === 'running'; n++) sim.step();
        return sim.result;
      }, { tie, lose });
      assert.equal(outcome, lose ? 'sectoids' : 'plutonians');
      await compact.waitFor();
      await settled();
      await page.waitForFunction(() => !document.querySelector('[data-save-note]'));
    }
    /** The battlefield takes touches everywhere outside the summary and actions, and nothing covers it. */
    async function battlefieldFree(name) {
      assert.equal(await results.evaluate(node => [getComputedStyle(node).backgroundImage, getComputedStyle(node).pointerEvents].join()), 'none,none', `${name}: no scrim, no touch-blocking layer`);
      assert.equal(await report.isVisible(), false, `${name}: the detailed report starts closed (no flash)`);
      const field = await page.locator('#viewport canvas').boundingBox();
      const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, { x: field.x + field.width / 2, y: field.y + field.height * .5 });
      assert.equal(hit, 'CANVAS', `${name}: the middle of the screen is the battlefield`);
      const camera = () => page.evaluate(() => window.__mission.renderer.camera.position.toArray().map(value => value.toFixed(3)).join());
      const from = await camera();
      await page.mouse.move(field.x + field.width / 2, field.y + field.height * .5);
      for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 240); await page.waitForTimeout(60); }
      await page.waitForFunction(from => window.__mission.renderer.camera.position.toArray().map(value => value.toFixed(3)).join() !== from, from, { timeout: 5000 });
      // The summary and actions stay inside the screen, clear of the audio button, as touch targets.
      const audio = await page.locator('.game-audio-floating summary').boundingBox();
      for (const box of [await compact.boundingBox(), ...await Promise.all((await results.locator('.results-bottom button').all()).map(button => button.boundingBox()))]) {
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width + .5 && box.y + box.height <= height + .5, `${name}: control on screen ${JSON.stringify(box)}`);
        assert.ok(box.height >= 47.5, `${name}: 48px touch target ${JSON.stringify(box)}`);
        if (audio) assert.ok(box.x + box.width <= audio.x || box.y >= audio.y + audio.height || box.y + box.height <= audio.y, `${name}: clear of the audio button`);
      }
      assert.equal(await compact.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, `${name}: the summary fits on one screen width`);
    }
    async function bothLayouts(name, check) {
      for (const layout of ['strip', 'tab']) {
        await setLayout(layout);
        await check?.(layout);
        await battlefieldFree(`${name} ${layout} ${size}`);
        await page.screenshot({ path: `${shots}/${name}-${layout}-${size}.png` });
      }
    }

    await page.goto(origin + '/?frontend=buttons');
    await page.getByRole('button', { name: 'Campaign', exact: true }).click();
    await page.locator('[data-campaign="test-campaign"]').click();

    // 1 · Mission 1: a 14-way tie, the non-final win.
    await launch('test-crater', 15);
    await finish({ tie: 14 });
    assert.equal(await results.getAttribute('data-results'), 'tab', 'The tab is the default layout');
    assert.match(await compact.textContent(), /Victory.*1 dead.*cr.*14 ready/s);
    assert.equal(await results.locator('[data-result-action]').count(), 0, 'No Next Mission / Return to Ship while awards wait');
    assert.equal(await results.locator('[data-results-promote="all"]').textContent(), '★Promote All (14)');
    assert.equal(await page.locator('.battle-honors').count(), 0, 'No 3D honors while minimized');
    await bothLayouts('nonfinal-14-honorees', async layout => {
      if (layout === 'tab') {
        assert.match(await compact.textContent(), /Victory.*1 dead.*cr.*14 ready/s);
        assert.doesNotMatch(await compact.textContent(), /View report/, 'the chevron alone expands the report');
        assert.match(await compact.getAttribute('aria-label'), /View report/);
      }
    });
    await setLayout('strip');

    // Expand: the detailed report scrolls and collapses again; Back opens a minimized report before anything else.
    await tap(compact);
    await report.waitFor();
    await page.locator('.battle-honors .honor-stage canvas').waitFor();
    assert.equal(await results.evaluate(node => getComputedStyle(node).pointerEvents), 'auto');
    assert.match(await report.locator('[data-honor-count]').textContent(), /0 promoted · 14 waiting/);
    assert.equal(await report.getByText('Deaths', { exact: true }).count(), 1);
    assert.equal(await report.getByText('Left behind', { exact: true }).count(), 1);
    await page.screenshot({ path: `${shots}/expanded-bulk-${size}.png` });
    await report.evaluate(node => { node.scrollTop = node.scrollHeight; });
    assert.ok(await report.evaluate(node => node.scrollTop > 0 || node.scrollHeight <= node.clientHeight), 'The expanded report scrolls');
    await tap(results.locator('[data-collapse]'));
    await compact.waitFor();
    assert.equal(await page.locator('.battle-honors').count(), 0, 'Collapsing releases the 3D honors');
    await page.keyboard.press('Escape');
    await report.waitFor();
    assert.equal(await page.locator('.mission-result[data-results]').count(), 1, 'Back stayed on the results');

    // One individual promotion from the honors card: one celebration after the save.
    const before = await fanfares();
    await report.evaluate(node => { node.scrollTop = 0; });
    await tap(report.locator('[data-honor-promote]'));
    await report.locator('.honor-status').filter({ hasText: 'promoted to Rank 2' }).waitFor();
    await settled();
    assert.match(await report.locator('[data-honor-count]').textContent(), /1 promoted · 13 waiting/);
    assert.equal(await fanfares(), before + 1, 'one fanfare for one promotion');
    await tap(results.locator('[data-collapse]'));
    assert.match(await compact.textContent(), /1\/14/);

    // Promote All (13) from the compact bar: one award save, one celebration, no double ranks on a repeat.
    assert.equal(await results.locator('[data-results-promote="all"]').textContent(), '★Promote All (13)');
    await tap(results.locator('[data-results-promote="all"]'));
    await settled();
    await page.waitForFunction(() => /14\/14/.test(document.querySelector('[data-expand]').textContent));
    assert.deepEqual((await promoted()).filter(event => event.bulk).map(event => event.count), [13], 'one bulk award write for thirteen soldiers');
    assert.equal(await fanfares(), before + 2, 'one celebration for the whole batch');
    assert.equal(await results.locator('[data-results-promote]').count(), 0, 'nothing left to promote');
    assert.equal(await results.locator('.results-nav button').first().getAttribute('data-result-action'), 'next', 'Next Mission comes first');
    const [nextBox, returnBox] = [await action('next').boundingBox(), await action('return').boundingBox()];
    assert.ok(nextBox.width > returnBox.width && nextBox.height >= returnBox.height, 'Next Mission is the largest button');
    assert.equal(await action('next').evaluate(node => node.classList.contains('primary')), true);
    assert.equal(await action('return').evaluate(node => node.classList.contains('secondary')), true);
    await page.screenshot({ path: `${shots}/nonfinal-all-promoted-${size}.png` });
    await tap(compact); await report.waitFor();
    assert.match(await report.locator('[data-honor-count]').textContent(), /14 promoted · 0 waiting/);
    assert.equal(await report.locator('[data-honor-promote]:not([hidden])').count(), 0);
    await tap(results.locator('[data-collapse]'));

    // 2 · Next Mission goes straight into mission 2's deployment (no mission select).
    await tap(action('next'));
    await page.waitForFunction(() => window.__mission?.deploying);
    assert.equal(await page.locator('[data-mission="test-ridge"][data-mode="live"]:visible').count(), 0, 'Next Mission skips mission select');
    assert.equal(await page.locator('.mission-result[data-results]').count(), 0, 'The results are gone after navigation');
    await page.screenshot({ path: `${shots}/next-mission-deploy-${size}.png` });
    await launch('test-ridge', 3, true);
    await finish({ tie: 2 });
    // Awards waiting: only Promote All; Return to Ship appears once they are saved.
    assert.equal(await results.locator('[data-result-action]').count(), 0, 'No Return to Ship while awards wait');
    assert.equal(await results.locator('[data-results-promote="all"]').textContent(), '★Promote All (2)');
    await bothLayouts('final-victory');
    await setLayout('strip');
    const bulkBefore = (await promoted()).length, fanfaresBefore = await fanfares();
    await tap(results.locator('[data-results-promote="all"]'));
    await settled();
    await action('return').waitFor();
    assert.equal(await results.locator('[data-results-promote]').count(), 0);
    assert.equal(await results.locator('.results-nav button').count(), 1, 'One action after the final win');
    assert.equal(await action('return').evaluate(node => node.classList.contains('primary')), true, 'Return to Ship is primary');
    await page.screenshot({ path: `${shots}/final-victory-promoted-${size}.png` });
    await tap(action('return'));
    // The bridge receipt: Planet captured, name, new equipment and hourly contribution, the empire total underneath.
    const receipt = page.locator('.bridge-receipt .capture-receipt');
    await receipt.waitFor();
    assert.equal((await promoted()).length, bulkBefore + 1, 'one award write before leaving');
    assert.equal(await fanfares(), fanfaresBefore + 1, 'one celebration');
    assert.match(await receipt.locator('.receipt-kicker').textContent(), /Planet captured/);
    assert.equal(await receipt.locator('h1').textContent(), 'Test Planet A');
    assert.match(await receipt.locator('[data-receipt="unlocked"]').textContent(), /Sniper/);
    assert.match(await receipt.locator('[data-receipt="rates"]').textContent(), /\+10 cr\/hour.*\+1 Plutonian\/hour/s);
    assert.match(await receipt.locator('[data-receipt="empire"]').textContent(), /Empire total/);
    await page.screenshot({ path: `${shots}/capture-receipt-${size}.png` });
    await tap(receipt.locator('summary'));
    assert.match(await receipt.textContent(), /Missions won\s*2/);
    assert.match(await receipt.textContent(), /People promoted/);
    await page.screenshot({ path: `${shots}/capture-receipt-details-${size}.png` });
    await tap(receipt.getByRole('button', { name: 'View the map' }));
    await receipt.waitFor({ state: 'detached' });

    // 3 · Planet B: a defeat (no awards, one Return to Ship), then a win with a very large balance and a capture bonus.
    if (!await page.locator('[data-campaign="test-second-campaign"]').count()) await page.getByRole('button', { name: 'Campaign', exact: true }).click();
    await page.locator('[data-campaign="test-second-campaign"]').click();
    await launch('test-landing', 3);
    await finish({ lose: true });
    assert.match(await compact.textContent(), /Defeat/);
    assert.equal(await results.locator('.results-nav button').count(), 1);
    assert.equal(await results.locator('[data-results-promote]').count(), 0, 'No award prompt after a defeat');
    await bothLayouts('defeat');
    await setLayout('strip');
    await tap(action('return'));
    await page.locator('[data-mission="test-landing"][data-mode="live"]').waitFor();
    await launch('test-landing', 3);
    await finish({ tie: 2 });
    await bothLayouts('large-balance', async layout => assert.match(await compact.textContent(), /\dM cr|\d+k cr/, `${layout}: a large balance is abbreviated`));
    await setLayout('strip');
    await tap(compact); await report.waitFor();
    const ledger = await report.locator('[data-ledger]').textContent();
    assert.match(ledger, /Planet capture bonus \(one time\)\s*\+99,999 cr/, 'the capture bonus is itemized');
    assert.match(ledger, /After the battle/);
    await page.screenshot({ path: `${shots}/large-balance-expanded-${size}.png` });
    await tap(results.locator('[data-collapse]'));
    // Back on the bridge the receipt leads with the one-time capture bonus, already in the saved balance.
    await tap(results.locator('[data-results-promote="all"]'));
    await settled();
    await tap(action('return'));
    await receipt.waitFor();
    assert.match(await receipt.locator('[data-receipt="grant"]').textContent(), /\+99,999 cr/);
    assert.match(await receipt.locator('[data-receipt="empire"]').textContent(), /\+20 cr\/hour.*\+2 Plutonians\/hour/s, 'two captured planets');
    await page.screenshot({ path: `${shots}/capture-receipt-bonus-${size}.png` });
    await page.keyboard.press('Escape');
    await receipt.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []); await ctx.close();
  }
  console.log('Promotions passed: compact results (strip/tab), expand/collapse/Back, one and bulk promotions, Promote never beside Return/Next, Next Mission, final win, defeat, receipt at 390/320/1280px.');
} finally { await browser.close(); }
