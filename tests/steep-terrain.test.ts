import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SLOPE, STEEP_SLOPE, Terrain } from '../src/terrain.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { ControllerRouter, type InfantryController } from '../src/ai/intent.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';

/** Flat for x < 0, then a uniform rise of `grade` per unit of x. */
function ramp(grade: number) {
  const terrain = Terrain.flat(12, 12), stride = terrain.columns + 1;
  for (let r = 0; r <= terrain.rows; r++) for (let c = 0; c <= terrain.columns; c++)
    terrain.heights[r * stride + c] = Math.max(0, -terrain.halfWidth + c * terrain.dx) * grade;
  terrain.rebuild();
  return terrain;
}

test('steep terrain lies between STEEP_SLOPE and MAX_SLOPE: walkable, and walls only beyond it', () => {
  assert.ok(STEEP_SLOPE < MAX_SLOPE && MAX_SLOPE < Math.tan(Math.PI / 2 - 1e-3));
  const gentle = ramp(0.8), steep = ramp(1.5), wall = ramp(2);
  assert.equal(gentle.isSteep(4, 0), false); assert.equal(steep.isSteep(-4, 0), false); assert.equal(steep.isSteep(4, 0), true);
  assert.equal(steep.canStand(4, 0, 0.29), true);
  assert.equal(steep.canTraverse(-2, 0, 6, 0, 0.29), true, 'soldiers can climb steep terrain');
  assert.equal(wall.canStand(4, 0, 0.29), false);
  assert.equal(wall.canTraverse(-2, 0, 6, 0, 0.29), false);
});

test('soldiers walk steep terrain at steepSpeed of their normal speed', () => {
  // Walk along the slope's contour (z), so height never changes and only the steep-terrain slowdown applies.
  const walked = (grade: number, steepSpeed: number) => {
    const sim = new BattleSimulation(0, 1, undefined, { ...DEFAULT_TUNING, steepSpeed }, ramp(grade));
    const a = sim.byId.get(sim.spawn(0, 4, -8)!)!; sim.spawn(1, -10, 10);
    const walk: InfantryController = { name: 'walk', decisionInterval: 1, decide: () => ({ moveTo: { x: 4, z: 9 }, aimAt: 0, fire: false }) };
    sim.weaponsEnabled = false; sim.setInfantryController(new ControllerRouter(walk, [0]), 0);
    for (let n = 0; n < 60; n++) sim.step();
    return sim.z[a] + 8;
  };
  const flat = walked(0, 0.5), steep = walked(1.5, 0.5), quarter = walked(1.5, 0.25);
  assert.ok(flat > 1, `flat walk ${flat}`);
  assert.ok(Math.abs(steep / flat - 0.5) < 0.02, `steep ${steep} vs flat ${flat}`);
  assert.ok(Math.abs(quarter / flat - 0.25) < 0.02, `quarter ${quarter} vs flat ${flat}`);
});
