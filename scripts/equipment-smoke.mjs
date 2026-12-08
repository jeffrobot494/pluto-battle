import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

const candidate = `${process.env.USERPROFILE}/AppData/Local/ms-playwright/chromium-1169/chrome-win/chrome.exe`;
const executablePath = process.env.BATTLE_CHROMIUM ?? (existsSync(candidate) ? candidate : undefined);
const browser = await chromium.launch({ executablePath, args: ['--use-angle=d3d11', '--force_high_performance_gpu'] });
const url = process.env.BATTLE_URL ?? 'http://localhost:5181/?sandbox=1';
async function tune(target, key, value) {
  const group = await target.locator(`[data-control="${key}"]`).getAttribute('data-group');
  await target.click(`[data-tab="${group}"]`); await target.locator(`[data-tuning-key="${key}"]`).fill(String(value));
}
// Equipment is a tab of the tuning panel.
async function openEquipment(target, tap = false) {
  if (!(await target.locator('#tuning-panel').isVisible())) await (tap ? target.tap('#tuning-toggle') : target.click('#tuning-toggle'));
  await (tap ? target.tap('[data-page-tab="equipment"]') : target.click('[data-page-tab="equipment"]'));
}
const equipmentOpen = target => target.evaluate(() => !document.querySelector('#tuning-panel').hidden && document.querySelector('[data-page-tab="equipment"]').getAttribute('aria-selected') === 'true');
const errors = [], report = {};
const all = [{ rifle: 100, sniper: 100, shotgun: 100, rocket: 0 }, { rifle: 100, sniper: 100, shotgun: 100, rocket: 0 }];
const countWeapons = () => {
  const sim = window.__battle.sim;
  return [0, 1].map(team => [0, 2, 3].map(w => {
    let count = 0; for (let i = 0; i < sim.used; i++) if (sim.team[i] === team && (sim.inventory[i] & (1 << w))) count++;
    return count;
  }));
};
try {
  await mkdir('artifacts', { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url); await page.waitForFunction(() => window.__battle?.ready);
  await page.evaluate(() => window.__battle.setPaused(true));
  assert.equal(await equipmentOpen(page), false);
  await openEquipment(page);
  assert.equal(await page.locator('[data-equipment-item]').count(), 10);
  await page.locator('#equip-0-sniper').fill('10');
  await page.locator('#equip-0-shotgun').fill('25');
  await page.locator('#equip-1-sniper').fill('100');
  assert.equal(await page.locator('#equip-count-0-sniper').textContent(), '10 / 100 soldiers');
  assert.equal(await page.evaluate(() => window.__battle.sim.equipment[0].sniper), 0);
  assert.match(await page.locator('#tuning-status').textContent(), /changes ready/i);
  await page.locator('#tuning-scroll').evaluate(e => { e.scrollTop = 0; });
  await page.screenshot({ path: 'artifacts/equipment-desktop.png' });
  // Two invalid fields stay invalid independently; a deployment cannot silently use older valid values.
  await page.locator('#equip-0-rifle').fill('101'); await page.locator('#equip-1-shotgun').fill('0.5');
  assert.equal(await page.locator('#deploy-tuning').isDisabled(), true);
  await page.locator('#equip-0-rifle').fill('100');
  assert.equal(await page.locator('#deploy-tuning').isDisabled(), true);
  assert.equal(await page.evaluate(() => window.__battle.restart()), false);
  await page.locator('#equip-1-shotgun').fill('');
  assert.equal(await page.locator('#deploy-tuning').isDisabled(), true);
  await page.locator('#equip-1-shotgun').fill('0');
  assert.equal(await page.locator('#deploy-tuning').isDisabled(), false);
  await page.click('#deploy-tuning'); await page.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await page.evaluate(countWeapons), [[100, 10, 25], [100, 100, 0]]);
  const recipients = await page.evaluate(() => Array.from(window.__battle.sim.inventory));
  await page.click('#restart'); await page.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await page.evaluate(() => Array.from(window.__battle.sim.inventory)), recipients);
  await page.reload(); await page.waitForFunction(() => window.__battle?.ready);
  await page.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await page.evaluate(countWeapons), [[100, 10, 25], [100, 100, 0]]);
  assert.deepEqual(await page.evaluate(() => Array.from(window.__battle.sim.inventory)), recipients);
  await openEquipment(page);
  await page.locator('[data-equipment-range="sniper"][data-team="0"]').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#equip-0-sniper').inputValue(), '11');
  assert.equal(await page.evaluate(() => window.__battle.paused), true);
  await tune(page, 'count', '7');
  assert.equal(await equipmentOpen(page), false);
  await tune(page, 'damage', '12');
  await openEquipment(page);
  assert.equal(await page.locator('#equip-count-0-sniper').textContent(), '1 / 7 soldiers');
  assert.match(await page.locator('#equipment-stats-rifle').textContent(), /12 DMG/);
  await tune(page, 'halfDepth', '8');
  // A tuning deployment error blocks the shared New battle button, even from the Equipment tab.
  await openEquipment(page); assert.equal(await page.locator('#deploy-tuning').isDisabled(), true);
  assert.match(await page.locator('#tuning-status').textContent(), /deeper/i);
  await page.click('#reset-tuning'); await page.click('#deploy-tuning');
  await page.evaluate(() => window.__battle.setPaused(true));
  await openEquipment(page);
  assert.equal(await page.evaluate(values => window.__battle.setEquipment(values), all), true);
  await page.click('#deploy-tuning'); await page.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await page.evaluate(countWeapons), [[100, 100, 100], [100, 100, 100]]);
  assert.equal(await page.evaluate(() => Array.from(window.__battle.sim.inventory.slice(0, 200)).every(v => v === 13)), true);
  assert.equal(await page.evaluate(() => Array.from(window.__battle.sim.weapon.slice(0, 200)).every(v => v === 2)), true);
  await page.screenshot({ path: 'artifacts/equipment-all-weapons.png' });
  await page.fill('#tuning-filter', 'shotgun');
  assert.deepEqual(await page.locator('.equipment-item:visible').evaluateAll(e => e.map(x => x.dataset.item)), ['shotgun']);
  await page.fill('#tuning-filter', '');
  await page.click('#close-tuning');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('e'); assert.equal(await equipmentOpen(page), true);
  await page.keyboard.press('Escape'); assert.equal(await page.locator('#tuning-panel').isVisible(), false);
  const resources = await page.evaluate(() => ({ ...window.__battle.renderer.webgl.info.memory }));
  // Sustain mixed combat for a real frame sample; stress deployment is checked separately.
  report.performance = await page.evaluate(async () => {
    const g = window.__battle;
    g.sim.hp.fill(100000, 0, g.sim.used); g.step(180); g.setPaused(false);
    const frames = []; let previous = 0; const before = g.sim.totalShots;
    await new Promise(resolve => { function sample(now) { if (previous) frames.push(now - previous); previous = now; if (frames.length < 120) requestAnimationFrame(sample); else resolve(); } requestAnimationFrame(sample); });
    g.setPaused(true); frames.sort((a, b) => a - b);
    return { ...g.performance(), sampledP95: frames[114], sampledP99: frames[118], shots: g.sim.totalShots - before };
  });
  assert.ok(report.performance.shots > 0);
  // Scenery geometry differs between maps, so the stress and leak checks keep this map's terrain seed.
  await page.evaluate(() => { const g = window.__battle; g.restart(500, undefined, g.terrainSeed); g.setPaused(true); g.sim.hp.fill(100000, 0, g.sim.used); g.step(180); });
  assert.deepEqual(await page.evaluate(countWeapons), [[500, 500, 500], [500, 500, 500]]);
  report.stress1000 = await page.evaluate(() => window.__battle.performance());
  assert.equal(report.stress1000.live, 1000);
  await page.screenshot({ path: 'artifacts/equipment-stress.png' });
  for (let n = 0; n < 4; n++) await page.evaluate(() => { const g = window.__battle; g.restart(100, undefined, g.terrainSeed); g.setPaused(true); });
  assert.deepEqual(await page.evaluate(() => ({ ...window.__battle.renderer.webgl.info.memory })), resources);
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const phone = await mobile.newPage(); phone.on('pageerror', e => errors.push(e.message));
  await phone.goto(url); await phone.waitForFunction(() => window.__battle?.ready);
  await phone.evaluate(() => window.__battle.setPaused(true)); await openEquipment(phone, true);
  await phone.locator('#equip-0-sniper').fill('10'); await phone.locator('#equip-1-shotgun').fill('30');
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await phone.locator('#tuning-scroll').evaluate(e => { e.scrollTop = 0; });
  await phone.screenshot({ path: 'artifacts/equipment-mobile.png' });
  await phone.locator('#deploy-tuning').tap(); await phone.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await phone.evaluate(countWeapons), [[100, 10, 0], [100, 0, 30]]);
  await phone.setViewportSize({ width: 844, height: 390 });
  assert.ok(await phone.locator('#tuning-scroll').evaluate(e => e.clientHeight) > 50);
  await phone.locator('#equip-1-shotgun').fill('100');
  await phone.screenshot({ path: 'artifacts/equipment-landscape.png' });
  await phone.locator('#deploy-tuning').tap(); await phone.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await phone.evaluate(countWeapons), [[100, 10, 0], [100, 0, 100]]);
  await phone.locator('#reset-equipment').tap(); await phone.locator('#deploy-tuning').tap();
  await phone.evaluate(() => window.__battle.setPaused(true));
  assert.deepEqual(await phone.evaluate(countWeapons), [[100, 0, 0], [100, 0, 0]]);
  assert.deepEqual(errors, []);
  Object.assign(report, { passed: true, exactCounts: true, persistence: true, pendingDeployment: true, validation: true, desktopAndTouch: true, resourcesStable: true, errors });
  await writeFile('artifacts/equipment-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
