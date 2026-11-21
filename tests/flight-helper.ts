import assert from 'node:assert/strict';
import type { BattleSimulation } from '../src/simulation.ts';
/** Isolate one volley in geometry fixtures: no new firing or deliberate infantry movement while it travels. */
export function finishVolley(sim: BattleSimulation) {
  const enabled = sim.weaponsEnabled, speed = sim.tuning.speed;
  sim.weaponsEnabled = false; sim.tuning.speed = 0;
  for (let n = 0; n < 180 && sim.projectiles.count; n++) sim.step();
  sim.weaponsEnabled = enabled; sim.tuning.speed = speed;
  assert.equal(sim.projectiles.count, 0, 'volley must hit or expire within its finite lifetime');
}
