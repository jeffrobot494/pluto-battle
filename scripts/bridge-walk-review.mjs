// First-person bridge review (first-person-bridge-spec.md): plays the C&C room as the Plutonian soldier with real touch
// gestures (one-finger swipes look, pinches walk, taps pick) on phone viewports, asserts the rules along the way and
// saves the review frames: the dive's last frames, the arrival, looking up and down, standing against the table, a wall
// and a patrol, all four workstations, the preview card, mid-jump, mission select and control coming back. On a
// desktop viewport (mouse, no touch) it plays the room with WASD and the mouse.
// Starts its own dev server. Run from the repo root: node scripts/bridge-walk-review.mjs [outDir]
// (default artifacts/pluto-loop/bridge-walk). BRIDGE_WALK_SIZES=390x844,320x568,844x390 picks the viewports.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';

const out = process.argv[2] ?? 'artifacts/pluto-loop/bridge-walk';
const EPSILON = '3771915158-661579380-3118479143-1294242304';
mkdirSync(out, { recursive: true });
const server = await createServer({ server: { host: '127.0.0.1', port: 5393, strictPort: false }, logLevel: 'error' });
await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await launchBattleBrowser();
const errors = [];
const sizes = (process.env.BRIDGE_WALK_SIZES ?? '390x844,320x568,844x390').split(',').map(s => { const [width, height] = s.split('x').map(Number); return { width, height }; });

async function open(viewport, { reducedMotion = 'no-preference', catalog = 'epsilon-two-site', desktop = false } = {}) {
  const context = await browser.newContext({ viewport, hasTouch: !desktop, isMobile: !desktop, reducedMotion });
  const page = await context.newPage();
  const tag = `${viewport.width}x${viewport.height}${reducedMotion === 'reduce' ? '-reduced' : ''}${desktop ? '-desktop' : ''}`;
  page.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${tag}: ${m.text()}`); });
  await page.goto(`${origin}/?frontend=ship${catalog ? `&catalog=${catalog}` : ''}`);
  await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 60000 });
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp, tag };
}

/** Touch through the browser's real input pipeline (pointer events with pointerType touch). */
function fingers(cdp) {
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(p => ({ x: p.x, y: p.y, id: p.id, radiusX: 4, radiusY: 4, force: 1 })) });
  const frame = () => new Promise(resolve => setTimeout(resolve, 16));
  return {
    async swipe(from, to, steps = 12) {
      await send('touchStart', [{ ...from, id: 1 }]);
      for (let i = 1; i <= steps; i++) { await send('touchMove', [{ x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps, id: 1 }]); await frame(); }
      await send('touchEnd', []);
    },
    /** Two fingers about `centre`, spread from d0 to d1 px; `keepOne` lifts only the second finger, then moves the first. */
    async pinch(centre, d0, d1, { steps = 12, keepOne = false } = {}) {
      const at = d => [{ x: centre.x - d / 2, y: centre.y, id: 1 }, { x: centre.x + d / 2, y: centre.y, id: 2 }];
      await send('touchStart', [at(d0)[0]]); await send('touchStart', at(d0));
      for (let i = 1; i <= steps; i++) { await send('touchMove', at(d0 + (d1 - d0) * i / steps)); await frame(); }
      if (keepOne) {
        const [first] = at(d1);
        await send('touchEnd', [first]);
        for (let i = 1; i <= 8; i++) { await send('touchMove', [{ ...first, x: first.x + i * 15 }]); await frame(); }
      }
      await send('touchEnd', []);
    },
    async tap(p) { await send('touchStart', [{ ...p, id: 1 }]); await frame(); await send('touchEnd', []); },
  };
}

const player = page => page.evaluate(() => window.__menu.player);
const pose = page => page.evaluate(() => window.__menu.cameraPose);
const frames = (page, n = 3) => page.evaluate(n => new Promise(resolve => { const step = k => k ? requestAnimationFrame(() => step(k - 1)) : resolve(); step(n); }), n);
const still = async page => { await page.waitForFunction(() => !window.__menu.player.walking && !window.__menu.player.easing && !window.__menu.map.travelling); await frames(page, 2); };
const near = (a, b, eps = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) <= eps);
function samePose(a, b, what) {
  assert.ok(near(a.position, b.position) && near(a.quaternion, b.quaternion), `${what}: the camera is exactly where it was (${JSON.stringify(a)} vs ${JSON.stringify(b)})`);
}
async function place(page, p) { await page.evaluate(p => window.__menu.setPlayer(p), p); await frames(page); }

try {
  for (const viewport of sizes) {
    const { context, page, cdp, tag } = await open(viewport);
    const shot = name => page.screenshot({ path: `${out}/${tag}-${name}.png` });
    const touch = fingers(cdp);
    const mid = { x: viewport.width / 2, y: viewport.height * 0.55 };
    const full = tag === '390x844';

    // --- Arrival: the dive's last frames (the soldier visible, then gone) ---
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    if (full) {
      await page.waitForFunction(() => window.__menu.room.key === 'command-control', null, { timeout: 30000 });
      for (const p of [0.8, 0.9, 0.95, 0.97, 0.985, 0.995]) {
        await page.evaluate(p => window.__menu.holdDive(p), p); await frames(page, 4);
        const me = await player(page), at = await page.evaluate(() => window.__menu.playerScreen);
        const framed = me.bodyVisible && [at.head, at.feet].some(([x, y, z]) => Math.abs(x) <= 1 && Math.abs(y) <= 1 && z < 1);
        console.log(`dive ${p}: body ${me.bodyVisible ? 'shown' : 'hidden'}, head at NDC ${at.head.map(n => n.toFixed(2)).join(', ')}${framed ? ' (in frame)' : ''}`);
        await shot(`01-dive-${String(p).replace('0.', '')}${me.bodyVisible ? '-soldier' : ''}`);
      }
      assert.equal((await page.evaluate(() => { window.__menu.holdDive(0.8); return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(window.__menu.player.bodyVisible)))); })), true, 'the soldier is there as the camera comes in');
      await page.evaluate(() => window.__menu.holdDive(null));
    }
    await page.waitForFunction(() => window.__menu.map.ready && window.__menu.player.control, null, { timeout: 30000 });
    const arrived = await player(page);
    assert.equal(arrived.bodyVisible, false, 'the body is gone once the player has control');
    assert.ok(Math.abs(arrived.eye - 1.91) < 1e-6 && arrived.x === 0 && Math.abs(arrived.z - 19.81) < 1e-6, 'arrival: on the dais at the spawn');
    const camArrived = await pose(page);
    assert.ok(Math.abs(camArrived.modelPosition[1] - (22.7 + 1.91)) < 1e-3, 'the camera is at the eyes, 1.91 m up');
    await page.waitForTimeout(1500);
    samePose(await pose(page), camArrived, 'idle on arrival: no drift');
    await shot('02-arrival');

    // --- Look: swipes turn the head, never the body ---
    await touch.swipe({ x: mid.x, y: viewport.height * 0.3 }, { x: mid.x, y: viewport.height * 0.75 });
    await frames(page);
    let me = await player(page);
    assert.ok(me.pitch > arrived.pitch + 0.3 && me.x === arrived.x && me.z === arrived.z, 'a drag down looks up, without moving');
    await shot('03-look-up');
    await touch.swipe({ x: mid.x, y: viewport.height * 0.85 }, { x: mid.x, y: viewport.height * 0.15 });
    await touch.swipe({ x: mid.x, y: viewport.height * 0.85 }, { x: mid.x, y: viewport.height * 0.5 });
    await frames(page);
    me = await player(page);
    assert.ok(me.pitch < -0.5, 'a drag up looks down');
    await shot('04-look-down');
    await touch.swipe({ x: viewport.width * 0.8, y: mid.y }, { x: viewport.width * 0.3, y: mid.y });
    await frames(page);
    assert.ok((await player(page)).yaw < -0.3, 'a drag left turns right (towards -X)');

    // --- Walk: a pinch out walks forward along the floor, down the dais steps, at any pitch ---
    await place(page, { x: 0, z: 19.81, yaw: 0, pitch: 1.2 }); // looking at the ceiling
    await touch.pinch(mid, 80, 160); await still(page);
    me = await player(page);
    assert.ok(Math.abs(me.z - 21.25) < 0.05 && me.ground === 0 && Math.abs(me.eye - 1.23) < 1e-6, `looking up, a doubling pinch walks forward down the steps and stops at the table (${me.z})`);
    await place(page, { pitch: 0 }); await shot('05-against-table');
    await touch.pinch(mid, 160, 80); await still(page);
    me = await player(page);
    assert.ok(Math.abs(me.z - 18.25) > 0 && me.ground > 0.6, `a pinch in walks back up onto the dais (${me.z}, ${me.ground})`);

    // A pinch whose second finger lifts first: the remaining finger does nothing.
    const before = await player(page);
    await touch.pinch(mid, 120, 120, { steps: 2, keepOne: true }); await still(page);
    assert.deepEqual(await player(page), before, 'the finger left over from a pinch neither looks nor walks');

    // Walls slide; a huge pinch never passes through anything.
    await place(page, { x: 8, z: 25.5, yaw: Math.PI / 4, pitch: 0 });
    await touch.pinch(mid, 40, 320); await still(page);
    me = await player(page);
    assert.ok(me.x <= 10.1 - 0.41 + 1e-3 && me.z > 26, `slid along the starboard wall (${me.x.toFixed(2)}, ${me.z.toFixed(2)})`);
    await place(page, { x: 8.6, z: 20.5, yaw: Math.PI / 2, pitch: -0.1 });
    await touch.pinch(mid, 40, 320); await still(page);
    await place(page, { pitch: -0.15 }); await shot('06-against-wall');
    // A patrol: stand on the starboard-side route and face down it; the patrol stops short instead of walking through.
    // (Placing him is a teleport that ignores the patrols, so wait until none is near the spot.)
    await page.waitForFunction(() => window.__menu.patrols.every(p => Math.hypot(p.x - 6.0, p.z - 25.2) > 1.5), null, { timeout: 30000 });
    await place(page, { x: 6.0, z: 25.2, yaw: Math.PI, pitch: -0.1 });
    await page.waitForTimeout(6000);
    const patrols = await page.evaluate(() => window.__menu.patrols);
    me = await player(page);
    for (const p of patrols) assert.ok(Math.hypot(p.x - me.x, p.z - me.z) >= 0.82 - 0.02, `a patrol stops short of the player (${JSON.stringify(p)})`);
    await shot('07-patrol');

    // --- Workstations: tap each where it is on screen; the walk ends facing its screen, locked until Back ---
    for (const [id, heading, yaw] of [['armory', 'Armory', 0.35], ['settings', 'Settings', 1.25], ['income', 'Income', -1.25], ['hangar', 'Hangar', -0.35]]) {
      await place(page, { x: 0, z: 21.0, yaw, pitch: -0.12 });
      const button = await page.locator(`[data-station="${id}"]`).boundingBox();
      assert.ok(button && button.x > 0 && button.x + button.width < viewport.width, `${id} is on screen`);
      await touch.tap({ x: button.x + button.width / 2, y: button.y + button.height / 2 });
      if (id === 'hangar') {
        await page.getByRole('region', { name: 'Hangar', exact: true }).waitFor({ timeout: 15000 });
        await page.getByRole('button', { name: 'Back' }).first().click();
        await page.locator('.bridge-stations:not([hidden])').waitFor({ timeout: 15000 });
        await page.waitForTimeout(800);
        me = await player(page);
        assert.ok(Math.abs(me.z - 26.54) < 1e-6 && Math.abs(Math.abs(me.x) - 3.75) > 1, 'back from the Hangar, standing at its workstation');
        await shot(`08-workstation-${id}-back`);
        continue;
      }
      await page.getByRole('heading', { name: heading }).waitFor({ timeout: 10000 });
      await still(page);
      const at = await player(page);
      assert.equal(at.control, false, `${id}: locked while its menu is open`);
      await shot(`08-workstation-${id}`);
      const held = await pose(page);
      await page.keyboard.press('Escape');
      await page.locator('.bridge-stations:not([hidden])').waitFor();
      await frames(page);
      assert.ok((await player(page)).control, `${id}: Back returns control at the workstation`);
      samePose(await pose(page), held, `${id}: Back leaves the player standing there`);
    }

    // --- A planet's preview card: nothing moves; Cancel returns control exactly where it was ---
    await place(page, { x: 0, z: 19.81, yaw: 0, pitch: 0.095 });
    const epsilon = (await page.evaluate(() => window.__menu.mapTargets())).find(t => t.id === EPSILON);
    const atTable = await pose(page);
    await touch.tap({ x: epsilon.x, y: epsilon.y });
    await page.locator('.bridge-card [data-travel]').waitFor({ timeout: 5000 });
    await page.waitForTimeout(400);
    samePose(await pose(page), atTable, 'the preview card opens without moving the camera');
    assert.equal((await player(page)).control, false, 'locked while the card is up');
    await touch.swipe({ x: viewport.width * 0.8, y: viewport.height * 0.2 }, { x: viewport.width * 0.2, y: viewport.height * 0.25 });
    await touch.pinch({ x: mid.x, y: viewport.height * 0.2 }, 60, 200);
    const pluto = (await page.evaluate(() => window.__menu.mapTargets())).find(t => t.id === 'pluto');
    if (pluto?.visible) await touch.tap({ x: pluto.x, y: pluto.y });
    await frames(page, 10);
    samePose(await pose(page), atTable, 'locked: swipes and pinches do nothing');
    assert.ok(await page.locator(`.bridge-card[aria-label]`).count(), 'a tap on another planet does not switch the card');
    await shot('09-preview-card');
    await page.locator('.bridge-card [data-close-card]').last().click();
    await frames(page, 4);
    samePose(await pose(page), atTable, 'Cancel: the camera is exactly where it was');
    assert.ok((await player(page)).control, 'Cancel returns control');
    await touch.swipe({ x: viewport.width * 0.6, y: mid.y }, { x: viewport.width * 0.4, y: mid.y }); await frames(page);
    assert.ok(!near((await pose(page)).quaternion, atTable.quaternion), 'after Cancel, a swipe looks again');
    await shot('10-control-after-cancel');

    // --- Attack: the jump plays where the player stands; mission select; back out to the same view ---
    await place(page, { x: 0, z: 19.81, yaw: 0, pitch: 0.095 });
    const beforeJump = await pose(page);
    const e2 = (await page.evaluate(() => window.__menu.mapTargets())).find(t => t.id === EPSILON);
    await touch.tap({ x: e2.x, y: e2.y });
    await page.locator('.bridge-card [data-travel]').click();
    await page.waitForFunction(() => window.__menu.map.travelling);
    await page.waitForTimeout(1500); await shot('11-mid-jump');
    await page.locator('.bridge-label[data-map-kind="site"]').first().waitFor({ timeout: 20000 });
    await still(page); await page.waitForTimeout(800);
    samePose(await pose(page), beforeJump, 'after the jump the camera is exactly where it was (no shake or FOV left)');
    assert.equal(await page.evaluate(() => window.__menu.cameraFov), 70, 'the FOV kick is gone');
    assert.equal((await player(page)).control, false, 'mission select is locked');
    await shot('12-mission-select');
    // Locked, but the globe still turns under a drag that starts on it.
    const g = await page.evaluate(() => window.__menu.globeScreen());
    const globeBefore = await page.evaluate(() => window.__menu.map.pose);
    await touch.swipe({ x: g.x - g.radius * 0.5, y: g.y }, { x: g.x + g.radius * 0.5, y: g.y }, 6);
    await page.waitForTimeout(300);
    assert.notDeepEqual(await page.evaluate(() => window.__menu.map.pose), globeBefore, 'a drag on the globe turns it');
    samePose(await pose(page), beforeJump, 'a drag on the globe does not look');
    for (let i = 0; i < 4 && !(await page.evaluate(() => window.__menu.player.control)); i++) { await page.getByRole('button', { name: 'Back' }).first().click(); await page.waitForTimeout(500); }
    await frames(page, 4);
    assert.ok((await player(page)).control, 'backing all the way out returns control');
    samePose(await pose(page), beforeJump, 'backed out of mission select: the camera is exactly where it was');

    // --- Leaving: Back walks to the spawn and dives out; the soldier reappears ---
    if (full) {
      await place(page, { x: -5, z: 24, yaw: 1, pitch: 0 });
      await page.getByRole('button', { name: 'Back' }).first().click();
      await page.waitForFunction(() => window.__menu.dive.goal === 0 && window.__menu.dive.key, null, { timeout: 5000 });
      me = await player(page);
      assert.ok(me.x === 0 && Math.abs(me.z - 19.81) < 1e-6, 'walked back to the spawn before diving out');
      await page.evaluate(() => window.__menu.holdDive(0.9)); await frames(page, 4);
      assert.equal((await player(page)).bodyVisible, true, 'the soldier reappears as the camera pulls out');
      await shot('13-leaving');
      await page.evaluate(() => window.__menu.holdDive(null));
      await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 15000 });
      await page.getByRole('button', { name: 'Start', exact: true }).click();
      await page.waitForFunction(() => window.__menu.player.control, null, { timeout: 30000 });
      me = await player(page);
      assert.ok(me.x === 0 && Math.abs(me.z - 19.81) < 1e-6, 'the next Start begins at the spawn');
    }
    await context.close();
  }
  // --- Reduced motion: workstation walks are cuts, the jump is a fade, still from where the player stands ---
  {
    const viewport = { width: 390, height: 844 };
    const { context, page, cdp, tag } = await open(viewport, { reducedMotion: 'reduce' });
    const touch = fingers(cdp);
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.waitForFunction(() => window.__menu.player.control, null, { timeout: 30000 });
    await page.screenshot({ path: `${out}/${tag}-01-arrival.png` });
    await page.locator('[data-station="settings"]').press('Enter');
    await page.getByRole('heading', { name: 'Settings' }).waitFor();
    const me = await player(page);
    assert.ok(Math.abs(me.x - 7.39) < 1e-6, 'reduced motion: the walk to a workstation is a cut');
    await page.screenshot({ path: `${out}/${tag}-02-settings.png` });
    await page.keyboard.press('Escape');
    await page.locator('.bridge-stations:not([hidden])').waitFor();
    await place(page, { x: 0, z: 19.81, yaw: 0, pitch: 0.095 });
    const before = await pose(page);
    const e = (await page.evaluate(() => window.__menu.mapTargets())).find(t => t.id === EPSILON);
    await touch.tap({ x: e.x, y: e.y });
    await page.locator('.bridge-card [data-travel]').click();
    await page.waitForTimeout(250); await page.screenshot({ path: `${out}/${tag}-03-jump.png` });
    await page.locator('.bridge-label[data-map-kind="site"]').first().waitFor({ timeout: 10000 });
    await still(page);
    samePose(await pose(page), before, 'reduced motion: the jump leaves the camera where it was');
    await page.screenshot({ path: `${out}/${tag}-04-mission-select.png` });
    await context.close();
  }
  // --- Desktop: W/S walk, A/D strafe (arrows too), the mouse drags to look and clicks to pick; the wheel does nothing ---
  {
    const viewport = { width: 1280, height: 800 };
    const { context, page, tag } = await open(viewport, { desktop: true });
    const shot = name => page.screenshot({ path: `${out}/${tag}-${name}.png` });
    const hold = async (key, ms) => { await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key); await still(page); };
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.waitForFunction(() => window.__menu.map.ready && window.__menu.player.control, null, { timeout: 30000 });
    await shot('01-arrival');
    await place(page, { x: -6, z: 21, yaw: 0, pitch: 0 });
    let me = await player(page);
    await hold('w', 400);
    let now = await player(page);
    assert.ok(now.z > me.z + 0.6 && Math.abs(now.x - me.x) < 0.4 * (now.z - me.z), `W walks forward (${me.x}, ${me.z} -> ${now.x}, ${now.z})`);
    await hold('s', 200);
    me = now; now = await player(page);
    assert.ok(now.z < me.z - 0.3, 'S walks back');
    await hold('d', 300);
    me = now; now = await player(page);
    assert.ok(now.x < me.x - 0.4 && Math.abs(now.z - me.z) < 0.4 * (me.x - now.x) && now.yaw === me.yaw, 'D strafes right (-X at yaw 0) without turning');
    await hold('ArrowLeft', 300);
    me = now; now = await player(page);
    assert.ok(now.x > me.x + 0.4, 'the left arrow strafes left');
    await page.mouse.wheel(0, -600); await frames(page, 10);
    assert.deepEqual(await player(page), now, 'the wheel does nothing in the room');
    // The mouse: a drag looks; the view turns as with a finger.
    await page.mouse.move(800, 400); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(800 - i * 30, 400);
    await page.mouse.up(); await frames(page);
    me = now; now = await player(page);
    assert.ok(now.yaw < me.yaw - 0.3 && now.x === me.x && now.z === me.z, 'a mouse drag left turns right, without moving');
    // Holding W after turning walks the new way.
    await hold('KeyW', 300);
    me = now; now = await player(page);
    assert.ok(Math.hypot(now.x - me.x, now.z - me.z) > 0.4 && Math.sign(now.x - me.x) === Math.sign(Math.sin(me.yaw)), 'W follows where he looks');
    await shot('02-walked');
    // A key held when a menu takes control stops him at once, and keys do nothing while he is locked.
    await place(page, { x: 0, z: 19.81, yaw: 0, pitch: 0.095 });
    await page.keyboard.down('w');
    await page.waitForTimeout(150);
    const e = (await page.evaluate(() => window.__menu.mapTargets())).find(t => t.id === EPSILON); // where it is now he's moving
    await page.mouse.click(e.x, e.y);
    await page.locator('.bridge-card [data-travel]').waitFor({ timeout: 5000 });
    await page.keyboard.up('w');
    await still(page);
    const locked = await pose(page);
    assert.equal((await player(page)).control, false, 'locked while the card is up');
    await hold('w', 300); await hold('d', 300);
    samePose(await pose(page), locked, 'locked: keys do nothing');
    await shot('03-preview-card');
    await page.locator('.bridge-card [data-close-card]').last().click();
    await frames(page, 4);
    samePose(await pose(page), locked, 'Cancel: the camera is exactly where it was');
    me = await player(page);
    await hold('w', 200);
    assert.ok((await player(page)).z > me.z + 0.2, 'after Cancel, W walks again');
    // A workstation (its keyboard button): he walks there; keys are locked inside it.
    await page.locator('[data-station="settings"]').press('Enter');
    await page.getByRole('heading', { name: 'Settings' }).waitFor();
    await still(page);
    const inStation = await pose(page);
    await hold('a', 300);
    samePose(await pose(page), inStation, 'keys do nothing at a workstation');
    // Invert look: a toggle in Settings; once on, dragging up looks up.
    const invert = page.getByRole('button', { name: /Invert look/ });
    assert.equal(await invert.getAttribute('aria-pressed'), 'false', 'invert look starts off');
    await invert.click();
    assert.equal(await invert.getAttribute('aria-pressed'), 'true', 'invert look turns on');
    assert.equal(await invert.textContent(), 'Invert look: On');
    await shot('04-settings-invert-look');
    await page.keyboard.press('Escape');
    await page.locator('.bridge-stations:not([hidden])').waitFor();
    await frames(page, 4);
    me = await player(page);
    await hold('s', 200);
    assert.ok(Math.hypot((await player(page)).x - me.x, (await player(page)).z - me.z) > 0.2, 'after Back, keys walk again');
    const dragUp = async () => {
      await place(page, { x: -6, z: 21, yaw: 0, pitch: 0 });
      await page.mouse.move(640, 500); await page.mouse.down();
      for (let i = 1; i <= 10; i++) await page.mouse.move(640, 500 - i * 15);
      await page.mouse.up(); await frames(page);
      return (await player(page)).pitch;
    };
    assert.ok(await dragUp() > 0.2, 'inverted: a mouse drag up looks up');
    await page.locator('[data-station="settings"]').press('Enter');
    await invert.click();
    assert.equal(await invert.getAttribute('aria-pressed'), 'false', 'invert look turns off');
    await page.keyboard.press('Escape');
    await page.locator('.bridge-stations:not([hidden])').waitFor();
    await frames(page, 4);
    assert.ok(await dragUp() < -0.2, 'not inverted: a mouse drag up looks down');
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
  const real = errors.filter(text => !/AudioContext/.test(text));
  console.log(real.length ? `Errors:\n${real.join('\n')}` : 'No page errors.');
  if (real.length) process.exitCode = 1;
}
