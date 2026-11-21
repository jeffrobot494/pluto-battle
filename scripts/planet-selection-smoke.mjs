import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import fixture from '../tests/fixtures/campaign-library.json' with { type: 'json' };

const build = resolve('artifacts/planet-selection-build');
await buildVite({
  mode: 'browser-test',
  resolve: { alias: { '../content/library.json': resolve('tests/fixtures/campaign-library.json') } },
  build: { outDir: build },
});
const browser = await launchBattleBrowser();
const origin = 'http://localhost:5181';

try {
  for (const touch of [true, false]) {
    const context = await browser.newContext({
      viewport: { width: 412, height: 915 }, isMobile: touch, hasTouch: touch, reducedMotion: 'reduce',
    });
    context.setDefaultTimeout(15000);
    await context.route(`${origin}/**`, route => {
      const path = new URL(route.request().url()).pathname;
      const file = resolve(build, path.slice(1) || 'index.html');
      return file.startsWith(build + sep) && existsSync(file)
        ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const [index, campaign] of fixture.campaigns.entries()) {
      await page.goto(origin + '/?frontend=3d');
      await page.getByRole('navigation', { name: 'Start screen' }).getByRole('button', { name: 'Campaign', exact: true }).click();
      await page.getByRole('heading', { name: 'Choose a planet', exact: true }).waitFor();
      // Resize after mounting so picking must use the current canvas and camera.
      await page.setViewportSize(index ? { width: 915, height: 412 } : { width: 412, height: 915 });
      const canvas = page.locator('.ship-scene canvas');
      await canvas.click({ position: { x: 5, y: 5 } });
      assert.equal(await page.locator('.planet-target').count(), fixture.campaigns.length, 'Background clicks must not select a planet.');
      const label = page.getByRole('button', { name: `${campaign.name}, Available`, exact: true });
      // The globe is directly above its label. Project its radius into CSS pixels;
      // the tap must land on the canvas, outside the label's native hit area.
      const point = await label.evaluate(button => {
        const scene = button.closest('.ship-scene');
        const label = button.getBoundingClientRect();
        const pixelsPerUnit = scene.clientWidth / (2 * Math.max(4.55, scene.clientWidth / scene.clientHeight * 3.1));
        return { x: label.x + label.width / 2, y: label.y - (.63 + .08) * pixelsPerUnit };
      });
      assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, point), 'CANVAS');
      if (touch) await page.touchscreen.tap(point.x, point.y);
      else {
        await page.mouse.move(point.x, point.y);
        assert.equal(await canvas.evaluate(node => node.style.cursor), 'pointer');
        await page.mouse.move(5, 5);
        assert.equal(await canvas.evaluate(node => node.style.cursor), '');
        await page.mouse.click(point.x, point.y);
      }
      await page.getByRole('heading', { name: campaign.name, exact: true }).waitFor();
      const first = fixture.levels.find(level => level.id === campaign.levels[0]);
      await page.getByRole('button', { name: `${first.name}, Ready`, exact: true }).waitFor();
      assert.equal(await page.locator('.mission-battle').count(), 0, 'A planet tap should stop at level select.');
      assert.equal(await canvas.evaluate(node => node.style.cursor), '', 'Planet hit targets should clear on level select.');
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Planet globe selection passed for both planets with touch, mouse, hover, background clicks and resized layouts.');
} finally { await browser.close(); }
