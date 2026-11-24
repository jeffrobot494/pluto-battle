import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { launchBattleBrowser, serveBattleBuild } from './battle-browser.mjs';

process.env.BATTLE_STATIC = '1';
const url = new URL('http://localhost:5181/?sandbox=1&flat=1');
const browser = await launchBattleBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: 1 });
  await serveBattleBuild(context, url);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url.href);
  await page.waitForFunction(() => window.__battle?.ready);
  const report = await page.evaluate(() => {
    const g = window.__battle, r = g.renderer;
    g.restart(3);
    g.setPaused(true);
    const f = g.sim.vehicles;
    // A full three-person crew exercises every existing seat and live attachment.
    if (!f.spawn(0,0,0,[0,1,2])) throw new Error('Could not spawn scout fixture');
    g.step(0);
    r.setQuality('balanced');
    const x=f.x[0], y=f.y[0], z=f.z[0];
    const yaw=f.yaw[0], sn=Math.sin(yaw), cs=Math.cos(yaw);
    r.controls.enableDamping=false;
    r.controls.minDistance=.1;
    r.controls.target.set(x,y+.65,z);
    r.camera.position.set(x+2.7*cs+3.4*sn,y+1.9,z-2.7*sn+3.4*cs);
    r.camera.near=.05;
    r.camera.updateProjectionMatrix();
    r.controls.update();
    return { vehicles:f.count, liveCrew:Array.from(f.ride.subarray(0,g.sim.used)).filter(v=>v>=0).length,
      chassisTriangles:r.trucks.geometry.attributes.position.count/3,
      turretTriangles:r.turrets.geometry.attributes.position.count/3 };
  });
  assert.ok(report.vehicles>0 && report.liveCrew>=3);
  assert.ok(report.chassisTriangles>1000 && report.chassisTriangles<2500);
  assert.ok(report.turretTriangles>100 && report.turretTriangles<500);
  // Hide the pause overlay only in captures so the cabin can be inspected.
  await page.addStyleTag({content:'#paused-notice { visibility:hidden !important; }'});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({ path:'art/robotic-scout-jeep/scout-jeep-ingame.png' });
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({ path:'art/robotic-scout-jeep/scout-jeep-mobile.png' });
  assert.deepEqual(errors,[]);
  await writeFile('art/robotic-scout-jeep/validation.json',JSON.stringify({...report,errors},null,2)+'\n');
  console.log(JSON.stringify(report));
} finally { await browser.close(); }
