import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import library from '../tests/fixtures/campaign-library.json' with { type: 'json' };

// Navigation checks only: no screenshots or changes to the game's visual presentation.
const fixture = structuredClone(library);
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/navigation-library.json', JSON.stringify(fixture));
const build = resolve('artifacts/navigation-browser-build');
process.env.VITE_PLAN_DEPLOYMENT = '1';
await buildVite({ mode: 'browser-test',
  resolve: { alias: { '../content/library.json': resolve('artifacts/navigation-library.json') } },
  build: { outDir: build },
});
const browser = await launchBattleBrowser();
const origin = 'http://localhost:5181';
const campaign = fixture.campaigns[0], level = fixture.levels.find(item => item.id === campaign.levels[0]);
try {
  for (const viewport of [{ width: 320, height: 568 }, { width: 1280, height: 800 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    context.setDefaultTimeout(15000);
    await context.route(`${origin}/**`, route => {
      const path = new URL(route.request().url()).pathname;
      const file = resolve(build, path.slice(1) || 'index.html');
      return file.startsWith(build + sep) && existsSync(file)
        ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button', { name, exact: true });
    const heading = name => page.getByRole('heading', { name, exact: true });
    await page.goto(origin + '/?frontend=buttons');
    await button('Campaign').click();
    await button(`${campaign.name}, Available`).click();
    await button(`${level.name}, Ready`).waitFor();
    // There is no campaign run to abandon: Back from a planet's missions returns to the planet list.
    await page.keyboard.press('Escape');
    await button(`${campaign.name}, Available`).click();
    await button(`${level.name}, Ready`).waitFor();
    const position = await page.locator('.placeholder-app').evaluate(element => {
      element.scrollTop = 100; element.dispatchEvent(new Event('scroll')); return element.scrollTop;
    });
    await button('Armory').click();
    await heading('Armory').waitFor();
    await page.keyboard.press('Escape');
    await button(`${level.name}, Ready`).waitFor();
    assert.equal(await page.locator('.placeholder-app').evaluate(element => element.scrollTop), position);
    assert.equal(await page.locator('[data-mode="simulate"]').count(), 0);
    await button(`${level.name}, Ready`).click();
    await page.waitForFunction(() => window.__mission?.deploying);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    for (const dz of [0, -4, 4]) for (const dx of [0, -4, 4]) {
      if (await page.evaluate(() => window.__mission.sim.alive[0]) >= 40) break;
      const point = await page.evaluate(({ level, dx, dz }) => {
        const { renderer, sim } = window.__mission, spawn = level.zones[0] ?? level.spawn;
        const x = ((spawn.x + dx) / 50 - 1) * level.width / 2, z = ((spawn.z + dz) / 50 - 1) * level.length / 2;
        const screen = renderer.worldScreen(x, sim.terrain.heightAt(x, z), z);
        const bounds = renderer.webgl.domElement.getBoundingClientRect();
        return { x: bounds.left + screen.x, y: bounds.top + screen.y };
      }, { level, dx, dz });
      for (let i = 0; i < 3; i++) await page.mouse.click(point.x, point.y);
    }
    await page.locator('[data-deploy]:enabled').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'Battle menu' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(await page.evaluate(() => window.__mission.deploying), true);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').getByRole('button', { name: 'Return to menu', exact: true }).click();
    await button(`${level.name}, Ready`).click();
    await page.locator('[data-deploy]:enabled').click();
    await page.waitForFunction(() => window.__mission && !window.__mission.deploying);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor();
    assert.equal(await page.evaluate(() => window.__mission.sim.result), 'running');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('dialog[open]').count(), 0);
    // Deterministic completion uses the same existing browser-test hook as the campaign suite.
    assert.equal(await page.evaluate(() => {
      const { sim } = window.__mission;
      for (let i = 0; i < 2400 && sim.result === 'running'; i++) sim.step();
      return sim.result;
    }), 'plutonians');
    const compact = page.locator('[data-expand]').filter({ hasText: 'Victory' });
    await compact.waitFor();
    await page.locator('[data-results-promote]:enabled, [data-result-action="next"]:enabled').first().waitFor();
    await page.keyboard.press('Escape');
    await heading('Victory').waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0, 'Results cannot be bypassed with Back.');
    await page.keyboard.press('Escape');
    await compact.waitFor();
    const awards = page.locator('[data-results-promote]');
    if (await awards.count()) { await awards.click(); await awards.waitFor({ state: 'detached' }); }
    await page.locator('[data-result-action="next"]').click();
    // Next Mission goes straight into the next deployment; leaving it lands on that mission's preview.
    await page.waitForFunction(() => window.__mission?.deploying);
    assert.equal(await page.locator('.mission-result[data-results]').count(), 0, 'The results are gone after Next Mission');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').getByRole('button', { name: 'Return to menu', exact: true }).click();
    await page.locator(`[data-mission="${campaign.levels[1]}"]:enabled`).waitFor();
    assert.ok(await button(`${level.name}, Completed`).isDisabled());
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Navigation browser checks passed: modal-first Back, caller/scroll restoration, deployment exit, battle menu delegation, protected results and Next Mission straight to deployment at 320x568 and 1280x800.');
} catch (error) {
  for (const context of browser.contexts()) for (const page of context.pages()) {
    console.log('Navigation failure:', await page.locator('h1, [role="alert"], .deploy-error').allTextContents());
    console.log('Mission state:', await page.evaluate(() => ({ mission: !!window.__mission,
      text: document.querySelector('.mission-battle')?.textContent?.slice(-800) })));
  }
  throw error;
} finally { await browser.close(); }
