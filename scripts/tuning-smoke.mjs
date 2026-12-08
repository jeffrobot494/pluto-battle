import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

const candidate = `${process.env.USERPROFILE}/AppData/Local/ms-playwright/chromium-1169/chrome-win/chrome.exe`;
const executablePath = process.env.BATTLE_CHROMIUM ?? (existsSync(candidate) ? candidate : undefined);
const browser = await chromium.launch({ executablePath, args: ['--use-angle=d3d11', '--force_high_performance_gpu'] });
const errors = [];
async function tune(target, key, value) {
  const group = await target.locator(`[data-control="${key}"]`).getAttribute('data-group');
  await target.click(`[data-tab="${group}"]`);
  const input = target.locator(`[data-tuning-key="${key}"]`);
  if (await input.getAttribute('type') === 'checkbox') await input.setChecked(Boolean(value));
  else await input.fill(String(value));
}
const changed = {
  keepCorpses: 1,
  gravity: 12, explosionRadius: 5, explosionDamage: 40, explosionImpulse: 15, count: 64, health: 150, damage: 12, range: 12, fireInterval: 0.35, speed: 4, radius: 0.35,
  halfWidth: 20, halfDepth: 30, frontline: 9, columns: 8, columnSpacing: 1.2, rowSpacing: 1.1,
  jitterX: 0.1, jitterZ: 0.1, seed: 1234, searchPadding: 6, searchInterval: 0.2, initialSearchDelay: 0.25, reactionDelay: 0.8,
  avoidanceDistance: 1.4, avoidanceStrength: 1.2, shallowAngle: 0.8, wideAngle: 1.4,
  moveRetryDelay: 0.5, flankStuckTime: 0.8, flankTimeout: 5, flankSpacing: 1.2, congestionCost: 3, flashDuration: 0.2, flashIntensity: 1.4,
  twistThreshold: 20, twistCoast: 0.8,
  rocketRange: 16, rocketSpeed: 18, rocketRadius: 4, rocketDamage: 35, rocketImpulse: 10,
};
try {
  await mkdir('artifacts', { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(process.env.BATTLE_URL ?? 'http://localhost:5181/?sandbox=1');
  await page.waitForFunction(() => window.__battle?.ready); await page.evaluate(() => window.__battle.setPaused(true));
  assert.equal(await page.locator('#tuning-panel').isVisible(), false);
  await page.click('#tuning-toggle'); assert.equal(await page.locator('#tuning-panel').isVisible(), true);
  // Every tuning value has a control; `changed` exercises a representative subset of them.
  const initial = await page.evaluate(() => ({ ...window.__battle.tuning }));
  const controls = Object.keys(initial).length;
  assert.equal(await page.locator('[data-tuning-key]').count(), controls);
  for (const key of Object.keys(changed)) assert.ok(key in initial, key);
  for (const [key, value] of Object.entries(changed)) {
    await tune(page, key, value);
    assert.equal(await page.evaluate(key => window.__battle.tuning[key], key), value, key);
  }
  assert.equal(await page.evaluate(() => window.__battle.sim.tuning.radius), 0.29);
  assert.equal(await page.evaluate(() => window.__battle.sim.grid.halfWidth), 28);
  // Rank and specialty scale each soldier's health, so check the full-health soldier against his own maximum.
  const hp = await page.evaluate(() => { const s = window.__battle.sim; return { health: s.tuning.health, hp: s.hp[0], max: s.maxHealth(0) }; });
  assert.ok(hp.health === 150 && hp.hp === hp.max, JSON.stringify(hp));
  assert.equal(await page.evaluate(() => window.__battle.sim.rifle.damage), 12);
  await page.waitForFunction(() => window.__battle.renderer.uniforms.duration.value === 0.2 && window.__battle.renderer.uniforms.intensity.value === 1.4);
  assert.match(await page.locator('#tuning-status').innerText(), /new battle/i);
  await page.locator('.tuning-scroll').evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: 'artifacts/tuning-desktop.png' });
  await page.click('#deploy-tuning'); await page.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await page.evaluate(() => Array.from(window.__battle.sim.alive)), [64, 64]);
  assert.equal(await page.evaluate(() => window.__battle.sim.grid.halfWidth), 20);
  assert.equal(await page.evaluate(() => window.__battle.sim.tuning.radius), 0.35);
  await page.waitForFunction(() => window.__battle.renderer.bodyRadius === 0.35);
  // The new battlefield's size and scenery set its geometry count, so the leak check replays this map.
  const resources = await page.evaluate(() => ({ ...window.__battle.renderer.webgl.info.memory }));
  for (let n = 0; n < 3; n++) await page.evaluate(() => { window.__battle.restartMap(); window.__battle.setPaused(true); });
  assert.deepEqual(await page.evaluate(() => ({ ...window.__battle.renderer.webgl.info.memory })), resources);
  await page.reload(); await page.waitForFunction(() => window.__battle?.ready); await page.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await page.evaluate(() => window.__battle.tuning), { ...initial, ...changed });
  await page.keyboard.press('t'); assert.equal(await page.locator('#tuning-panel').isVisible(), true);
  await tune(page, 'rowSpacing', '0.25');
  assert.equal(await page.locator('#deploy-tuning').isDisabled(), true);
  assert.match(await page.locator('#tuning-status').innerText(), /overlapping/i);
  assert.equal(await page.evaluate(() => window.__battle.sim.tuning.rowSpacing), 1.1);
  await page.click('#reset-tuning'); assert.equal(await page.locator('#deploy-tuning').isDisabled(), false);
  await page.click('#deploy-tuning'); await page.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await page.evaluate(() => Array.from(window.__battle.sim.alive)), [100, 100]);
  await page.click('[data-tab="2"]'); const speed = page.locator('[data-tuning-range="speed"]'); await speed.focus(); await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => window.__battle.sim.tuning.speed), 3.1);
  await tune(page, 'health', '0');
  assert.equal(await page.locator('#deploy-tuning').isDisabled(), true);
  assert.equal(await page.evaluate(() => window.__battle.sim.tuning.health), 100);
  await page.click('#reset-tuning'); await page.click('#deploy-tuning');
  await page.locator('.tuning-tab', { hasText: 'Crowd' }).click();
  assert.equal(await page.locator('[data-tuning-key="avoidanceDistance"]').isVisible(), true);
  assert.equal(await page.locator('[data-tuning-key="damage"]').isVisible(), false);
  await page.fill('#tuning-filter', 'flash');
  assert.equal(await page.locator('.tuning-control:visible').count(), 2);
  await page.fill('#tuning-filter', '');
  await tune(page, 'speed', 5); await page.click('[data-reset="speed"]');
  assert.equal(await page.evaluate(() => window.__battle.sim.tuning.speed), 3);
  await page.click('#close-tuning'); assert.equal(await page.locator('#tuning-panel').isVisible(), false);
  await page.click('#tuning-toggle'); await page.click('#close-tuning');
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const phone = await mobile.newPage(); phone.on('pageerror', error => errors.push(error.message));
  await phone.goto(process.env.BATTLE_URL ?? 'http://localhost:5181/?sandbox=1'); await phone.waitForFunction(() => window.__battle?.ready);
  await phone.evaluate(() => window.__battle.setPaused(true)); await phone.tap('#tuning-toggle');
  assert.equal(await phone.locator('[data-tuning-key]').count(), controls);
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await tune(phone, 'damage', 20); assert.equal(await phone.evaluate(() => window.__battle.sim.rifle.damage), 20);
  await phone.locator('.tuning-scroll').evaluate(element => { element.scrollTop = 0; });
  await phone.screenshot({ path: 'artifacts/tuning-mobile.png' });
  await phone.setViewportSize({ width: 844, height: 390 });
  assert.ok(await phone.locator('.tuning-scroll').evaluate(element => element.clientHeight) > 50);
  await tune(phone, 'flashIntensity', 2);
  await phone.waitForFunction(() => window.__battle.renderer.uniforms.intensity.value === 2);
  await phone.screenshot({ path: 'artifacts/tuning-landscape.png' });
  await phone.tap('#close-tuning'); assert.equal(await phone.locator('#tuning-panel').isVisible(), false);
  assert.deepEqual(errors, []);
  const report = { passed: true, controls, changedControls: Object.keys(changed).length, persistence: true, liveTuning: true, deploymentValidation: true, desktopAndTouch: true, errors };
  await writeFile('artifacts/tuning-report.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
