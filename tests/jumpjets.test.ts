import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, WEAPON_ID } from '../src/config.ts';
import { JUMPJET_BIT, JUMPJET_COOLDOWN, JUMPJET_RANGE, JUMPJET_SLOT, defaultEquipment } from '../src/equipment.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { Terrain } from '../src/terrain.ts';

function run(sim: BattleSimulation, seconds: number) {
  for (let n = Math.round(seconds / CONFIG.step); n > 0; n--) sim.step();
}

test('Jumpjets are independently allocated and are equipment alongside a rifle', () => {
  const equipment = defaultEquipment();
  equipment[0].jumpjets = 50;
  const sim = new BattleSimulation(10, 47, CONFIG.capacity, undefined, undefined, undefined, equipment);
  const carriers = Array.from(sim.inventory.subarray(0, sim.used)).filter(mask => mask & JUMPJET_BIT);
  assert.deepEqual(carriers, Array(5).fill(JUMPJET_BIT | (1 << WEAPON_ID.rifle)));
  assert.ok(sim.weapon.subarray(0, sim.used).every(weapon => weapon === WEAPON_ID.rifle));
});

test('Jumpjets take a soldier over steep terrain, land at the higher surface and recharge', () => {
  const terrain = Terrain.flat();
  for (let row = 0; row <= terrain.rows; row++) for (let col = 0; col <= terrain.columns; col++) {
    const x = -terrain.halfWidth + col * terrain.dx;
    terrain.heights[row * (terrain.columns + 1) + col] = x > 0 ? 3 : 0;
  }
  terrain.rebuild();
  const sim = new BattleSimulation(0, 1, CONFIG.capacity, undefined, terrain);
  const id = sim.spawn(0, -5, 0)!, i = sim.byId.get(id)!;
  assert.ok(id && sim.spawn(1, 23, 0));
  sim.weaponsEnabled = false;
  sim.setInfantryController({ name: 'Cross ridge', decisionInterval: 1,
    decide: () => ({ moveTo: { x: 5, z: 0 }, aimAt: 0, fire: false }) }, 1);
  sim.queue({ type: 'upgrade', ids: [id], weapon: JUMPJET_SLOT });
  sim.step();
  assert.equal(sim.jumpjets.flying.size, 1);
  const recharge = sim.jumpjets.readyAt[i];
  assert.equal(recharge, sim.time + JUMPJET_COOLDOWN);
  run(sim, 0.4);
  assert.ok(sim.y[i] > 3 && !sim.grounded[i]);
  assert.ok(sim.smoke.cursor > 0);
  run(sim, 0.6);
  assert.equal(sim.grounded[i], 1);
  assert.ok(Math.abs(sim.x[i] - (-5 + JUMPJET_RANGE)) < 0.01);
  assert.equal(sim.y[i], 3);
  assert.equal(sim.jumpjets.tryJump(i, 15, 0, 10), false);
  sim.time = recharge;
  assert.equal(sim.jumpjets.tryJump(i, 15, 0, 10), true);
});
