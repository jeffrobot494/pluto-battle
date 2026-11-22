import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const candidate = process.env.USERPROFILE + '/AppData/Local/ms-playwright/chromium-1169/chrome-win/chrome.exe';
const browser = await chromium.launch({ executablePath: process.env.BATTLE_CHROMIUM ?? (existsSync(candidate) ? candidate : undefined), args: ['--use-angle=d3d11', '--force_high_performance_gpu'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.BATTLE_URL ?? 'http://127.0.0.1:5193/?sandbox=1&terrain=189423');
  await page.waitForFunction(() => window.__battle?.ready);
  const initial = await page.evaluate(() => {
    const g = window.__battle; g.restart(8, 74319, 189423); g.setPaused(true); g.step(240);
    const s = g.sim;
    return { seed: s.tuning.seed, terrain: g.terrainSeed, archetype: s.terrain.archetype,
      state: JSON.stringify([s.tick, Array.from(s.x), Array.from(s.z), Array.from(s.hp), s.totalShots]) };
  });
  const restart = await page.evaluate(() => {
    document.querySelector('#restart').click();
    const g = window.__battle; g.setPaused(true); g.step(240); const s = g.sim;
    return { seed: s.tuning.seed, terrain: g.terrainSeed, archetype: s.terrain.archetype,
      state: JSON.stringify([s.tick, Array.from(s.x), Array.from(s.z), Array.from(s.hp), s.totalShots]) };
  });
  assert.deepEqual(restart, initial, 'Restart reproduces the same battle and terrain');
  const next = await page.evaluate(() => {
    document.querySelector('#new-map').click();
    const g = window.__battle; g.setPaused(true);
    return { seed: g.sim.tuning.seed, terrain: g.terrainSeed, archetype: g.sim.terrain.archetype,
      displayedSeed: Number(document.querySelector('#tune-seed').value) };
  });
  assert.notEqual(next.seed, initial.seed); assert.notEqual(next.terrain, initial.terrain);
  assert.notEqual(next.archetype, initial.archetype); assert.equal(next.displayedSeed, next.seed);
  const playAgain = await page.evaluate(() => {
    const g = window.__battle, s = g.sim;
    for (let i = 0; i < s.used; i++) if (s.team[i] === 1 && s.hp[i] > 0) s.damage(s.id[i], 100000);
    g.step(1);
    if (document.querySelector('#outcome').hidden) throw new Error('Expected a visible battle result');
    document.querySelector('#play-again').click(); g.setPaused(true);
    return { seed: g.sim.tuning.seed, terrain: g.terrainSeed };
  });
  assert.notEqual(playAgain.seed, next.seed); assert.notEqual(playAgain.terrain, next.terrain);
  assert.deepEqual(errors, []);
  const report = { restartPreservesBattle: true, initial: { seed: initial.seed, terrain: initial.terrain, archetype: initial.archetype }, next, playAgain, errors };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/battle-seeds-browser.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
