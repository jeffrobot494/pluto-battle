// Shared helpers for the cockpit (hatch deployment) browser checks: open a live campaign mission in the cockpit through
// the plain button frontend (?frontend=buttons), and send true multi-pointer touch sequences through CDP.
// HATCH_ORIGIN picks the dev server (default http://127.0.0.1:5287). `ramp: true` adds the dev ?ramp override, for builds
// where LOOP_PRESENTATION.hatchCampaign is still off.

export const origin = process.env.HATCH_ORIGIN ?? 'http://127.0.0.1:5287';

/**
 * A fresh page on a live mission in the cockpit, waiting until the battle reports ready (the black curtain is gone).
 * `query` adds URL parameters; `before(page)` runs before navigation (route stubs, init scripts).
 */
export async function openCockpit(browser, { width = 390, height = 844, scale = 1, ramp = false, query = '', before, failures = [], ready = true, storage, commands = [] } = {}) {
  const touch = width < 600;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: scale });
  const page = await context.newPage();
  page.on('pageerror', error => failures.push(`page error: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') console.log('console:', message.text()); });
  if (storage) await page.addInitScript(entries => { for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value); }, storage);
  await before?.(page);
  await page.goto(`${origin}/?frontend=buttons${ramp ? '&ramp' : ''}${query ? `&${query}` : ''}`);
  await page.waitForFunction(() => !document.querySelector('#boot'), null, { timeout: 90000 });
  // Dev console commands on the home screen (dev server only), e.g. 'complete epsilon' to unlock its reward.
  if (commands.length) await page.locator('[data-dev-console]').waitFor({ state: 'attached', timeout: 30000 });
  for (const command of commands) {
    const input = page.locator('.pdc-row input');
    for (let tries = 0; tries < 5 && !(await input.isVisible()); tries++) { await page.keyboard.press('Backquote'); await page.waitForTimeout(200); }
    await input.fill(command); await input.press('Enter');
    await page.waitForTimeout(400);
    await input.press('Escape');
  }
  await page.locator('[data-destination="campaign"]').first().click({ timeout: 30000 });
  await page.locator('[data-campaign]:not([disabled])').first().click();
  await page.locator('[data-mission][data-mode="live"]:not([disabled])').first().click();
  await page.waitForFunction(() => window.__mission, null, { timeout: 60000 });
  if (ready) await page.waitForFunction(() => window.__mission?.hatch?.ready, null, { timeout: 60000 });
  return { context, page };
}

/** A canvas point (client px) that picks landing ground through the glazing, searching rows nearest `fromY` first. */
export const groundPoint = (page, fromY = 420, xs = [150, 190, 110, 230, 80, 260, 300]) => page.evaluate(({ fromY, xs }) => {
  const { renderer, sim, hatch } = window.__mission, r = renderer.webgl.domElement.getBoundingClientRect();
  const rows = []; for (let y = 120; y < r.height - 60; y += 16) rows.push(y);
  rows.sort((a, b) => Math.abs(a - fromY) - Math.abs(b - fromY));
  for (const y of rows) for (const x of xs) {
    if (x >= r.width || hatch.scene.covers(x, y, r.width, r.height) || hatch.scene.pickArm?.(x, y, r.width, r.height) !== undefined || hatch.blocks?.(r.left + x, r.top + y)) continue;
    const p = renderer.pickGround(r.left + x, r.top + y, sim);
    if (p && !hatch.targetIssue(p)) return { x: r.left + x, y: r.top + y };
  }
  return null;
}, { fromY, xs });

/** Touch input through CDP (Input.dispatchTouchEvent): real multi-pointer sequences, one move per animation frame. */
export async function touchDriver(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(p => ({ x: p.x, y: p.y, id: p.id, radiusX: 4, radiusY: 4, force: 1 })) });
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  return {
    start: points => send('touchStart', points),
    move: points => send('touchMove', points),
    end: points => send('touchEnd', points),
    cancel: () => send('touchCancel', []),
    frame,
    /** Moves `points` (by id) from their start to their end over `frames` frames, each point linearly. */
    async glide(from, to, frames) {
      for (let n = 1; n <= frames; n++) {
        const t = n / frames;
        await send('touchMove', from.map((p, i) => ({ id: p.id, x: p.x + (to[i].x - p.x) * t, y: p.y + (to[i].y - p.y) * t })));
        await frame();
      }
    },
    async tap(x, y) { await send('touchStart', [{ id: 9, x, y }]); await frame(); await send('touchEnd', []); await frame(); },
  };
}

/**
 * Starts a per-frame trace in the page: after each battlefield draw, the landing X's drawn centre is compared with an
 * independent projection of the stored world anchor through the camera that drew the frame; target writes and accepted
 * ground taps are counted. Read it with `readTrace(page)`.
 */
export const startTrace = page => page.evaluate(() => {
  const m = window.__mission, renderer = m.renderer, hatch = m.hatch, canvas = renderer.webgl.domElement;
  const V = renderer.camera.position.constructor;
  const trace = window.__xtrace = { frames: [], pointers: [], writes: 0, taps: 0, last: null };
  const mark = document.querySelector('[data-hatch-target]');
  const anchor = () => hatch.target ?? hatch.anchor ?? null;
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) canvas.addEventListener(type, e => trace.pointers.push({ type, id: e.pointerId, t: performance.now() }), { capture: true });
  const tap = hatch.tap.bind(hatch);
  hatch.tap = (...args) => { trace.taps++; return tap(...args); };
  const update = renderer.update.bind(renderer);
  renderer.update = (...args) => {
    update(...args);
    // The camera now holds the pose this frame was drawn with.
    const a = anchor(), rect = canvas.getBoundingClientRect();
    let projected = null;
    if (a) {
      const v = new V(a.x, a.y, a.z).project(renderer.camera);
      if (v.z <= 1) projected = { x: (v.x + 1) / 2 * rect.width, y: (1 - v.y) / 2 * rect.height };
    }
    // The X's own placement happens in the same animation-frame callback: read it once that callback has returned.
    queueMicrotask(() => {
      const key = a ? `${a.x},${a.y},${a.z}` : null;
      if (key !== trace.last) { if (trace.last !== null || key !== null) trace.writes++; trace.last = key; }
      let drawn = null;
      if (mark && !mark.hidden) { const r = mark.getBoundingClientRect(); drawn = { x: r.left + r.width / 2 - rect.left, y: r.top + r.height / 2 - rect.top }; }
      trace.frames.push({ t: performance.now(), anchor: a && { ...a }, projected, drawn, error: projected && drawn ? Math.hypot(projected.x - drawn.x, projected.y - drawn.y) : null });
    });
  };
});

export const readTrace = page => page.evaluate(() => {
  const t = window.__xtrace; const out = { frames: t.frames, pointers: t.pointers, writes: t.writes, taps: t.taps };
  t.frames = []; t.pointers = []; t.writes = 0; t.taps = 0;
  return out;
});
