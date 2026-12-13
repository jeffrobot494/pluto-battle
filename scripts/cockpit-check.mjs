// Cockpit (hatch deployment) acceptance check on live campaign missions, plan §5 C1, C3, C4 and the parity paths.
// Needs the dev server (HATCH_ORIGIN, default http://127.0.0.1:5287). `--ramp` adds the dev ?ramp override for builds with
// LOOP_PRESENTATION.hatchCampaign off. Screenshots go to artifacts/pluto-loop/cockpit/.
// Checks: black curtain until the first whole frame, then ready; one/two/three arms by unlock (keyed by type); choosing an
// arm only selects; launches leave from the chosen arm and charge only bought weapons; a held stream stops at a price
// change; empty and unaffordable arms explain themselves; first-launch hints; Supplies and Plan deployment instead;
// missing or malformed models and a failed import show Retry and Back to map; Back during load leaves; Retry recovers.
import { mkdirSync } from 'node:fs';
import { launchBattleBrowser } from './battle-browser.mjs';
import { groundPoint, openCockpit, origin } from './cockpit-browser.mjs';

const ramp = process.argv.includes('--ramp');
const out = 'artifacts/pluto-loop/cockpit';
mkdirSync(out, { recursive: true });
const failures = [];
const check = (ok, message) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`); if (!ok) failures.push(message); };
const browser = await launchBattleBrowser();
const UNLOCK_SNIPER = ['complete epsilon', 'reopen epsilon'], UNLOCK_BOTH = ['complete epsilon', 'complete zenovia', 'reopen epsilon'];
const hideHints = page => page.evaluate(() => document.querySelectorAll('.hint-overlay').forEach(layer => { layer.style.visibility = 'hidden'; }));
const showHints = page => page.evaluate(() => document.querySelectorAll('.hint-overlay').forEach(layer => { layer.style.visibility = ''; }));
const state = page => page.evaluate(() => {
  const m = window.__mission, a = m.attempt, h = m.hatch;
  return { jumps: m.sim.jumps.nextId - 1, credits: a.available, aboard: a.reserve.length, committed: h.committed, category: h.category, tick: m.sim.tick,
    target: h.target && [h.target.x, h.target.z], arms: [...document.querySelectorAll('.hatch-arm')].map(b => b.dataset.category), selected: document.querySelector('.hatch-arm.selected')?.dataset.category };
});
const hint = page => page.evaluate(() => { const layer = document.querySelector('.hint-overlay'); return layer && !layer.hidden ? layer.textContent.trim() : ''; });
const buzzerCentre = async page => { const box = await page.locator('[data-hatch-buzzer]').boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
async function press(page, ms = 60) { const b = await buzzerCentre(page); await page.mouse.move(b.x, b.y); await page.mouse.down(); await page.waitForTimeout(ms); await page.mouse.up(); await page.waitForTimeout(80); }

// ---- C1: the curtain and the first frame, one arm, first-launch guidance ----
{
  const { context, page } = await openCockpit(browser, { ramp, failures, ready: false });
  const early = await page.evaluate(() => ({ curtain: !!document.querySelector('.hatch-curtain:not(.lifted)'), ready: !!window.__mission.hatch?.ready }));
  check(early.curtain && !early.ready, 'the cockpit opens behind an opaque curtain, not ready');
  await page.waitForFunction(() => window.__mission.hatch?.ready, null, { timeout: 60000 });
  const first = await page.evaluate(() => ({ curtain: !!document.querySelector('.hatch-curtain:not(.lifted)'), arms: window.__mission.hatch.scene.arms.ready, buzzer: getComputedStyle(document.querySelector('[data-hatch-buzzer]')).width }));
  check(!first.curtain && first.arms, `ready: curtain gone with the arms in (${JSON.stringify(first)})`);
  await page.screenshot({ path: `${out}/first-frame-390x844.png` });
  let s = await state(page);
  check(s.arms.join() === 'rifle' && s.selected === 'rifle', `a new player has one arm, the rifle arm, selected (${s.arms})`);
  check(s.tick === 0 && !s.committed, 'the clock is stopped before the first launch');
  await page.waitForTimeout(600);
  check(/Tap the ground to mark a landing spot/.test(await hint(page)), `first hint asks for the X ("${await hint(page)}")`);
  check(await page.locator('[data-hatch-buzzer]').getAttribute('aria-disabled') === 'true', 'LAUNCH is unavailable before an X');
  await press(page);
  check((await state(page)).jumps === 0, 'pressing LAUNCH with no X sends nobody');
  await page.waitForTimeout(400);
  const ticks = (await state(page)).tick;
  check(ticks === 0, `the clock stays stopped while waiting (${ticks})`);
  const spot = await groundPoint(page);
  await page.mouse.click(spot.x, spot.y); await page.waitForTimeout(500);
  s = await state(page);
  check(!!s.target && !(await page.locator('[data-hatch-target]').isHidden()), 'a ground tap sets the X');
  check(/Tap Launch to send one/.test(await hint(page)), `second hint points at LAUNCH ("${await hint(page)}")`);
  await hideHints(page);
  await page.screenshot({ path: `${out}/arms-1-target-390x844.png` });
  await showHints(page);
  await press(page);
  s = await state(page);
  check(s.jumps === 1 && s.committed, `a quick press sent one soldier (${s.jumps})`);
  await page.waitForTimeout(500);
  check(!(await hint(page)), 'the launch hint is dismissed by the first launch');
  check((await state(page)).tick > 0, 'the first launch started the clock');
  check(!(await page.locator('[data-hatch-supplies]').isVisible()), 'with nothing unlocked to buy, there is no Supplies button');
  const before = (await state(page)).jumps;
  await press(page, 1050);
  const held = (await state(page)).jumps - before;
  check(held >= 4 && held <= 7, `a one-second hold streamed ${held} (about five)`);
  await page.waitForTimeout(400);
  const after = (await state(page)).jumps; await page.waitForTimeout(400);
  check((await state(page)).jumps === after, 'release stops the stream');
  await context.close();
}

// ---- C4: two and three arms, selection, launches from the chosen arm, prices, streams ----
for (const [count, commands] of [[2, UNLOCK_SNIPER], [3, UNLOCK_BOTH]]) {
  for (const [width, height] of [[390, 844], [320, 568]]) {
    const { context, page } = await openCockpit(browser, { width, height, ramp, failures, commands });
    await page.waitForTimeout(1500); await hideHints(page);
    const s = await state(page);
    check(s.arms.length === count, `${width}x${height}: ${count} arms (${s.arms})`);
    await page.screenshot({ path: `${out}/arms-${count}-${width}x${height}.png` });
    // Every arm's hit region is on screen, separate from LAUNCH and from each other.
    const boxes = await page.evaluate(() => [...document.querySelectorAll('.hatch-arm, [data-hatch-buzzer], [data-pause], [data-hatch-supplies]:not([hidden]), .mission-hud .mission-counts')].map(e => { const r = e.getBoundingClientRect(); return [e.dataset.category ?? (e.matches('[data-hatch-buzzer]') ? 'launch' : e.className), r.left, r.top, r.right, r.bottom]; }));
    const overlap = (a, b) => a[1] < b[3] && b[1] < a[3] && a[2] < b[4] && b[2] < a[4];
    const inside = boxes.every(b => b[1] >= -1 && b[2] >= -1 && b[3] <= width + 1 && b[4] <= height + 1);
    const clashes = boxes.flatMap((a, i) => boxes.slice(i + 1).filter(b => overlap(a, b)).map(b => `${a[0]}/${b[0]}`));
    check(inside && !clashes.length, `${width}x${height}: hit regions on screen and apart (${clashes.join(", ") || "no overlaps"}${inside ? "" : "; off screen: " + JSON.stringify(boxes.map(b => [b[0], ...b.slice(1).map(Math.round)]))})`);
    await context.close();
  }
}
{
  const { context, page } = await openCockpit(browser, { ramp, failures, commands: UNLOCK_BOTH });
  await page.waitForTimeout(1200);
  check(/Tap the ground/.test(await hint(page)), 'the X hint comes first, before the new-arm hints');
  const spot = await groundPoint(page);
  await page.mouse.click(spot.x, spot.y); await page.waitForTimeout(200);
  await press(page); await page.waitForTimeout(400);
  check(/Tap the new arm to switch troops/.test(await hint(page)), `after the first launch, the new-arm hint ("${await hint(page)}")`);
  let s = await state(page);
  const { jumps, credits, target } = s;
  await page.locator('.hatch-arm[data-category="sniper"]').click({ force: true }); await page.waitForTimeout(300);
  s = await state(page);
  check(s.category === 'sniper' && s.selected === 'sniper', 'tapping the sniper arm selects it');
  check(s.jumps === jumps && s.credits === credits && JSON.stringify(s.target) === JSON.stringify(target), 'selecting an arm never launches, charges or moves the X');
  check(!/sniper/i.test(await hint(page)) && !(/Tap the new arm/.test(await hint(page)) && (await page.evaluate(() => document.querySelector('.hint-overlay')?.textContent)).includes('sniper')), 'the sniper hint is dismissed by selecting it');
  await hideHints(page);
  await page.screenshot({ path: `${out}/arms-3-sniper-active-390x844.png` });
  const label = await page.locator('.hatch-arm[data-category="sniper"] small').textContent();
  check(/30 cr/.test(label), `the sniper arm shows the next price (${label})`);
  check((await page.locator('[data-hatch-price]').textContent()).includes('30 cr'), 'the price shows above LAUNCH before a paid launch');
  const shot = await page.evaluate(() => {
    const h = window.__mission.hatch, arms = h.scene.arms, i = arms.index('sniper'), V = h.scene.camera.position.constructor;
    const p = new V(), d = new V(); arms.muzzle(i, p, d); p.applyMatrix4(h.scene.ship); return p.toArray();
  });
  await press(page);
  s = await state(page);
  const flight = await page.evaluate(() => { const f = [...window.__mission.hatch.flights.values()].at(-1); return { from: f.from.toArray(), weapon: f.weapon }; });
  const jumped = await page.evaluate(() => { const a = window.__mission.attempt.airborne.at(-1); return a && a.inventory; });
  const sniperSlot = await page.evaluate(() => window.__mission.hatch.categories.find(c => c.id === 'sniper').weapon);
  check(s.jumps === jumps + 1 && credits - s.credits === 30, `a sniper launch charged 30 cr (${credits - s.credits})`);
  check(!!(jumped & (1 << sniperSlot)) && flight.weapon === sniperSlot, `the jumper carries a sniper rifle (inventory ${jumped})`);
  const gap = Math.hypot(...flight.from.map((v, k) => v - shot[k]));
  check(gap < 1.5, `the jump left from the sniper arm's muzzle (${gap.toFixed(2)} m from it)`);
  // A stream never runs on into a new price: two free sniper carriers aboard, then a paid one needs a fresh press.
  await page.evaluate(slot => { const r = window.__mission.attempt.reserve; let n = 0; for (const s of r) if (!(s.inventory & (1 << slot)) && n < 2) { s.inventory |= 1 << slot; n++; } }, sniperSlot);
  const c0 = (await state(page)).credits, j0 = (await state(page)).jumps;
  await press(page, 1500);
  s = await state(page);
  check(s.jumps - j0 === 2 && s.credits === c0, `a held stream sent the two free carriers and stopped at the price change (${s.jumps - j0} sent, ${c0 - s.credits} cr)`);
  check(/costs 30 cr/.test(await page.locator('[data-hatch-message]').textContent()), 'it says why it stopped');
  // Supplies opens the battle's purchase rail (the unlocked weapons here) and hides the cockpit controls under it.
  check(await page.locator('[data-hatch-supplies]').isVisible(), 'Supplies appears once the battle runs');
  await page.locator('[data-hatch-supplies]').click(); await page.waitForTimeout(200);
  check(await page.locator('.mission-equipment').isVisible() && !(await page.locator('[data-hatch-buzzer]').isVisible()), 'Supplies shows the purchase rail in place of the cockpit controls');
  await page.screenshot({ path: `${out}/supplies-open-390x844.png` });
  await page.locator('[data-hatch-supplies]').click(); await page.waitForTimeout(200);
  check(await page.locator('[data-hatch-buzzer]').isVisible(), 'closing Supplies brings LAUNCH back');
  // Unaffordable and empty arms explain themselves where they are.
  await page.evaluate(() => { window.__mission.attempt.balance = 10; });
  await page.waitForTimeout(400);
  const poor = await page.locator('.hatch-arm[data-category="rocket"]').getAttribute('class');
  check(/empty/.test(poor), `an unaffordable arm is marked (${await page.locator('.hatch-arm[data-category="rocket"] small').textContent()})`);
  await page.locator('.hatch-arm[data-category="rocket"]').click({ force: true }); await page.waitForTimeout(150);
  check(/Need 45 cr/.test(await page.locator('[data-hatch-message]').textContent()), 'choosing it says what it needs');
  await page.screenshot({ path: `${out}/arms-3-unaffordable-390x844.png` });
  await context.close();
}

// ---- Parity: plan deployment instead, before the first launch ----
{
  const { context, page } = await openCockpit(browser, { ramp, failures, commands: UNLOCK_SNIPER });
  await page.waitForTimeout(600);
  await page.locator('[data-pause]').click(); await page.locator('[data-back]').click(); await page.waitForTimeout(200);
  check(await page.locator('[data-plan-deploy]').isVisible(), 'the menu offers Plan deployment instead before the first launch');
  await page.locator('[data-plan-deploy]').click();
  await page.waitForFunction(() => window.__mission?.deploying, null, { timeout: 20000 });
  check(true, 'Plan deployment instead opens the placement screen');
  await context.close();
}

// ---- An empty ship explains itself (before any launch, so the battle cannot end under the check) ----
{
  const { context, page } = await openCockpit(browser, { ramp, failures, commands: UNLOCK_SNIPER });
  await page.waitForTimeout(800); await hideHints(page);
  await page.evaluate(() => { window.__mission.attempt.reserve.length = 0; });
  await page.waitForTimeout(400);
  await page.locator('.hatch-arm[data-category="rifle"]').click({ force: true }); await page.waitForTimeout(150);
  check(/No soldiers left aboard/.test(await page.locator('[data-hatch-message]').textContent()), 'an empty ship says so');
  await page.screenshot({ path: `${out}/arms-2-empty-390x844.png` });
  await context.close();
}

// ---- C1: failures, Back during load, Retry ----
async function failing(name, route) {
  const { context, page } = await openCockpit(browser, { ramp, failures: [], ready: false, before: page => page.route(route.match, route.handle) });
  await page.waitForSelector('.hatch-failed', { timeout: 40000 }).catch(() => {});
  const failed = await page.locator('.hatch-failed').isVisible();
  check(failed && await page.locator('[data-hatch-retry]').isVisible() && await page.locator('[data-hatch-back]').isVisible(), `${name}: Retry and Back to map are offered`);
  return { context, page };
}
{
  const { context, page } = await failing('missing cockpit model', { match: '**/mouth-cockpit.glb*', handle: route => route.fulfill({ status: 404, body: '' }) });
  await page.screenshot({ path: `${out}/load-failed-390x844.png` });
  check(!(await page.evaluate(() => window.__mission.hatch?.ready)), 'no input reaches a cockpit that failed');
  await page.unroute('**/mouth-cockpit.glb*');
  await page.locator('[data-hatch-retry]').click();
  await page.waitForFunction(() => window.__mission.hatch?.ready, null, { timeout: 40000 }).catch(() => {});
  check(await page.evaluate(() => !!window.__mission.hatch?.ready), 'Retry loads the cockpit');
  await context.close();
}
{
  const glb = (body) => route => route.fulfill({ status: 200, contentType: 'model/gltf-binary', body });
  for (const [name, match, handle] of [
    ['malformed arm model', '**/arm.glb*', glb(Buffer.from('not a model at all'))],
    ['failed code import', '**/hatch-deploy.ts*', route => route.abort()],
  ]) {
    const { context, page } = await failing(name, { match, handle });
    const army = await page.evaluate(() => window.__mission.attempt.reserve.length);
    await page.locator('[data-hatch-back]').click();
    await page.waitForSelector('[data-mission]', { timeout: 20000 }).catch(() => {});
    check(await page.locator('[data-mission]').first().isVisible(), `${name}: Back to map returns to the mission list (army ${army} kept)`);
    await context.close();
  }
}
{
  // Back during a slow load leaves at once.
  const { context, page } = await openCockpit(browser, { ramp, failures, ready: false, before: page => page.route('**/mouth-cockpit.glb*', async route => { await new Promise(r => setTimeout(r, 6000)); await route.continue().catch(() => {}); }) });
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-mission]', { timeout: 20000 }).catch(() => {});
  check(await page.locator('[data-mission]').first().isVisible(), 'Back during the load returns to the mission list');
  await page.waitForTimeout(6500);
  check(!(await page.evaluate(() => window.__mission)), 'the late model load does nothing after leaving');
  await context.close();
}
await browser.close();
console.log(`origin ${origin}`);
console.log(failures.length ? `\n${failures.length} FAILED:\n${failures.join('\n')}` : '\nAll checks passed.');
process.exit(failures.length ? 1 : 0);
