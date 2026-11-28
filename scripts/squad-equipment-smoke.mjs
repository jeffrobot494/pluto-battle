import assert from 'node:assert/strict';
import { pinchHangar } from './squad-touch-helpers.mjs';

export async function exerciseSquadEquipment(page, viewport) {
  const button = name => page.getByRole('button', { name, exact: true });
  const settled = async () => {
    await page.waitForFunction(() => document.querySelector('.squad-hangar')?.getAttribute('aria-busy') === 'false');
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  };
  const owners = bit => page.evaluate(bit => window.__hangar.layout.formations.flatMap(f => f.slots).filter(s => s.soldier.inventory & bit).map(s => s.soldier.id), bit);
  const bounds = async () => {
    const check = await page.evaluate(() => ({ h: innerHeight, panel: document.querySelector('.hangar-controls').getBoundingClientRect().height,
      overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
      buttons: [...document.querySelectorAll('.hangar-controls button')].map(b => b.getBoundingClientRect().toJSON()) }));
    assert.ok(check.panel <= check.h / 4 && !check.overflow);
    for (const b of check.buttons) assert.ok(b.height >= 44 && b.bottom <= viewport.height + 1 && b.right <= viewport.width + 1);
  };
  const points = async indexes => page.evaluate(indexes => {
    const h = window.__hangar, r = document.querySelector('.hangar-stage canvas').getBoundingClientRect();
    return indexes.map(i => { const s = h.formation.slots[i], p = h.camera.position.clone().set(s.x, .75, s.z).project(h.camera);
      return { x: r.x + (p.x + 1) * r.width / 2, y: r.y + (1 - p.y) * r.height / 2 }; });
  }, indexes);
  const touch = viewport.width === 412 ? await page.context().newCDPSession(page) : undefined;
  const rectangle = async indexes => {
    await settled(); const p = await points(indexes);
    const start = { x: Math.min(...p.map(p => p.x)) - 5, y: Math.min(...p.map(p => p.y)) - 5 }, end = { x: Math.max(...p.map(p => p.x)) + 5, y: Math.max(...p.map(p => p.y)) + 5 };
    if (touch) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] });
      await page.locator('.hangar-selection-box:not([hidden])').waitFor();
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 5 });
      await page.locator('.hangar-selection-box:not([hidden])').waitFor(); await page.mouse.up();
    }
    await settled();
  };
  const selectCount = n => page.waitForFunction(n => window.__hangar.selected.size === n, n);
  const firstHalf = Array.from({ length: 10 }, (_, i) => i), secondHalf = firstHalf.map(i => i + 10);
  await button('Squads').click(); await page.waitForFunction(() => window.__hangar);
  await button('Equip').click(); await bounds(); await rectangle(firstHalf); await selectCount(10);
  await pinchHangar(page); await selectCount(10); await pinchHangar(page, false); await selectCount(10);
  await button('Choose equipment').click(); await bounds(); await button('Sniper rifle').click(); await bounds();
  await button('Give 10 · 300 cr').click(); await settled(); await selectCount(10);
  const snipers = await owners(1 << 2); assert.deepEqual(snipers, firstHalf.map(i => i + 1));
  await button('Back').click(); await button('More equipment').click(); await button('Jumpjets').click(); await bounds();
  await button('Give 10 · 250 cr').click(); await settled();
  assert.deepEqual(await owners(1 << 6), snipers, 'Switching equipment preserves the exact selected soldiers.');
  assert.equal(await page.evaluate(() => window.__hangar.scene.getObjectByName('Plutonian jumpjets').count), 10);
  await page.screenshot({ path: `artifacts/squad-equipment-${viewport.width}x${viewport.height}.png` });
  await button('Back').click(); await button('Back').click(); await button('Clear').click(); await rectangle(secondHalf); await selectCount(10);
  await button('Choose equipment').click(); await button('More equipment').click(); await button('Shotgun').click();
  await button('Give 10 · 200 cr').click(); await settled();
  assert.deepEqual(await owners(1 << 3), secondHalf.map(i => i + 1));
  await button('Select owners').click(); await selectCount(10);
  await button('Back').click(); await button('Back').click(); await button('All').click(); await selectCount(20);
  await button('Choose equipment').click(); await button('More equipment').click(); await button('Rocket launcher').click();
  await page.getByText('15 unfunded', { exact: true }).waitFor(); await bounds();
  await page.screenshot({ path: `artifacts/squad-equipment-shortfall-${viewport.width}x${viewport.height}.png` });
  await button('Give 5 · 225 cr').click(); await settled(); assert.equal((await owners(1 << 4)).length, 5);
  assert.ok(await button('Give 0 · 0 cr').isDisabled());
  await button('Remove 5').click(); await settled(); assert.equal((await owners(1 << 4)).length, 0);
  await button('Give 5 · 0 cr').click(); await settled(); assert.equal((await owners(1 << 4)).length, 5);
  await button('Select owners').click(); await selectCount(5);
  await button('Back').click(); await button('More equipment').click(); await button('Sniper rifle').click();
  await button('Select owners').click(); await selectCount(10); await button('Remove 10').click(); await settled();
  assert.equal((await owners(1 << 2)).length, 0);
  await button('Back').click(); await button('Back').click(); await button('Clear').click();
  const individual = (await points([19]))[0]; await page.mouse.click(individual.x, individual.y); await selectCount(1);
  await button('Clear').click(); await rectangle(secondHalf); await selectCount(10);
  await button('Choose equipment').click(); await button('Sniper rifle').click(); await button('Give 10 · 0 cr').click(); await settled();
  assert.deepEqual(await owners(1 << 2), secondHalf.map(i => i + 1));
  await button('Back').click(); await button('Done').click();
  await button('Duplicate').click(); await button('Duplicate · Free').click(); await settled();
  assert.ok(await page.evaluate(() => window.__hangar.formation.slots.every(s => s.soldier.inventory === 1)), 'Unaffordable duplication copies headcount without extra equipment.');
  await button('Equip').click(); await selectCount(0); await button('Done').click();
  await button('Back').click(); await button('Squads').click(); await page.waitForFunction(() => window.__hangar);
  assert.deepEqual(await owners(1 << 2), secondHalf.map(i => i + 1), 'Purchased inventories survive leaving and reopening.');
  await button('Back').click(); await touch?.detach();
}
