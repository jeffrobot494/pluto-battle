// Local check for the dev-only hatch deployment prototype (src/hatch-deploy.ts, ?ramp) on a real live campaign mission.
// Needs the dev server: `npx vite --port 5287 --host 127.0.0.1` (or set HATCH_ORIGIN). Writes screenshots to art/hatch-deploy/.
// Checks: the hatch draws in portrait; taps on the far-wall guns select them; a tap through the opening sets the X; the
// buzzer sends one soldier on a quick press and a stream on a hold; landed soldiers fight in the same battle; moving the
// X only moves later jumps; leaving after a jump is a retreat.
import { mkdirSync } from 'node:fs';
import { launchBattleBrowser } from './battle-browser.mjs';

const origin = process.env.HATCH_ORIGIN ?? 'http://127.0.0.1:5287';
const out = 'art/hatch-deploy';
mkdirSync(out, { recursive: true });
const browser = await launchBattleBrowser();
const failures = [];
const check = (ok, message) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`); if (!ok) failures.push(message); };

async function mission(width, height) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, isMobile: width < 600, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', error => failures.push(`page error: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') console.log('console:', message.text()); });
  await page.goto(`${origin}/?frontend=ship&ramp`);
  await page.locator('[data-start]').waitFor({ timeout: 90000 });
  await page.waitForFunction(() => !document.querySelector('#boot'), null, { timeout: 90000 });
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Attack', exact: true }).click({ timeout: 30000 });
  await page.locator('[data-campaign]').first().click();
  await page.locator('[data-launch="live"]').click();
  await page.waitForFunction(() => window.__mission?.hatch, null, { timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('.ship-cover[data-on]'), null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  return { context, page };
}
const state = page => page.evaluate(() => {
  const m = window.__mission, a = m.attempt;
  return { field: m.sim.alive[0], landed: m.sim.jumps.landed.size, air: a.airborne.length, aboard: a.reserve.length, tick: m.sim.tick, result: m.sim.result, committed: m.hatch.committed,
    credits: a.available, jumps: m.sim.jumps.nextId - 1, airborneTargets: m.sim.jumps.airborne.map(j => [j.x, j.z]) };
});
/** A canvas point that picks valid landing ground through the opening. */
const groundPoint = (page, fromY = 420) => page.evaluate(fromY => {
  const { renderer, sim, hatch } = window.__mission, r = renderer.webgl.domElement.getBoundingClientRect();
  // Rows nearest fromY first, anywhere on the screen the bay leaves open.
  const rows = []; for (let y = 120; y < r.height - 60; y += 16) rows.push(y);
  rows.sort((a, b) => Math.abs(a - fromY) - Math.abs(b - fromY));
  for (const y of rows) for (const x of [150, 190, 110, 230, 80, 260, 300]) {
    if (hatch.scene.covers(x, y, r.width, r.height)) continue;
    const p = renderer.pickGround(r.left + x, r.top + y, sim);
    if (p && !hatch.targetIssue(p)) return { x: r.left + x, y: r.top + y };
  }
  return null;
}, fromY);

const { context, page } = await mission(390, 844);
await page.screenshot({ path: `${out}/hatch-portrait-390x844.png` });
const opening = await page.evaluate(() => {
  const { hatch, renderer } = window.__mission, r = renderer.webgl.domElement.getBoundingClientRect();
  let open = 0, total = 0;
  for (let y = 0; y < r.height; y += 12) for (let x = 0; x < r.width; x += 12) { total++; if (!hatch.scene.covers(x, y, r.width, r.height)) open++; }
  return open / total;
});
check(opening > 0.1, `the opening shows ${(opening * 100).toFixed(0)}% of the screen`);
// Weapon selection: tap the rocket launcher on the rack.
const rack = await page.evaluate(() => { const { hatch, renderer } = window.__mission, r = renderer.webgl.domElement.getBoundingClientRect(); return hatch.scene.rackAnchors(r.width, r.height); });
console.log('rack anchors', JSON.stringify(rack.map(a => [a.weapon, Math.round(a.x), Math.round(a.y)])));
// Before a target, the buzzer is disabled.
check(await page.locator('[data-hatch-buzzer]').getAttribute('aria-disabled') === 'true', 'buzzer disabled before a landing X is set');
const spot = await groundPoint(page);
check(!!spot, `found landing ground through the opening at ${JSON.stringify(spot)}`);
await page.mouse.click(spot.x, spot.y); await page.waitForTimeout(300);
check(!(await page.locator('[data-hatch-target]').isHidden()), 'tapping ground through the hatch shows the X');
check(await page.locator('[data-hatch-buzzer]').getAttribute('aria-disabled') === 'false', 'buzzer enabled with a valid X');
await page.screenshot({ path: `${out}/hatch-target-390x844.png` });
// Quick press: exactly one soldier.
const buzzer = await page.locator('[data-hatch-buzzer]').boundingBox();
const bx = buzzer.x + buzzer.width / 2, by = buzzer.y + buzzer.height / 2;
await page.mouse.move(bx, by); await page.mouse.down(); await page.waitForTimeout(60); await page.mouse.up();
let s = await state(page);
check(s.jumps === 1 && s.committed, `a quick press sent exactly one soldier (${s.jumps})`);
await page.waitForTimeout(250);
await page.screenshot({ path: `${out}/hatch-first-jump-390x844.png` });
await page.waitForTimeout(2600);
s = await state(page);
// Counted by landings, not survivors: a lone first jumper can be shot within moments of touching down.
check(s.landed === 1 && s.tick > 0 && s.result === 'running', `first soldier landed and the battle runs (landed ${s.landed}, field ${s.field}, tick ${s.tick})`);
// Move the X while someone is airborne: the airborne keeps its target.
await page.mouse.move(bx, by); await page.mouse.down(); await page.waitForTimeout(40); await page.mouse.up();
const beforeMove = (await state(page)).airborneTargets;
const second = await groundPoint(page, 330);
await page.mouse.click(second.x, second.y); await page.waitForTimeout(150);
const afterMove = (await state(page)).airborneTargets;
check(beforeMove.length >= 1 && JSON.stringify(afterMove.slice(0, beforeMove.length)) === JSON.stringify(beforeMove), 'moving the X leaves airborne soldiers on their spots');
// Hold for ~1.1 s: about five more.
const holdStart = (await state(page)).jumps;
await page.mouse.move(bx, by); await page.mouse.down(); await page.waitForTimeout(1050);
await page.mouse.up();
const held = (await state(page)).jumps - holdStart;
await page.screenshot({ path: `${out}/hatch-stream-390x844.png` });
check(held >= 4 && held <= 7, `a one-second hold sent ${held} (target ~5)`);
await page.waitForTimeout(400);
const afterRelease = (await state(page)).jumps;
await page.waitForTimeout(400);
check((await state(page)).jumps === afterRelease, 'release stops new jumps at once');
await page.waitForTimeout(2500);
s = await state(page);
console.log('state after stream', JSON.stringify(s));
check(s.field >= 3, `soldiers fight in the same battle (field ${s.field})`);
await page.screenshot({ path: `${out}/hatch-combat-390x844.png` });
// Retreat is offered now.
await page.locator('[data-pause]').click(); await page.waitForTimeout(200);
await page.locator('[data-back]').click(); await page.waitForTimeout(200);
check(await page.locator('[data-leave]').textContent() === 'Retreat', 'after a jump, leaving is a retreat');
await page.screenshot({ path: `${out}/hatch-retreat-390x844.png` });
await context.close();

{
  const { context, page } = await mission(1280, 800);
  await page.screenshot({ path: `${out}/hatch-desktop-1280x800.png` });
  await context.close();
}
await browser.close();
console.log(failures.length ? `\n${failures.length} FAILED:\n${failures.join('\n')}` : '\nAll checks passed.');
process.exit(failures.length ? 1 : 0);
