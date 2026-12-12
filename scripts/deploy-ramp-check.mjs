// Local check for the dev-only dropship-ramp prototype (src/deploy-ramp.ts) on Epsilon IV's real deployment screen.
// Needs the dev server: `npx vite --port 5173` (or set RAMP_ORIGIN). Writes screenshots to art/dropship-ramp/.
// Checks: the ramp draws at portrait and at the reference aspect, stays anchored through pan/zoom/resize, ground taps
// above it still place troops, taps on it are refused, and it is gone after Deploy and after Back.
import { launchBattleBrowser } from './battle-browser.mjs';

const origin = process.env.RAMP_ORIGIN ?? 'http://localhost:5173';
const out = 'art/dropship-ramp';
const browser = await launchBattleBrowser();
const failures = [];
const check = (ok, message) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`); if (!ok) failures.push(message); };

async function deployment(width, height) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, isMobile: width < 600, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', error => failures.push(`page error: ${error.message}`));
  await page.goto(`${origin}/?frontend=ship&ramp`);
  await page.locator('[data-start]').waitFor({ timeout: 90000 });
  await page.waitForFunction(() => !document.querySelector('#boot'), null, { timeout: 90000 });
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Attack', exact: true }).click({ timeout: 30000 });
  await page.locator('[data-campaign]').first().click();
  await page.locator('[data-launch="live"]').click();
  await page.waitForFunction(() => window.__mission?.deploying, null, { timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('.ship-cover[data-on]'), null, { timeout: 30000 });
  await page.waitForTimeout(1500); // model load and camera settle
  return { context, page };
}
/** The renderer's ramp layer state and whether a canvas point picks ground. */
const state = page => page.evaluate(() => { const m = window.__mission; return { ramp: !!m.renderer.foreground, deploying: m.deploying, placed: m.records.size }; });
const picks = (page, x, y) => page.evaluate(([x, y]) => { const { renderer, sim } = window.__mission, r = renderer.webgl.domElement.getBoundingClientRect(); return !!renderer.pickGround(r.left + x, r.top + y, sim); }, [x, y]);
/** Mean colour of a small screen patch from the WebGL canvas (the ramp floor near the bottom centre). */
const patch = (page, fx, fy) => page.evaluate(([fx, fy]) => {
  const { renderer, sim } = window.__mission; renderer.update(sim, 1, sim.time);
  const gl = renderer.webgl.getContext(), c = gl.canvas, x = Math.round(c.width * fx), y = Math.round(c.height * (1 - fy)), px = new Uint8Array(4);
  gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return [...px.slice(0, 3)];
}, [fx, fy]);

{
  const { context, page } = await deployment(390, 844);
  check((await state(page)).ramp, 'ramp layer mounted on the deployment screen');
  await page.screenshot({ path: `${out}/deploy-ramp-portrait-390x844.png` });
  const level = await page.evaluate(() => window.__mission.renderer.webgl.domElement.getBoundingClientRect().toJSON());
  // Ground picking: open battlefield above the lip still picks; the ramp floor below the lip does not.
  check(await picks(page, 195, 560), 'ground pick above the ramp (y=560) hits terrain');
  check(!(await picks(page, 195, 760)), 'pick on the ramp floor (y=760) is blocked');
  // A real tap above the ramp places troops; a tap on the ramp (in the gap between HUD rows) is refused.
  const before = (await state(page)).placed;
  const spawn = await page.evaluate(() => {
    const { sim, renderer } = window.__mission;
    for (let y = 560; y > 300; y -= 20) for (const x of [195, 150, 240, 110, 280]) {
      const r = renderer.webgl.domElement.getBoundingClientRect(), p = renderer.pickGround(r.left + x, r.top + y, sim);
      if (p && sim.collision.static.canOccupy(p.x, p.z, sim.tuning.radius)) return { x, y };
    }
    return null;
  });
  await page.mouse.click(spawn.x, spawn.y); await page.waitForTimeout(600);
  const afterAbove = (await state(page)).placed;
  check(afterAbove > before, `tap above the ramp at (${spawn.x}, ${spawn.y}) placed troops (${before} -> ${afterAbove})`);
  await page.mouse.click(195, 703); await page.waitForTimeout(400);
  check((await state(page)).placed === afterAbove, 'tap on the ramp floor (195, 703) placed nobody');
  check(await page.locator('[data-error]').textContent() === 'Tap open ground to deploy.', 'tap on the ramp shows the open-ground hint');
  await page.screenshot({ path: `${out}/deploy-ramp-portrait-placed-390x844.png` });
  // Anchoring: pan and zoom the battlefield camera; the ramp's pixels at the bottom stay the same.
  const still = await patch(page, 0.5, 0.9);
  await page.evaluate(() => { const r = window.__mission.renderer; r.controls.target.x += 6; r.camera.position.x += 6; r.zoom(1.6); r.controls.update(); });
  await page.waitForTimeout(300);
  const moved = await patch(page, 0.5, 0.9);
  check(still.every((v, i) => Math.abs(v - moved[i]) <= 2), `ramp pixels unchanged by pan+zoom (${still} vs ${moved})`);
  await page.screenshot({ path: `${out}/deploy-ramp-portrait-panzoom-390x844.png` });
  // Resize to the reference's aspect (1073x1466, halved) and back.
  await page.setViewportSize({ width: 537, height: 733 }); await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/deploy-ramp-reference-aspect-537x733.png` });
  check(await picks(page, 268, 400) && !(await picks(page, 268, 680)), 'reference aspect: picks above the lip, blocked on the ramp');
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(500);
  // Deploy: the battle starts and the ramp is gone.
  await page.locator('[data-deploy]:enabled').click();
  await page.waitForFunction(() => !window.__mission.deploying, null, { timeout: 15000 });
  await page.waitForTimeout(600);
  check(!(await state(page)).ramp, 'ramp cleared when the battle starts');
  check(await picks(page, 195, 760), 'battle: ground picks where the ramp was work again');
  await page.screenshot({ path: `${out}/battle-after-deploy-390x844.png` });
  await context.close();
}
{
  // Leaving deployment with Back clears it too.
  const { context, page } = await deployment(390, 844);
  check((await state(page)).ramp, 'second visit: ramp mounted');
  const renderer = await page.evaluateHandle(() => window.__mission.renderer);
  await page.locator('[data-deploy-back]').click();
  await page.waitForFunction(() => !window.__mission || !window.__mission.deploying, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(800);
  check(await renderer.evaluate(r => r.foreground === null), 'ramp cleared after Back from deployment');
  await context.close();
}
await browser.close();
console.log(failures.length ? `\n${failures.length} FAILED:\n${failures.join('\n')}` : '\nAll ramp checks passed.');
process.exit(failures.length ? 1 : 0);
