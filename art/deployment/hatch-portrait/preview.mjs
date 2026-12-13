import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { NodeIO } from '@gltf-transform/core';

const folder = dirname(fileURLToPath(import.meta.url));
const [viewer] = process.argv.slice(2);
if (!viewer) throw new Error('Usage: node preview.mjs <built viewer.html>');
const chrome = process.env.BATTLE_CHROMIUM ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({
  executablePath: existsSync(chrome) ? chrome : undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 390, height: 960 } });
const url = 'https://hatch-preview.test/';
const screenshot = name => page.locator('canvas').screenshot({ path: resolve(folder, name) });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

async function checkCameraInput(preset) {
  const canvas = page.locator('canvas');
  const { x, y, width, height } = await canvas.boundingBox();
  const startX = x + width / 2;
  const startY = y + height / 2;
  for (const action of ['rotate', 'zoom', 'pan']) {
    await page.getByRole('button', { name: preset, exact: true }).click();
    const before = await canvas.screenshot();
    await page.mouse.move(startX, startY);
    if (action === 'zoom') {
      await page.mouse.wheel(0, -130);
    } else {
      const button = action === 'pan' ? 'right' : 'left';
      await page.mouse.down({ button });
      await page.mouse.move(startX + 18, startY + 12, { steps: 5 });
      await page.mouse.up({ button });
    }
    assert.notDeepEqual(await canvas.screenshot(), before, `${preset} camera should ${action}`);
  }
}

try {
  const file = await new NodeIO().read(resolve(folder, 'cargo-hatch.glb'));
  const nodes = file.getRoot().listScenes()[0].listChildren().map(node => node.getName());
  assert.deepEqual(nodes.sort(), ['deck', 'fittings', 'frame', 'go-cap', 'jump-hold', 'jump-safe', 'laser', 'rocket', 'sniper']);
  await page.route(url, route => route.fulfill({ path: resolve(viewer), contentType: 'text/html' }));
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('#status').textContent === '');
  await page.addStyleTag({ content: '#viewport{width:390px;height:844px}' });
  await screenshot('clear-390x844.png');
  await page.getByRole('button', { name: 'Hold', exact: true }).click();
  assert.equal(await page.locator('#hold').getAttribute('aria-pressed'), 'true');
  await screenshot('hold-390x844.png');
  await checkCameraInput('Cabin');
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  await screenshot('orbit.png');
  await checkCameraInput('Orbit');
  await page.getByRole('button', { name: 'Cabin', exact: true }).click();
  await page.getByRole('button', { name: 'Clear to jump', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 820 });
  await page.addStyleTag({ content: '#viewport{width:320px;height:740px}' });
  await screenshot('clear-320x740.png');
  assert.deepEqual(errors, []);

  const asImage = path => `data:image/png;base64,${readFileSync(path).toString('base64')}`;
  await page.setViewportSize({ width: 810, height: 900 });
  await page.setContent(`<body style="margin:0;background:#18121e;color:white;font:16px system-ui;"><main style="display:flex;gap:10px;padding:10px;">
    <figure style="margin:0"><figcaption>Original cabin view</figcaption><img width="390" height="844" style="object-fit:contain" src="${asImage(resolve(folder, '../hatch/interior.png'))}"></figure>
    <figure style="margin:0"><figcaption>Portrait model</figcaption><img width="390" height="844" src="${asImage(resolve(folder, 'clear-390x844.png'))}"></figure>
    </main></body>`);
  await page.locator('main').screenshot({ path: resolve(folder, 'portrait-comparison.png') });
  console.log('Verified both portrait sizes, rotation, zoom and pan in both camera presets, switchable lamps, and named GLB groups.');
} finally {
  await browser.close();
}
