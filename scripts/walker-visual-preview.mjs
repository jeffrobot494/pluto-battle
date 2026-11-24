// Close-up art review only: no regression suite or performance workload.
import { launchBattleBrowser } from './battle-browser.mjs';
import { mkdir } from 'node:fs/promises';

const browser = await launchBattleBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, deviceScaleFactor: 1 });
  page.on('pageerror', error => console.log(error.message));
  await page.goto('http://localhost:5183/?sandbox=1&flat=1');
  await page.waitForFunction(() => window.__battle?.ready, null, { timeout: 20000 });
  await page.evaluate(() => {
    const a = window.__battle; a.setPaused(true); a.restart(1);
    const s = a.sim, f = s.vehicles;
    s.weaponsEnabled = false;
    for (let i = 0; i < s.used; i++) if (s.hp[i] > 0) s.withdraw(i);
    const ids = [s.spawn(0, -.6, 0), s.spawn(0, .6, 0)];
    f.deployCrews([ids], undefined, 1); f.prepareWalkers();
    const v = f.active[0]; f.setPose(v, 0, 0, 0); f.walker.initialize(v);
    f.turretYaw[v] = f.previousTurretYaw[v] = 0; f.savePrevious();
    s.spawn(0, -1.6, .8); s.spawn(0, -2.25, .5);
    a.renderer.update(s, 1, s.time);
    a.renderer.setQuality('balanced'); a.renderer.controls.minDistance = 2;
    a.renderer.camera.position.set(4.7, 3.8, 7); a.renderer.controls.target.set(-.15, 1.55, 0); a.renderer.controls.update();
    a.renderer.update(s, 1, s.time);
  });
  await page.addStyleTag({ content: '#battle-app > :not(#viewport), .vignette, #viewport > :not(canvas) { display:none !important } #viewport { position:fixed!important;inset:0!important }' });
  await mkdir('artifacts', { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: 'artifacts/walker-reference-v2-front.png' });
  await page.evaluate(() => { const a = window.__battle; a.renderer.camera.position.set(7, 3.2, .8); a.renderer.controls.target.set(0, 1.5, 0); a.renderer.controls.update(); });
  await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/walker-reference-v2-side.png' });
  await page.evaluate(() => { const a = window.__battle; a.renderer.camera.position.set(4.7, 3.8, -7); a.renderer.controls.target.set(0, 1.5, 0); a.renderer.controls.update(); });
  await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/walker-reference-v2-rear.png' });
  await page.evaluate(() => { const a = window.__battle; a.renderer.camera.position.set(4, 3.6, 7); a.renderer.controls.target.set(0, 1.55, 0); a.renderer.controls.update(); });
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(250);
  await page.screenshot({ path: 'artifacts/walker-reference-v2-mobile.png' });
  console.log('Saved front, side and portrait art previews.');
} finally { await browser.close(); }
