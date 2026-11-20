const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(`${__dirname}/model.js`, 'utf8'), context);
const M = context.HangarModel;

test('partial purchase equips exactly 38 of 50 and retains the requested target', () => {
  const state = M.seed(), q = state.squads[0];
  const result = M.purchase(state, q, () => .5);
  assert.equal(result.bought, 38); assert.equal(result.missing, 12);
  assert.equal(state.credits, 0); assert.equal(q.plan.sniper, 100);
  assert.equal(M.summary(state, q)[0].owned, 38);
  assert.equal(M.purchase(state, q).spent, 0);
});
test('top-up fills only missing items and adding five soldiers requires only five more', () => {
  const state = M.seed(), q = state.squads[0]; M.purchase(state, q);
  state.credits += 5000;
  assert.equal(M.purchase(state, q).spent, 2400);
  q.members.push(75, 76, 77, 78, 79);
  assert.equal(M.summary(state, q)[0].missing, 5);
  assert.equal(M.purchase(state, q).spent, 1000);
  assert.equal(M.summary(state, q)[0].owned, 55);
});
test('lowering targets keeps owned gear and removing a member carries their gear', () => {
  const state = M.seed(), q = state.squads[0]; state.credits = 10000; M.purchase(state, q);
  q.plan.sniper = 20;
  assert.equal(M.summary(state, q)[0].owned, 50);
  assert.equal(M.purchase(state, q).spent, 0);
  const removed = q.members.pop();
  assert.equal(state.soldiers.find(s => s.id === removed).gear.sniper, true);
  assert.equal(M.summary(state, q)[0].owned, 49);
});
test('independent equipment targets overlap, use deterministic budget priority, never overspend', () => {
  const state = M.seed(), q = state.squads[0];
  q.plan = { sniper: 10, rocket: 10, jumpjet: 100 }; state.credits = 1750;
  const result = M.purchase(state, q);
  assert.equal(result.spent, 1750); assert.equal(state.credits, 0);
  const rows = M.summary(state, q);
  assert.equal(rows[0].owned, 5); assert.equal(rows[1].owned, 5); assert.equal(rows[2].owned, 1);
});
