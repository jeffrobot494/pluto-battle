export async function pinchHangar(page, out = true) {
  const box = await page.locator('.hangar-stage canvas').boundingBox();
  const session = await page.context().newCDPSession(page);
  const center = { x: box.x + box.width / 2, y: box.y + box.height * .6 };
  const start = box.width * (out ? .3 : .1), end = box.width * (out ? .1 : .3);
  const points = spread => [{ id: 1, x: center.x - spread, y: center.y }, { id: 2, x: center.x + spread, y: center.y }];
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(start) });
    for (let i = 1; i <= 6; i++) await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(start + (end - start) * i / 6) });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(mode => window.__hangar.viewMode === mode, out ? 'army' : 'squad');
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  } finally { await session.detach(); }
}

export async function recruitRectangle(page, indexes) {
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const points = await page.evaluate(indexes => {
    const h = window.__hangar, f = h.layout.formations.find(f => f.id === 'unassigned');
    const r = document.querySelector('.hangar-stage canvas').getBoundingClientRect();
    return indexes.map(i => { const s = f.slots[i], p = h.camera.position.clone().set(s.x, .75, s.z).project(h.camera);
      return { x: r.x + (p.x + 1) * r.width / 2, y: r.y + (1 - p.y) * r.height / 2 }; });
  }, indexes);
  const from = { x: Math.min(...points.map(p => p.x)) - 5, y: Math.min(...points.map(p => p.y)) - 5 };
  const to = { x: Math.max(...points.map(p => p.x)) + 5, y: Math.max(...points.map(p => p.y)) + 5 };
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] });
    await page.locator('.hangar-selection-box:not([hidden])').waitFor();
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(() => document.querySelector('.squad-hangar')?.getAttribute('aria-busy') === 'false');
  } finally { await session.detach(); }
}
