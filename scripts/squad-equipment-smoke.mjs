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
  const credits = () => page.locator('[data-wallet]').innerText();
  const tile = id => page.locator(`[data-action="item-${id}"]`);
  const tapSoldier = async index => { await settled(); const p = (await points([index]))[0]; await page.mouse.click(p.x, p.y); await settled(); };
  // Purchase feedback floats up from the credits and removes itself; record each one as it appears.
  const floats = () => page.evaluate(() => window.__walletFloats);
  const firstHalf = Array.from({ length: 10 }, (_, i) => i), secondHalf = firstHalf.map(i => i + 10), everyone = [...firstHalf, ...secondHalf];
  await button('Squads').click(); await page.waitForFunction(() => window.__hangar);
  await page.evaluate(() => { window.__walletFloats = []; new MutationObserver(records => records.forEach(r => r.addedNodes.forEach(n =>
    n.classList?.contains('hangar-wallet-float') && window.__walletFloats.push(n.textContent)))).observe(document.querySelector('.hangar-heading'), { childList: true }); });
  assert.deepEqual(await page.locator('.hangar-controls button').allInnerTexts(), ['Equip', 'Manage'], 'A squad\'s bar offers Equip and Manage only.');
  await button('Equip').click(); await bounds();
  assert.equal(await page.locator('.hangar-item').count(), 4, 'Every unlocked item gets a tile.');
  assert.equal(await page.locator('.hangar-current').innerText(), 'Equip · choose equipment');
  await tile('sniper').click(); assert.equal(await tile('sniper').getAttribute('aria-pressed'), 'true');
  await rectangle(firstHalf);
  const snipers = await owners(1 << 2); assert.deepEqual(snipers, firstHalf.map(i => i + 1));
  assert.equal(await credits(), '700 cr'); assert.deepEqual(await floats(), ['−300 cr']);
  assert.equal(await tile('sniper').getAttribute('aria-pressed'), 'true', 'The held item stays highlighted after a purchase.');
  await pinchHangar(page); await pinchHangar(page, false);
  assert.deepEqual(await owners(1 << 2), snipers, 'Pinching while holding an item buys nothing.');
  await tile('jumpjets').click();
  assert.equal(await tile('sniper').getAttribute('aria-pressed'), 'false'); assert.equal(await tile('jumpjets').getAttribute('aria-pressed'), 'true');
  await rectangle(firstHalf); await bounds();
  assert.deepEqual(await owners(1 << 6), snipers, 'Boxing the same soldiers equips exactly them.');
  assert.equal(await page.evaluate(() => window.__hangar.scene.getObjectByName('Plutonian jumpjets').count), 10);
  assert.equal(await credits(), '450 cr');
  await page.screenshot({ path: `artifacts/squad-equipment-${viewport.width}x${viewport.height}.png` });
  await tile('shotgun').click(); await rectangle(secondHalf);
  assert.deepEqual(await owners(1 << 3), secondHalf.map(i => i + 1)); assert.equal(await credits(), '250 cr');
  await tile('rocket').click(); await rectangle(everyone);
  assert.equal((await owners(1 << 4)).length, 5, 'Only what the credits cover is bought.');
  assert.equal(await credits(), '25 cr'); assert.equal((await floats()).at(-1), '−225 cr · 15 short');
  await page.screenshot({ path: `artifacts/squad-equipment-shortfall-${viewport.width}x${viewport.height}.png` });
  await rectangle(everyone);
  assert.equal((await owners(1 << 4)).length, 5); assert.equal((await floats()).at(-1), 'Not enough credits');
  const rocketeer = (await page.evaluate(() => window.__hangar.formation.slots.findIndex(s => s.soldier.inventory & (1 << 4))));
  await tapSoldier(rocketeer);
  assert.equal((await owners(1 << 4)).length, 4, 'Tapping an equipped soldier takes the item off.');
  assert.match(await tile('rocket').innerText(), /1 in stock/);
  const unarmed = (await page.evaluate(() => window.__hangar.formation.slots.findIndex(s => !(s.soldier.inventory & (1 << 4)))));
  await tapSoldier(unarmed);
  assert.equal((await owners(1 << 4)).length, 5); assert.equal(await credits(), '25 cr'); assert.equal((await floats()).at(-1), 'From stock');
  await tile('rocket').click(); assert.equal(await tile('rocket').getAttribute('aria-pressed'), 'false', 'Tapping the held item puts it down.');
  const before = await owners(1 << 4); await tapSoldier(unarmed === 0 ? 1 : 0);
  assert.deepEqual(await owners(1 << 4), before, 'With nothing held, tapping soldiers changes nothing.');
  await page.getByRole('button', { name: 'Back to squad', exact: true }).click();
  await button('Manage').click(); await button('Duplicate').click(); await button('Duplicate · Free').click(); await settled();
  assert.ok(await page.evaluate(() => window.__hangar.formation.slots.every(s => s.soldier.inventory === 1)), 'Unaffordable duplication copies headcount without extra equipment.');
  await button('Equip').click(); await page.waitForFunction(() => window.__hangar.selected.size === 0);
  await page.getByRole('button', { name: 'Back to squad', exact: true }).click();
  await button('Back').click(); await button('Squads').click(); await page.waitForFunction(() => window.__hangar);
  assert.deepEqual(await owners(1 << 2), snipers, 'Purchased inventories survive leaving and reopening.');
  await button('Back').click(); await touch?.detach();
}
