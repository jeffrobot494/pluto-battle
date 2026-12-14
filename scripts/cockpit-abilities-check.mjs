// Local check for the cockpit's command ability keys (src/cockpit-abilities.ts, src/hatch-scene.ts, src/hatch-deploy.ts)
// on a live campaign mission. Needs the dev server: `npx vite --port 5287 --host 127.0.0.1` (or set HATCH_ORIGIN);
// `--ramp` for builds with LOOP_PRESENTATION.hatchCampaign off. Writes screenshots to artifacts/pluto-loop/cockpit/abilities/.
// Checks: keys not bought in the Armory are hidden with no tap area; bought keys are on screen (portrait and a wide
// desktop window) with tap areas over them; once unlocked and funded a key selects (sinks, purple) without moving the X or launching; a second
// tap deselects; a ground tap casts through the battle's purchase path (credits charged, cooldown started, back to
// soldier targeting) for each of plasma, smoke and beam; a key on cooldown refuses.
import { mkdirSync } from 'node:fs';
import { launchBattleBrowser } from './battle-browser.mjs';
import { groundPoint, openCockpit } from './cockpit-browser.mjs';

const ramp = process.argv.includes('--ramp');
const out = 'artifacts/pluto-loop/cockpit/abilities';
mkdirSync(out, { recursive: true });
const browser = await launchBattleBrowser();
const failures = [];
const check = (ok, message) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`); if (!ok) failures.push(message); };
const shot = async (page, name) => { const path = `${out}/${name}.png`; await page.screenshot({ path }); console.log(`shot ${path}`); };

async function keyBox(page, id) {
  const box = await page.locator(`.hatch-key[data-ability="${id}"]`).boundingBox();
  return box && { x: box.x + box.width / 2, y: box.y + box.height / 2, w: box.width, h: box.height };
}
const state = page => page.evaluate(() => {
  const m = window.__mission;
  return { ability: m.hatch.ability, target: m.hatch.target ? { ...m.hatch.target } : null, available: m.attempt.available, airborne: m.attempt.airborne.length, events: window.__cockpitEvents.splice(0) };
});

try {
  const { context, page } = await openCockpit(browser, { width: 390, height: 844, ramp, failures });
  await page.evaluate(() => {
    document.querySelectorAll('.hint-overlay').forEach(layer => { layer.style.visibility = 'hidden'; });
    window.__cockpitEvents = [];
    document.addEventListener('cockpit', event => window.__cockpitEvents.push(event.detail));
    // Nothing bought in the Armory yet: the keys are not on the console.
    const attempt = window.__mission.attempt;
    for (const id of ['plasma', 'smoke', 'teleport']) attempt.allowed.delete(id);
  });
  await page.waitForTimeout(800);
  for (const id of ['plasma', 'smoke', 'teleport']) check(!(await keyBox(page, id)), `locked ${id} key is hidden, with no tap area`);
  await shot(page, 'locked');
  await page.evaluate(() => { for (const id of ['plasma', 'smoke', 'teleport']) window.__mission.hatch.pressKey(id); });
  let s = await state(page);
  check(s.ability === null && !s.events.some(e => e.ability), 'a locked key ignores its number-key press');

  // Bought: the keys appear, each with a tap area.
  await page.evaluate(() => { const a = window.__mission.attempt; for (const id of ['plasma', 'smoke', 'teleport']) a.allowed.add(id); });
  await page.waitForTimeout(400);
  for (const id of ['plasma', 'smoke', 'teleport']) {
    const box = await keyBox(page, id);
    check(!!box && box.x > 0 && box.x < 390 && box.y > 0 && box.y < 844 && box.w >= 36 && box.h >= 48, `${id} key appears once bought, with an on-screen tap area (${box && `${box.x.toFixed(0)},${box.y.toFixed(0)} ${box.w.toFixed(0)}x${box.h.toFixed(0)}`})`);
  }
  // Only one bought: the other two stay hidden.
  await page.evaluate(() => { const a = window.__mission.attempt; a.allowed.delete('plasma'); a.allowed.delete('teleport'); });
  await page.waitForTimeout(400);
  check(!!(await keyBox(page, 'smoke')) && !(await keyBox(page, 'plasma')) && !(await keyBox(page, 'teleport')), 'only the bought key shows');
  await shot(page, 'smoke-only');
  await state(page);

  // Set the X and send one soldier, so the battle clock runs.
  const ground = await groundPoint(page);
  await page.mouse.click(ground.x, ground.y); await page.waitForTimeout(200);
  const buzzer = await page.locator('[data-hatch-buzzer]').boundingBox();
  await page.mouse.click(buzzer.x + buzzer.width / 2, buzzer.y + buzzer.height / 2); await page.waitForTimeout(1500);

  // Unlock and fund the abilities.
  await page.evaluate(() => { const a = window.__mission.attempt; for (const id of ['plasma', 'smoke', 'teleport']) a.allowed.add(id); a.balance += 5000; });
  await page.waitForTimeout(400);
  await shot(page, 'idle');
  const x = (await state(page)).target;
  for (const id of ['smoke', 'plasma', 'teleport']) {
    const key = await keyBox(page, id);
    await page.mouse.click(key.x, key.y); await page.waitForTimeout(250);
    s = await state(page);
    check(s.ability === id && s.events.some(e => e.type === 'ability' && e.ability === id && e.selected), `${id} selects`);
    check(JSON.stringify(s.target) === JSON.stringify(x) && !s.events.some(e => e.type === 'launch' || e.type === 'target'), `selecting ${id} neither moves the X nor launches`);
    await shot(page, `selected-${id}`);
    if (id === 'smoke') {
      await page.mouse.click(key.x, key.y); await page.waitForTimeout(150);
      s = await state(page);
      check(s.ability === null && s.events.some(e => e.type === 'ability' && !e.selected), 'a second tap deselects');
      await page.mouse.click(key.x, key.y); await page.waitForTimeout(150);
      await state(page);
    }
    const before = (await state(page)).available;
    const at = await groundPoint(page, 300, [200, 160, 240, 120, 280]);
    await page.mouse.click(at.x, at.y); await page.waitForTimeout(150);
    s = await state(page);
    const cast = s.events.find(e => e.type === 'cast');
    check(!!cast && cast.ability === id && s.ability === null && s.available === before - cast.price && cast.price > 0,
      `${id} casts on the ground: ${cast?.price} cr charged, back to soldier targeting`);
    check(JSON.stringify(s.target) === JSON.stringify(x), `casting ${id} leaves the X`);
    await page.waitForTimeout(1200);
    await shot(page, `cast-${id}`);
    // On cooldown now: the key refuses.
    await page.mouse.click(key.x, key.y); await page.waitForTimeout(150);
    s = await state(page);
    check(s.ability === null && s.events.some(e => e.type === 'denied' && /recharging/.test(e.reason)), `${id} refuses while cooling down`);
  }
  await context.close();

  for (const [width, height] of [[1280, 720], [1920, 900]]) {
    const wide = await openCockpit(browser, { width, height, ramp, failures });
    await wide.page.evaluate(() => {
      document.querySelectorAll('.hint-overlay').forEach(layer => { layer.style.visibility = 'hidden'; });
      const a = window.__mission.attempt; for (const id of ['plasma', 'smoke', 'teleport']) a.allowed.add(id); a.balance += 5000;
    });
    await wide.page.waitForTimeout(800);
    for (const id of ['plasma', 'smoke', 'teleport']) {
      const box = await keyBox(wide.page, id);
      check(!!box && box.x - box.w / 2 >= 0 && box.x + box.w / 2 <= width && box.y + box.h / 2 <= height, `${id} key on screen at ${width}x${height}`);
    }
    const key = await keyBox(wide.page, 'teleport');
    await wide.page.mouse.click(key.x, key.y); await wide.page.waitForTimeout(300);
    await shot(wide.page, `wide-${width}x${height}`);
    await wide.context.close();
  }
} catch (error) {
  failures.push(String(error?.stack ?? error));
  console.log(error);
} finally {
  await browser.close();
}
console.log(failures.length ? `${failures.length} failure(s)` : 'all passed');
process.exit(failures.length ? 1 : 0);
