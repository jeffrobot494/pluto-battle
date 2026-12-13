// Local check for the dropship's cannon arms on the hatch deployment prototype (src/cockpit-arms.ts, src/hatch-scene.ts,
// src/hatch-deploy.ts; ?ramp) on a real live campaign mission, from the fixed pilot camera.
// Needs the dev server: `npx vite --port 5287 --host 127.0.0.1` (or set HATCH_ORIGIN). Writes screenshots to art/hatch-deploy/arms/.
// Checks: all four arms load, one per corner, their nozzles in view clear of the center; no visible part of an arm is
// ever inside the cockpit (in front of the glazing) while they aim around the view; the bores stay trained on the X while the
// ship pans and turns; a new X sweeps them over; every jump leaves from a real muzzle (its flight starts at the muzzle and is
// drawn there) and the arms take turns; repeated presses send one soldier each; a held stream sends a batch; every landed
// soldier stands on the spot their flight was given.
import { mkdirSync } from 'node:fs';
import { launchBattleBrowser } from './battle-browser.mjs';

const origin = process.env.HATCH_ORIGIN ?? 'http://127.0.0.1:5287';
const out = 'art/hatch-deploy/arms';
mkdirSync(out, { recursive: true });
const browser = await launchBattleBrowser();
const failures = [];
// The middle stays clear but for a nozzle lip's edge: at most this share of the visible sampled arm points (a few of thousands).
const clearMiddle = c => c.center <= 0.005 * c.visible;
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
  await page.waitForFunction(() => window.__mission?.hatch?.scene.arms.ready, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('.ship-cover[data-on]'), null, { timeout: 30000 });
  await page.waitForTimeout(1200);
  // Diagnostics run inside the page: muzzles in the world, aim error, clearance against the cockpit.
  await page.evaluate(() => {
    const m = window.__mission, scene = m.hatch.scene, arms = scene.arms, V = scene.camera.position.constructor;
    const cockpit = scene.scene.children.find(child => child !== arms.group && child.isGroup);
    window.__arms = {
      /** Each arm's muzzle (world) and its bore's angle off the line to `point` (degrees), as of the last drawn frame. */
      aim(point) {
        const result = [];
        for (let i = 0; i < arms.count; i++) {
          const p = new V(), d = new V(); arms.muzzle(i, p, d);
          p.applyMatrix4(scene.ship); d.transformDirection(scene.ship);
          const want = new V(point.x, point.y, point.z).sub(p).normalize();
          result.push({ muzzle: p.toArray(), error: Math.acos(Math.min(1, d.dot(want))) * 180 / Math.PI });
        }
        return result;
      },
      /** Muzzles on the canvas (normalized device coordinates, through the pilot camera). */
      screen() {
        const result = [];
        for (let i = 0; i < arms.count; i++) { const p = new V(), d = new V(); arms.muzzle(i, p, d); p.project(scene.camera); result.push([p.x, p.y]); }
        return result;
      },
      /**
       * Visible arm points that are inside the cockpit (nearer the eye than the cockpit's first surface on their line of
       * sight), out of sampled vertices; also how many sampled arm points are within the middle of the screen
       * (|ndc x| < 0.25: the middle of the center pane; the nozzles reach in toward it from the corners).
       */
      clearance(raycaster) {
        cockpit.traverse(o => { if (o.isMesh && o.material.transparent && Object.hasOwn(o, 'raycast')) { o.__raycast = o.raycast; delete o.raycast; } });
        const camera = scene.camera, p = new V(), n = new V();
        let inside = 0, visible = 0, center = 0;
        arms.group.updateMatrixWorld(true);
        arms.group.traverse(o => {
          if (!o.isMesh || o.material.transparent) return;
          const position = o.geometry.attributes.position;
          for (let i = 0; i < position.count; i += 7) {
            p.fromBufferAttribute(position, i).applyMatrix4(o.matrixWorld);
            n.copy(p).project(camera);
            if (n.z > 1 || Math.abs(n.x) > 1 || Math.abs(n.y) > 1) continue;
            visible++;
            if (Math.abs(n.x) < 0.25) center++;
            const dir = p.clone().sub(camera.position), distance = dir.length(); dir.normalize();
            raycaster.set(camera.position, dir); raycaster.far = distance;
            // Inside the cockpit: between the eye and the first surface of the cockpit along the line of sight (the
            // glazing or the frame). Past the sides of a wide screen the line may meet no surface at all: outside.
            raycaster.far = 1e4;
            const first = raycaster.intersectObject(cockpit, true)[0];
            if (first && first.distance > distance) inside++;
          }
        });
        cockpit.traverse(o => { if (o.__raycast) { o.raycast = o.__raycast; delete o.__raycast; } });
        return { inside, visible, center };
      },
    };
  });
  return { context, page };
}
const raycasterIn = page => page.evaluate(async () => {
  const THREE = await import('/node_modules/three/build/three.module.js');
  window.__arms_raycaster = new THREE.Raycaster();
});
const clearance = page => page.evaluate(() => window.__arms.clearance(window.__arms_raycaster));
const state = page => page.evaluate(() => {
  const m = window.__mission, a = m.attempt;
  return { field: m.sim.alive[0], landed: m.sim.jumps.landed.size, air: a.airborne.length, tick: m.sim.tick, jumps: m.sim.jumps.nextId - 1, committed: m.hatch.committed };
});
/** A canvas point that picks landing ground through the windows, nearest the row `fromY` and column `fromX`. */
const groundPoint = (page, fromY = 420, fromX = 195) => page.evaluate(([fromY, fromX]) => {
  const { renderer, sim, hatch } = window.__mission, r = renderer.webgl.domElement.getBoundingClientRect();
  const rows = []; for (let y = 120; y < r.height - 160; y += 16) rows.push(y);
  rows.sort((a, b) => Math.abs(a - fromY) - Math.abs(b - fromY));
  const cols = []; for (let x = 40; x < r.width - 40; x += 20) cols.push(x);
  cols.sort((a, b) => Math.abs(a - fromX) - Math.abs(b - fromX));
  for (const y of rows) for (const x of cols) {
    if (hatch.scene.covers(x, y, r.width, r.height)) continue;
    const p = renderer.pickGround(r.left + x, r.top + y, sim);
    if (p && !hatch.targetIssue(p)) return { x: r.left + x, y: r.top + y, point: p };
  }
  return null;
}, [fromY, fromX]);
const aimErrors = (page, point) => page.evaluate(point => window.__arms.aim(point).map(a => a.error), point);
const worst = errors => Math.max(...errors);
/** The ship pans and turns: the orbit goal moves sideways and swings round its target (the ship chases it). */
const fly = (page, dx, dz, turn) => page.evaluate(([dx, dz, turn]) => {
  const r = window.__mission.renderer, t = r.controls.target, c = r.camera.position;
  t.x += dx; t.z += dz; c.x += dx; c.z += dz;
  const ox = c.x - t.x, oz = c.z - t.z, cos = Math.cos(turn), sin = Math.sin(turn);
  c.x = t.x + ox * cos - oz * sin; c.z = t.z + ox * sin + oz * cos;
  r.controls.update();
}, [dx, dz, turn]);
const shipPose = page => page.evaluate(() => window.__mission.hatch.scene.ship.elements.slice());

{
  const { context, page } = await mission(390, 844);
  await raycasterIn(page);
  check(await page.evaluate(() => window.__mission.hatch.scene.arms.count) === 4, 'four cannon arms loaded');
  const screen = await page.evaluate(() => window.__arms.screen());
  console.log('muzzles on screen (ndc)', JSON.stringify(screen.map(s => s.map(v => +v.toFixed(2)))));
  check(screen.every(([x, y]) => Math.abs(x) > 0.4 && Math.abs(x) < 1 && Math.abs(y) > 0.15 && Math.abs(y) < 0.9), 'every nozzle is in view, out toward its corner');
  check(screen[0][0] > 0 && screen[0][1] > 0 && screen[1][0] < 0 && screen[1][1] > 0 && screen[2][0] > 0 && screen[2][1] < 0 && screen[3][0] < 0 && screen[3][1] < 0, 'one arm in each corner (top right, top left, bottom right, bottom left)');
  let c = await clearance(page);
  console.log('clearance at rest', JSON.stringify(c));
  check(c.inside === 0, `no visible arm point inside the cockpit (${c.inside} of ${c.visible})`);
  check(clearMiddle(c), `the middle of the view (|ndc x| < 0.25) is clear of the arms (${c.center} points)`);
  await page.screenshot({ path: `${out}/arms-idle-390x844.png` });

  // Sweep: aim at ground all around the view; the arms must stay clear of the cockpit and the center.
  let sweepInside = 0, sweepCenter = 0, sweepWorst = 0, sweepClear = true;
  for (const [fy, fx] of [[200, 60], [200, 330], [420, 195], [600, 60], [600, 330], [640, 195], [260, 195]]) {
    const spot = await groundPoint(page, fy, fx);
    if (!spot) continue;
    await page.mouse.click(spot.x, spot.y); await page.waitForTimeout(1300);
    c = await clearance(page); sweepInside += c.inside; sweepCenter += c.center; sweepClear &&= c.center <= 0.03 * c.visible; // with the X in a far corner, the opposite top arm's nozzle reaches toward the middle
    await page.screenshot({ path: `${out}/arms-sweep-${fx}-${fy}-390x844.png` });
    // Measured against the X the tap actually set (a tap that lands on a label leaves the previous X).
    const errors = await aimErrors(page, await page.evaluate(() => window.__mission.hatch.target));
    console.log(`  sweep X at (${fx}, ${fy}): ${errors.map(e => e.toFixed(2)).join(' / ')} deg, ${JSON.stringify(c)}`);
    sweepWorst = Math.max(sweepWorst, worst(errors));
  }
  check(sweepInside === 0, `aiming around the view never puts an arm inside the cockpit (${sweepInside})`);
  check(sweepClear, `aiming around the view keeps the middle clear (${sweepCenter} points over all aims)`);
  check(sweepWorst < 1.5, `bores trained on each X after it settles (worst ${sweepWorst.toFixed(2)} deg)`);

  // Target and switching: set an X, let them settle, move the X; they sweep over and settle on the new one.
  const first = await groundPoint(page, 380, 120);
  await page.mouse.click(first.x, first.y); await page.waitForTimeout(1500);
  const settled = worst(await aimErrors(page, first.point));
  check(settled < 1, `bores on the first X (${settled.toFixed(2)} deg)`);
  await page.screenshot({ path: `${out}/arms-target-390x844.png` });
  const second = await groundPoint(page, 520, 300);
  await page.mouse.click(second.x, second.y); await page.waitForTimeout(60);
  const justAfter = worst(await aimErrors(page, second.point));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/arms-switching-390x844.png` });
  await page.waitForTimeout(1300);
  const after = worst(await aimErrors(page, second.point));
  check(justAfter > 2 && after < 1, `a new X sweeps the bores over (${justAfter.toFixed(1)} deg just after, ${after.toFixed(2)} deg settled)`);

  // Moving and turning ship: errors stay small while it flies.
  const before = await shipPose(page);
  let flying = 0;
  for (let n = 0; n < 6; n++) {
    await fly(page, 2.5, -1.5, 0.08);
    for (let k = 0; k < 4; k++) { await page.waitForTimeout(120); flying = Math.max(flying, worst(await aimErrors(page, second.point))); }
  }
  const moved = await shipPose(page);
  const shift = Math.hypot(moved[12] - before[12], moved[13] - before[13], moved[14] - before[14]);
  const yaw = Math.acos(Math.max(-1, Math.min(1, (before[0] * moved[0] + before[2] * moved[2]) / Math.hypot(before[0], before[2]) / Math.hypot(moved[0], moved[2])))) * 180 / Math.PI;
  check(shift > 3 && yaw > 5, `the ship moved ${shift.toFixed(1)} m and turned ${yaw.toFixed(1)} deg`);
  check(flying < 2.5, `bores stay on the X while the ship flies (worst ${flying.toFixed(2)} deg)`);
  c = await clearance(page);
  check(c.inside === 0 && clearMiddle(c), `clear of the cockpit and center after flying (${JSON.stringify(c)})`);
  await page.screenshot({ path: `${out}/arms-flying-390x844.png` });

  // One press: one jump, out of an arm's muzzle.
  const buzzerBox = async () => { const b = await page.locator('[data-hatch-buzzer]').boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  // At the moment of the shot, where both muzzle openings are in the world (from the arms' muzzle nodes and the battlefield
  // camera's pose, worked out here independently of HatchScene.shot) and on the canvas.
  await page.evaluate(() => {
    const { hatch, renderer } = window.__mission, scene = hatch.scene, original = scene.shot.bind(scene);
    scene.shot = (view, position, direction) => {
      const ship = view.matrixWorld.clone().multiply(scene.camera.matrixWorld.clone().invert());
      const canvas = renderer.webgl.domElement, muzzles = [];
      scene.arms.group.updateMatrixWorld(true);
      // Each muzzle where the cockpit layer draws it (its own camera) and its world point through the battlefield camera.
      scene.arms.group.traverse(o => { if (o.name === 'muzzle') muzzles.push(o.getWorldPosition(position.clone())); });
      const px = v => ({ x: (v.x + 1) / 2 * canvas.clientWidth, y: (1 - v.y) / 2 * canvas.clientHeight });
      window.__shotMuzzles = muzzles.map(m => {
        const world = m.clone().applyMatrix4(ship);
        return { world: world.toArray(), layer: px(m.clone().project(scene.camera)), battle: px(world.clone().project(view)) };
      });
      return original(view, position, direction);
    };
  });
  let b = await buzzerBox();
  await page.mouse.move(b.x, b.y); await page.mouse.down(); await page.waitForTimeout(50); await page.mouse.up();
  const shot = await page.evaluate(() => {
    const { hatch } = window.__mission, flights = [...hatch.flights.values()];
    return { count: flights.length, from: flights[0].from.toArray(), dir: flights[0].dir?.toArray(), muzzles: window.__shotMuzzles };
  });
  const gap = Math.min(...shot.muzzles.map(({ world: m }) => Math.hypot(m[0] - shot.from[0], m[1] - shot.from[1], m[2] - shot.from[2])));
  check(shot.count === 1 && !!shot.dir, 'a press sent one soldier, fired from an arm');
  check(gap < 0.01, `the flight starts at a muzzle opening (${(gap * 1000).toFixed(1)} mm from it at the shot)`);
  // The battlefield (where the jumper is drawn) and the cockpit layer (where the arm is drawn) put each muzzle on the same pixel.
  const pixels = Math.max(...shot.muzzles.map(m => Math.hypot(m.layer.x - m.battle.x, m.layer.y - m.battle.y)));
  console.log('muzzles at the shot', JSON.stringify(shot.muzzles.map(m => [m.layer, m.battle])));
  check(pixels < 1, `the jumper is drawn leaving the muzzle opening the cockpit layer draws (${pixels.toFixed(2)} px apart)`);
  for (const t of [40, 160, 380, 700]) { await page.waitForTimeout(t === 40 ? 40 : t - 40); await page.screenshot({ path: `${out}/arms-shot-${String(t).padStart(4, '0')}ms-390x844.png` }); }
  await page.waitForTimeout(2500);
  let s = await state(page);
  check(s.landed === 1 && s.committed, `the first soldier landed and the battle runs (landed ${s.landed}, field ${s.field})`);

  // Repeated presses: each press is one jump, and the arms take turns.
  const pressesBefore = (await state(page)).jumps;
  const used = [];
  for (let n = 0; n < 6; n++) {
    b = await buzzerBox();
    await page.mouse.move(b.x, b.y); await page.mouse.down(); await page.waitForTimeout(40); await page.mouse.up();
    used.push(await page.evaluate(() => { const f = [...window.__mission.hatch.flights.values()].at(-1); const a = window.__arms.aim(f.to); let best = 0, d = Infinity; a.forEach((m, i) => { const g = Math.hypot(m.muzzle[0] - f.from.x, m.muzzle[1] - f.from.y, m.muzzle[2] - f.from.z); if (g < d) { d = g; best = i; } }); return best; }));
    await page.waitForTimeout(140);
  }
  const pressed = (await state(page)).jumps - pressesBefore;
  check(pressed === 6, `six presses sent six soldiers (${pressed})`);
  check(used.every((arm, i) => i === 0 || arm !== used[i - 1]), `the arms take turns (${used.join(',')})`);
  await page.screenshot({ path: `${out}/arms-presses-390x844.png` });

  // Watch landings as they happen: where each landed soldier stands on the frame they appear, against their flight's spot.
  await page.evaluate(() => {
    const { hatch, sim } = window.__mission, flights = new Map(), seen = new Set();
    window.__landings = { matched: 0, spiral: 0, off: 0, worstGap: 0, fromMuzzle: 0, notFromMuzzle: 0 };
    const watch = () => {
      for (const f of hatch.flights.values()) if (!flights.has(f.id)) {
        flights.set(f.id, { to: [f.to.x, f.to.z] });
        if (f.dir) window.__landings.fromMuzzle++; else window.__landings.notFromMuzzle++;
      }
      for (const [jump, landed] of sim.jumps.landed) {
        if (seen.has(jump)) continue;
        const l = flights.get(jump), slot = landed ? sim.byId.get(landed) : undefined;
        if (!l || slot === undefined) continue;
        seen.add(jump);
        const gap = Math.hypot(sim.x[slot] - l.to[0], sim.z[slot] - l.to[1]);
        // On the spot, or (simulation.ts landJumps) on the nearest open ground of its spiral, 0.62·√k from the spot, when
        // someone has walked onto the spot meanwhile. The soldier may have stepped up to a frame's worth since landing.
        const k = Math.round((gap / 0.62) ** 2);
        if (gap < 0.2) window.__landings.matched++;
        else if (k >= 1 && Math.abs(gap - 0.62 * Math.sqrt(k)) < 0.2 && gap <= 6) window.__landings.spiral++;
        else window.__landings.off++;
        window.__landings.worstGap = Math.max(window.__landings.worstGap, gap);
      }
      if (!window.__stopLandings) requestAnimationFrame(watch);
    };
    watch();
  });
  // A held batch.
  const holdBefore = (await state(page)).jumps;
  b = await buzzerBox();
  await page.mouse.move(b.x, b.y); await page.mouse.down(); await page.waitForTimeout(1900);
  await page.screenshot({ path: `${out}/arms-stream-390x844.png` });
  await page.mouse.up();
  const batch = (await state(page)).jumps - holdBefore;
  check(batch >= 12, `a held LAUNCH sent a batch (${batch})`);
  // Every flight started at a muzzle and every landed soldier stood on their flight's spot as they landed.
  await page.waitForTimeout(3500);
  const landing = await page.evaluate(() => { window.__stopLandings = true; return window.__landings; });
  check(landing.notFromMuzzle === 0 && landing.fromMuzzle >= batch, `every jump of the batch left from a muzzle (${landing.fromMuzzle})`);
  console.log('landings', JSON.stringify(landing));
  check(landing.matched + landing.spiral >= batch && landing.off === 0, `each landed soldier appears on their flight's spot (${landing.matched}) or, the spot taken, on the simulation's nearest open ground (${landing.spiral}); worst ${landing.worstGap.toFixed(2)} m`);
  s = await state(page);
  check(s.field >= 15, `the batch fights in the same battle (field ${s.field})`);
  await page.screenshot({ path: `${out}/arms-landed-390x844.png` });
  await context.close();
}
{
  // Clearance at the cockpit's 9:16 design aspect and on a desktop window.
  for (const [w, h] of [[450, 800], [1280, 800]]) {
    const { context, page } = await mission(w, h);
    await raycasterIn(page);
    const c = await clearance(page);
    check(c.inside === 0, `${w}x${h}: no arm inside the cockpit (${JSON.stringify(c)})`);
    await page.screenshot({ path: `${out}/arms-idle-${w}x${h}.png` });
    await context.close();
  }
}
await browser.close();
console.log(failures.length ? `\n${failures.length} FAILED:\n${failures.join('\n')}` : '\nAll arm checks passed.');
process.exit(failures.length ? 1 : 0);
