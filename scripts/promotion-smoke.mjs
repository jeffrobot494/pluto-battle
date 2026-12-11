import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import library from '../tests/fixtures/campaign-library.json' with { type: 'json' };

const fixture = structuredClone(library);
for (const level of fixture.levels) { level.spawnMode = 'free'; level.zones = []; }
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/promotion-library.json', JSON.stringify(fixture));
const bundle = resolve('artifacts/promotion-browser-build');
await build({ mode: 'browser-test', resolve: { alias: { '../content/library.json': resolve('artifacts/promotion-library.json') } }, build: { outDir: bundle } });
const browser = await launchBattleBrowser(), origin = 'http://promotion.local';
try {
  for (const width of [390, 320, 1280]) {
    const ctx = await browser.newContext({ viewport: { width, height: width === 320 ? 568 : 844 }, hasTouch: width < 600, isMobile: width < 600, reducedMotion: width === 1280 ? 'reduce' : 'no-preference' });
    ctx.setDefaultTimeout(15000);
    await ctx.route(origin + '/**', route => {
      const path = new URL(route.request().url()).pathname, file = resolve(bundle, '.' + (path === '/' ? '/index.html' : path));
      return file.startsWith(bundle + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
    });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // Record actual Web Audio source starts for the short promotion fanfare.
    await page.addInitScript(() => {
      window.__toneStarts = 0;
      window.__fanfareFinishes = 0;
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function(...args) { window.__toneStarts++; if (this.frequency.value === 1046.5) window.__fanfareFinishes++; return start.apply(this, args); };
    });
    await page.goto(origin);
    await page.getByRole('button', { name: 'Campaign', exact: true }).click();
    await page.locator('[data-campaign]').first().click();
    await page.locator('[data-mission][data-mode="live"]').first().click();
    await page.waitForFunction(() => window.__mission?.deploying);
    await page.evaluate(async spawn => {
      const { sim, deployment } = window.__mission;
      for (const dz of [0, -4, 4, 8]) for (const dx of [0, -4, 4, 8]) {
        const x = ((spawn.x + dx) / 50 - 1) * sim.grid.halfWidth, z = ((spawn.z + dz) / 50 - 1) * sim.grid.halfDepth;
        deployment.tap({ x, y: sim.terrain.heightAt(x, z), z });
        await deployment.flush();
        if (deployment.preview.records.size >= 3) return;
      }
      throw new Error('Could not place the test squad');
    }, fixture.levels[0].spawn);
    await page.locator('[data-deploy]').click();
    await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
    const expected = await page.evaluate(width => {
      const { sim, records } = window.__mission;
      sim.weaponsEnabled = false;
      const ids = [...records.keys()], enemies = [];
      for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1 && sim.hp[i] > 0) enemies.push(i);
      // A fallen soldier outkills the two tied survivors, and must still be excluded.
      const chosen = ids.slice(0, 3);
      // Exercise display priority and switching between tied soldiers with different loadouts.
      sim.inventory[sim.byId.get(chosen[0])] = width === 390 ? 31 : width === 320 ? 1 : 2;
      sim.inventory[sim.byId.get(chosen[1])] = width === 390 ? 25 : width === 320 ? 17 : 0;
      records.get(chosen[0]).lifetimeKills = 12;
      enemies.forEach((slot, i) => sim.queueDamage(slot, 1e9, chosen[i < 4 ? 2 : i % 2], 0));
      sim.applyPendingDamage(); sim.damage(chosen[2], 1e9);
      for (let n = 0; n < 120 && sim.result === 'running'; n++) sim.step();
      return { ids: chosen, kills: enemies.length / 2 - 2 };
    }, width);
    await page.getByRole('heading', { name: 'Battle Honors' }).waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-promote]').disabled);
    assert.equal(await page.locator('.campaign-actions button').count(), 1);
    assert.equal(await page.locator('.honor-card button[data-promote]').count(), 0);
    assert.equal(await page.locator('.report-mode').count(), 0);
    assert.ok(await page.locator('.battle-honors').evaluate(el => el.previousElementSibling.matches('.campaign-heading')));
    const fits = () => page.locator('.report-page').evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.scrollHeight <= el.clientHeight + 1 && box.top >= 0 && box.bottom <= innerHeight;
    });
    assert.ok(await fits(), `whole results card fits at ${width}px`);
    const stage = page.locator('.honor-stage'), bounds = await stage.boundingBox();
    const firstWeapon = width === 390 ? 'Sniper rifle' : width === 320 ? 'Laser rifle' : 'Heavy laser';
    const secondWeapon = width === 390 ? 'Shotgun' : width === 320 ? 'Rocket launcher' : 'unarmed';
    assert.ok((await stage.getAttribute('aria-label')).endsWith(firstWeapon));
    const beforeOrbit = await stage.screenshot();
    if (width < 600) {
      const cdp = await ctx.newCDPSession(page);
      const point = { x: bounds.x + bounds.width * .3, y: bounds.y + bounds.height * .5 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: point.x + 70 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(bounds.x + bounds.width * .3, bounds.y + bounds.height * .5);
      await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width * .3 + 70, bounds.y + bounds.height * .5); await page.mouse.up();
    }
    assert.notDeepEqual(await stage.screenshot(), beforeOrbit, 'swiping or dragging rotates the soldier view');
    assert.equal(await page.locator('[data-count]').textContent(), '1 / 2');
    assert.equal(await page.locator('.honor-card [data-mission]').textContent(), String(expected.kills));
    assert.equal(await page.locator('[data-lifetime]').textContent(), String(12 + expected.kills));
    await page.locator('[data-promote]').scrollIntoViewIfNeeded();
    const scrollBefore = await page.locator('.report-page').evaluate(el => el.scrollTop);
    await page.screenshot({ path: `artifacts/promotion-before-${width}.png` });
    const toneStarts = await page.evaluate(() => window.__toneStarts);
    await page.locator('[data-promote]').click();
    await page.locator('.honor-status').filter({ hasText: 'promoted to Rank 2' }).waitFor();
    assert.equal(await page.locator('.campaign-actions button').textContent(), 'Promote');
    if (width === 390) {
      await page.waitForTimeout(380);
      assert.ok(await page.locator('.honor-firework i').evaluateAll(sparks => sparks.some(spark => Number(getComputedStyle(spark).opacity) > 0)), 'fireworks burst during the hop');
      await page.screenshot({ path: 'artifacts/promotion-reveal-390.png' });
    }
    await page.waitForTimeout(1350);
    assert.equal(await page.locator('.honor-card').evaluate(el => el.classList.contains('celebrating')), width !== 1280, 'celebration keeps looping unless reduced motion is enabled');
    if (width !== 1280) {
      await page.waitForFunction(() => [...document.querySelectorAll('.honor-firework i')].some(spark => Number(getComputedStyle(spark).opacity) > 0));
      assert.ok(await page.locator('.honor-firework i').evaluateAll(sparks => sparks.every(spark => getComputedStyle(spark).animationIterationCount === 'infinite')), 'fireworks repeat indefinitely');
      const airborne = await stage.screenshot({ animations: 'allow' });
      await page.waitForTimeout(250);
      assert.notDeepEqual(await stage.screenshot({ animations: 'allow' }), airborne, 'soldier and fireworks keep moving after the first celebration');
    }
    assert.ok(Math.abs(await page.locator('.report-page').evaluate(el => el.scrollTop) - scrollBefore) < 2, 'promotion keeps the report scroll position');
    assert.equal(await page.locator('[data-rank]').textContent(), 'Rank 2');
    assert.ok((await stage.getAttribute('aria-label')).endsWith(firstWeapon), 'promotion retains the equipped weapon');
    assert.ok(await page.evaluate(() => window.__toneStarts) >= toneStarts + 4);
    assert.equal(await page.evaluate(() => window.__fanfareFinishes), 1);
    const stats = await page.locator('[data-bonus]').allTextContents();
    assert.ok(stats.includes('+10%') || stats.includes('+20%'));
    await page.screenshot({ path: `artifacts/promotion-after-${width}.png` });
    await page.locator('[data-next]').click();
    assert.equal(await page.locator('.honor-card').evaluate(el => el.classList.contains('celebrating')), false, 'switching to an unpromoted soldier stops the loop');
    assert.ok((await stage.getAttribute('aria-label')).endsWith(secondWeapon), 'tied soldier uses their own loadout');
    await page.screenshot({ path: `artifacts/promotion-second-${width}.png` });
    await page.locator('[data-prev]').click();
    assert.ok((await stage.getAttribute('aria-label')).endsWith(firstWeapon));
    // Mute applies to the promotion fanfare as it does the rest of the game.
    await page.locator('.game-audio-floating summary').click();
    await page.getByRole('slider', { name: 'Music volume' }).focus(); await page.keyboard.press('Home');
    await page.locator('.game-audio-floating summary').click();
    await page.locator('[data-promote]').click();
    await page.getByRole('button', { name: 'Continue', exact: true }).waitFor();
    assert.equal(await page.locator('[data-count]').textContent(), '2 / 2', 'Promote finds the remaining soldier when viewing an already promoted soldier');
    assert.ok(await fits(), 'card still fits after the final promotion');
    assert.equal(await page.evaluate(() => window.__fanfareFinishes), 1, 'zero music volume silences promotion sound');
    await page.locator('[data-prev]').click();
    assert.equal(await page.locator('[data-rank]').textContent(), 'Rank 2');
    const overflow = await page.locator('.report-page').evaluate(el => el.scrollWidth > el.clientWidth);
    assert.equal(overflow, false);
    await page.getByRole('button', { name: 'Minimize results' }).click();
    await page.getByRole('button', { name: 'Show results', exact: true }).click();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('heading', { name: 'Armory', exact: true }).waitFor();
    assert.deepEqual(errors, []); await ctx.close();
  }
  console.log('Promotions passed: live results, ties/fallen, lifetime kills, rank reveal, fanfare, navigation, minimize/Continue at 320/390/1280px.');
} finally { await browser.close(); }
