// The moving-X regression check (plan §5 C2) on a live campaign mission in the cockpit, with true multi-pointer touch
// sequences sent through CDP (Input.dispatchTouchEvent). For each sequence it traces every frame: pointer ids, accepted
// ground taps, writes to the stored world anchor, the X's drawn centre and an independent projection of that anchor with
// the camera that drew the frame. One-finger drags are the control.
// Pass: no anchor writes during any camera gesture; the drawn X within 2 CSS px of the projection on every frame it shows;
// a deliberate tap afterwards still moves it (one write).
// Needs the dev server (HATCH_ORIGIN, default http://127.0.0.1:5287). `--ramp` adds the dev ?ramp override (builds with
// LOOP_PRESENTATION.hatchCampaign off); `--baseline` runs it on the pre-fix prototype (no readiness signal).
// Writes a JSON trace and screenshots to artifacts/pluto-loop/cockpit/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBattleBrowser } from './battle-browser.mjs';
import { groundPoint, openCockpit, readTrace, startTrace, touchDriver } from './cockpit-browser.mjs';

const ramp = process.argv.includes('--ramp');
const label = process.argv.find(arg => arg.startsWith('--label='))?.slice(8) ?? 'after';
const out = 'artifacts/pluto-loop/cockpit';
mkdirSync(out, { recursive: true });
const failures = [];
const check = (ok, message) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`); if (!ok) failures.push(message); };
const browser = await launchBattleBrowser();
const baseline = process.argv.includes('--baseline');
const { context, page } = await openCockpit(browser, { ramp, failures, ready: !baseline });
if (baseline) await page.waitForFunction(() => window.__mission.hatch.scene.arms.ready, null, { timeout: 60000 });
await page.waitForTimeout(1500);
const touch = await touchDriver(page);
const spot = await groundPoint(page, 330, [195, 160, 230]);
check(!!spot, `landing ground at ${JSON.stringify(spot)}`);
await touch.tap(spot.x, spot.y);
await page.waitForTimeout(300);
await startTrace(page);
await page.waitForTimeout(200); await readTrace(page);

const W = 390, cx = W / 2, cy = 460;
const results = {};
async function sequence(name, run, { gesture = true, fresh = true } = {}) {
  // Each gesture starts from a fresh X near the middle of the glazing, so it is measured while in view.
  if (fresh) {
    const at = await groundPoint(page, 380, [195, 170, 220, 140, 250]);
    if (at) await touch.tap(at.x, at.y);
    for (let n = 0; n < 20; n++) await touch.frame();
    await readTrace(page);
  }
  await run();
  // Keep tracing while the ship settles after the release (inertia).
  for (let n = 0; n < 45; n++) await touch.frame();
  const t = await readTrace(page);
  const errors = t.frames.map(f => f.error).filter(e => e !== null);
  const max = errors.length ? Math.max(...errors) : 0, shown = errors.length;
  results[name] = { frames: t.frames.length, shown, maxError: +max.toFixed(2), meanError: +(errors.reduce((a, b) => a + b, 0) / Math.max(1, shown)).toFixed(2), writes: t.writes, taps: t.taps, pointers: t.pointers, trace: t.frames };
  console.log(`${name}: frames ${t.frames.length}, X shown ${shown}, max error ${max.toFixed(2)} px, writes ${t.writes}, accepted taps ${t.taps}, pointers ${t.pointers.map(p => `${p.type.slice(7)}#${p.id}`).join(' ')}`);
  if (gesture) check(t.writes === 0, `${name}: no anchor writes during the gesture (${t.writes})`);
  check(shown > 0, `${name}: the X was in view on ${shown} of ${t.frames.length} frames`);
  check(max <= 2, `${name}: drawn X within 2 px of the projected anchor (max ${max.toFixed(2)} px over ${shown} frames)`);
}
const A = (x, y) => ({ id: 1, x, y }), B = (x, y) => ({ id: 2, x, y });

await sequence('one-finger drag (control)', async () => {
  await touch.start([A(cx, cy)]); await touch.frame();
  await touch.glide([A(cx, cy)], [A(cx + 60, cy + 90)], 18);
  await touch.end([]);
});
await sequence('pinch out, first finger lifts first', async () => {
  await touch.start([A(cx - 30, cy)]); await touch.frame();
  await touch.start([A(cx - 30, cy), B(cx + 30, cy)]); await touch.frame();
  await touch.glide([A(cx - 30, cy), B(cx + 30, cy)], [A(cx - 110, cy - 20), B(cx + 110, cy + 20)], 20);
  // Lift A (B stays down a few frames), then B.
  await touch.end([B(cx + 110, cy + 20)]); await touch.frame(); await touch.frame(); await touch.frame();
  await touch.end([]);
});
await page.screenshot({ path: `${out}/x-during-pinch-${label}-390x844.png` });
await sequence('pinch in, second finger lifts first', async () => {
  await touch.start([A(cx - 120, cy)]); await touch.frame();
  await touch.start([A(cx - 120, cy), B(cx + 120, cy)]); await touch.frame();
  await touch.glide([A(cx - 120, cy), B(cx + 120, cy)], [A(cx - 40, cy), B(cx + 40, cy)], 20);
  await touch.end([A(cx - 40, cy)]); await touch.frame(); await touch.frame(); await touch.frame();
  await touch.end([]);
});
await sequence('twist plus zoom', async () => {
  const r0 = 70, r1 = 110;
  const at = (angle, r) => [A(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r), B(cx - Math.cos(angle) * r, cy - Math.sin(angle) * r)];
  await touch.start([at(0, r0)[0]]); await touch.frame();
  await touch.start(at(0, r0)); await touch.frame();
  for (let n = 1; n <= 24; n++) { await touch.move(at(n / 24 * 0.9, r0 + (r1 - r0) * n / 24)); await touch.frame(); }
  await touch.end([at(0.9, r1)[1]]); await touch.frame();
  await touch.end([]);
});
await sequence('two-finger pan', async () => {
  await touch.start([A(cx - 50, cy)]); await touch.frame();
  await touch.start([A(cx - 50, cy), B(cx + 50, cy)]); await touch.frame();
  await touch.glide([A(cx - 50, cy), B(cx + 50, cy)], [A(cx - 50, cy - 140), B(cx + 50, cy - 140)], 20);
  await touch.end([]);
});
await sequence('two successive pinches', async () => {
  for (let k = 0; k < 2; k++) {
    await touch.start([A(cx - 40, cy)]); await touch.frame();
    await touch.start([A(cx - 40, cy), B(cx + 40, cy)]); await touch.frame();
    await touch.glide([A(cx - 40, cy), B(cx + 40, cy)], [A(cx - 90, cy), B(cx + 90, cy)], 10);
    await touch.end([A(cx - 90, cy)]); await touch.frame();
    await touch.end([]); await touch.frame();
  }
});
await sequence('pinch cancelled', async () => {
  await touch.start([A(cx - 40, cy)]); await touch.frame();
  await touch.start([A(cx - 40, cy), B(cx + 40, cy)]); await touch.frame();
  await touch.glide([A(cx - 40, cy), B(cx + 40, cy)], [A(cx - 80, cy), B(cx + 80, cy)], 8);
  await touch.cancel();
});
await sequence('pan the X offscreen and back', async () => {
  await touch.start([A(cx, 300)]); await touch.frame();
  await touch.glide([A(cx, 300)], [A(cx, 700)], 16); await touch.end([]);
  for (let n = 0; n < 40; n++) await touch.frame();
  await touch.start([A(cx, 700)]); await touch.frame();
  await touch.glide([A(cx, 700)], [A(cx, 300)], 16); await touch.end([]);
});
// A deliberate tap still moves the X: exactly one write.
const next = await groundPoint(page, 560, [140, 250, 195]);
await sequence('deliberate new tap', async () => { await touch.tap(next.x, next.y); }, { gesture: false, fresh: false });
check(results['deliberate new tap'].writes === 1, `a deliberate tap moves the X once (${results['deliberate new tap'].writes})`);

writeFileSync(`${out}/x-trace-${label}.json`, JSON.stringify(results, null, 1));
console.log(`trace: ${out}/x-trace-${label}.json`);
await context.close();
await browser.close();
console.log(failures.length ? `\n${failures.length} FAILED:\n${failures.join('\n')}` : '\nAll checks passed.');
process.exit(failures.length ? 1 : 0);
