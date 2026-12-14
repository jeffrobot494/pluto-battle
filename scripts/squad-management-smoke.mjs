import assert from 'node:assert/strict';
import { pinchHangar, recruitRectangle } from './squad-touch-helpers.mjs';

export async function exerciseSquadManagement(page, viewport) {
  const button = name => page.getByRole('button', { name, exact: true });
  const settled = async () => {
    await page.waitForFunction(() => document.querySelector('.squad-hangar')?.getAttribute('aria-busy') === 'false');
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  };
  const state = () => page.evaluate(() => window.__hangar.layout.formations.map(f => ({ id: f.id, name: f.name, members: f.slots.map(s => s.soldier.id), leader: f.slots.find(s => s.leader)?.soldier.id })));
  const tap = async (formation, index = 0) => {
    await settled();
    const point = await page.evaluate(({ formation, index }) => {
      const h = window.__hangar, f = h.layout.formations.find(f => f.id === formation);
      const s = f.slots[index], p = h.camera.position.clone().set(s.x, .75, s.z).project(h.camera);
      const r = document.querySelector('.hangar-stage canvas').getBoundingClientRect();
      return { x: r.x + (p.x + 1) * r.width / 2, y: r.y + (1 - p.y) * r.height / 2, id: s.soldier.id };
    }, { formation, index });
    await page.mouse.click(point.x, point.y); await settled(); return point.id;
  };
  const bounds = async () => {
    const result = await page.evaluate(() => {
      const panel = document.querySelector('.hangar-controls').getBoundingClientRect();
      return { height: panel.height, panelTop: panel.top, screen: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
        buttons: [...document.querySelectorAll('.hangar-controls button,.hangar-corner')].map(b => b.getBoundingClientRect().toJSON()),
        back: document.querySelector('.hangar-back').getBoundingClientRect().toJSON(), plus: document.querySelector('.hangar-new').getBoundingClientRect().toJSON(),
        audio: document.querySelector('.game-audio-floating')?.getBoundingClientRect().toJSON() };
    });
    assert.ok(result.height <= result.screen / 4 && !result.overflow);
    for (const b of result.buttons) assert.ok(b.height >= 44 && b.top >= 0 && b.bottom <= viewport.height + 1 && b.left >= 0 && b.right <= viewport.width + 1);
    assert.ok(result.back.top < 30 && result.back.left < 30 && result.plus.right > viewport.width - 30);
    assert.ok(result.plus.bottom <= result.panelTop && result.panelTop - result.plus.bottom <= 12, 'The plus button sits just above the bottom panel.');
    const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
    if (result.audio) assert.ok(apart(result.audio, result.plus) && apart(result.audio, result.back) && result.audio.right > viewport.width - 30 && result.audio.top < 30,
      'The audio controls sit in the top right corner, clear of the corner buttons.');
  };
  await button('Hangar').click(); await page.waitForFunction(() => window.__hangar);
  await button('New squad').click(); await settled();
  assert.equal((await state()).length, 2, 'An empty draft reserves space before leader selection.');
  assert.ok(await button('Done').isDisabled());
  await bounds();
  const leader = await tap('unassigned');
  const beforePinch = await state();
  await pinchHangar(page); await pinchHangar(page, false);
  assert.deepEqual(await state(), beforePinch, 'Pinching during recruitment must not add soldiers.');
  assert.equal(await button('Add 5').count(), 0);
  await recruitRectangle(page, Array.from({ length: 3 }, (_, row) => Array.from({ length: 5 }, (_, col) => row * 10 + col)).flat()); await settled();
  for (let i = 0; i < 4; i++) await tap('unassigned');
  await button('Done').click(); await settled();
  let groups = await state(), source = groups.find(f => f.id !== 'unassigned');
  assert.equal(source.members.length, 20); assert.equal(source.leader, leader);
  assert.equal(await page.evaluate(() => window.__hangar.formation.id), source.id);
  await bounds();
  await page.screenshot({ path: `artifacts/squad-management-${viewport.width}x${viewport.height}.png` });
  assert.deepEqual(await page.locator('.hangar-controls button').allInnerTexts(), ['Equip', 'Manage']);
  // The squad's name label (with its pencil) opens renaming, with the name field focused.
  await page.locator('.hangar-formation-label:not([hidden])', { hasText: source.name }).click(); await bounds();
  assert.ok(await page.locator('.hangar-formation-label .hangar-label-pencil').count() > 0);
  assert.ok(await page.getByRole('textbox', { name: 'Squad name' }).evaluate(input => input === document.activeElement));
  await page.getByRole('textbox', { name: 'Squad name' }).fill('Red squad');
  await button('Save').click(); await settled();
  assert.match(await page.locator('.hangar-current').innerText(), /^Red squad/);
  for (let i = 0; i < 4; i++) {
    await button('Manage').click(); await button('Duplicate').click(); await bounds(); await button('Duplicate · 0 cr').click(); await settled();
    assert.equal(await page.evaluate(() => window.__hangar.formation.slots.length), 20);
  }
  assert.equal((await state()).filter(f => f.id !== 'unassigned').length, 5);
  assert.ok(await button('New squad').isDisabled());
  await button('Manage').click(); await button('Duplicate').click(); assert.ok(await button('Duplicate · 0 cr').isDisabled()); await button('Cancel').click();
  const selectedSquad = await page.evaluate(() => window.__hangar.formation.id);
  await button('Leader').click();
  const newLeader = await tap(selectedSquad, 1);
  assert.equal((await state()).find(f => f.id === selectedSquad).leader, newLeader);
  await button('Remove').click(); await bounds();
  await button('All').click(); await button('Clear').click();
  await tap(selectedSquad, 0); await tap(selectedSquad, 1);
  await button('Remove 2').click(); await settled();
  assert.equal(await page.evaluate(() => window.__hangar.formation.id), selectedSquad, 'Camera tracks the squad when size sorting moves it.');
  assert.equal((await state()).find(f => f.id === selectedSquad).members.length, 18);
  await button('Done').click();
  await button('New squad').click(); await settled(); await button('Back').click(); await settled();
  assert.equal((await state()).filter(f => f.id !== 'unassigned').length, 5);
  await button('New squad').click(); await settled(); await tap('unassigned'); await button('Back').click(); await settled();
  assert.equal((await state()).find(f => f.id === 'unassigned').members.length, 2);
  await page.evaluate(id => window.__hangar.focusId(id), selectedSquad); await settled();
  await button('Manage').click(); await button('Add').click(); await settled(); await recruitRectangle(page, [0, 1]); await settled();
  assert.equal(await button('Add 5').count(), 0); await button('Done').click(); await settled();
  assert.equal((await state()).find(f => f.id === selectedSquad).members.length, 20);
  await button('Manage').click(); await button('Remove').click(); await button('All').click(); await button('Remove 20').click(); await settled();
  assert.ok(!(await state()).some(f => f.id === selectedSquad));
  const remaining = (await state()).find(f => f.id !== 'unassigned');
  await page.evaluate(id => window.__hangar.focusId(id), remaining.id); await settled();
  await button('Manage').click(); await button('Delete').click(); await bounds(); await button('Delete squad').click(); await settled();
  groups = await state();
  assert.equal(groups.find(f => f.id === 'unassigned').members.length, 40);
  assert.equal(new Set(groups.flatMap(f => f.members)).size, 100);
  assert.equal(groups.flatMap(f => f.members).length, 100);
  await button('Back').click(); await button('Hangar').click(); await page.waitForFunction(() => window.__hangar);
  assert.equal((await state()).filter(f => f.id !== 'unassigned').length, 3, 'Roster edits survive leaving and reopening the screen.');
  await button('Back').click();
  if (viewport.width === 412) {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await button('Hangar').click(); await page.waitForFunction(() => window.__hangar);
    await page.waitForFunction(() => !window.__hangar.motion && window.__hangar.lastTime === 0);
    await button('New squad').click();
    await page.waitForFunction(() => !!window.__hangar.motion);
    const moved = await page.evaluate(() => {
      const h = window.__hangar;
      return h.layout.formations.flatMap(f => f.slots).some(s => {
        const from = h.motion.from.get(s.soldier.id); return from && Math.hypot(from.x - s.x, from.z - s.z) > .1;
      });
    });
    assert.ok(moved, 'Soldiers spread out to reserve room for the new squad.');
    await page.waitForFunction(() => !window.__hangar.motion && window.__hangar.lastTime === 0);
    const recruit = await tap('unassigned');
    await page.waitForFunction(() => !!window.__hangar.motion);
    assert.ok(await page.evaluate(id => {
      const h = window.__hangar, target = h.layout.formations.flatMap(f => f.slots).find(s => s.soldier.id === id), from = h.motion.from.get(id);
      return Math.hypot(target.x - from.x, target.z - from.z) > 1;
    }, recruit), 'The leader moves from Unassigned into the new formation.');
    await page.waitForFunction(() => !window.__hangar.motion && window.__hangar.lastTime === 0);
    await button('Back').click(); await settled(); await button('Back').click();
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
}
