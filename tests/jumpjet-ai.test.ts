import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JUMPJET_BIT } from '../src/equipment.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { ScenarioRun, type Scenario } from '../src/ai/scenario.ts';
import { parseModel, withSkills, type WeightFile, type SkillFile } from '../src/ai/model.ts';
import { ModelController } from '../src/ai/model-controller.ts';

const base = JSON.parse(readFileSync('ai/weights/v4.json', 'utf8')) as WeightFile;
// A fixture network exercises the optional capability; experimental shipping weights stay in artifacts/.
const skill = {
  "format": "pluto-soldier-skill",
  "version": 1,
  "name": "jumpjet-positioning",
  "weapon": "jumpjets",
  "features": [
    {
      "name": "kindJump",
      "scale": 1,
      "clamp": [
        0,
        1
      ]
    },
    {
      "name": "trainedJumpjets",
      "scale": 1,
      "clamp": [
        0,
        1
      ]
    },
    {
      "name": "jumpEscapeGain",
      "scale": 1,
      "clamp": [
        0,
        3
      ]
    },
    {
      "name": "jumpShotGain",
      "scale": 1,
      "clamp": [
        0,
        1
      ]
    },
    {
      "name": "jumpRouteSaved",
      "scale": 4,
      "clamp": [
        0,
        1
      ]
    },
    {
      "name": "exposureDest",
      "scale": 1,
      "clamp": [
        0,
        3
      ]
    },
    {
      "name": "closingThreat",
      "scale": 1,
      "clamp": [
        0,
        3
      ]
    },
    {
      "name": "hp",
      "scale": 100,
      "clamp": [
        0,
        1
      ]
    }
  ],
  "hidden": {
    "units": [
      {
        "name": "spend",
        "bias": 0,
        "weights": {
          "kindJump": 1
        }
      },
      {
        "name": "escape",
        "bias": 0,
        "weights": {
          "jumpEscapeGain": 1,
          "hp": -1
        }
      },
      {
        "name": "angle",
        "bias": 0,
        "weights": {
          "jumpShotGain": 1
        }
      },
      {
        "name": "shortcut",
        "bias": 0,
        "weights": {
          "jumpRouteSaved": 1
        }
      },
      {
        "name": "landingRisk",
        "bias": -6,
        "weights": {
          "kindJump": 6,
          "exposureDest": 1,
          "closingThreat": 1
        }
      }
    ]
  },
  "output": {
    "kill": {
      "spend": -0.7,
      "escape": 1.8,
      "angle": 1.5,
      "shortcut": 1.8,
      "landingRisk": -2.5
    }
  }
} as SkillFile;
const trainedModel = () => new ModelController(parseModel(withSkills(base, [skill])));
const scenario = (name: string): Scenario => JSON.parse(readFileSync(`ai/scenarios/jumpjet-${name}.json`, 'utf8'));

for (const name of ['escape', 'angle', 'shortcut', 'save', 'trap']) test(`tactical Jumpjets: ${name}, including actual jump counts and deterministic execution`, () => {
  const runs = [0, 1].map(() => new ScenarioRun(scenario(name), {}, { model: trainedModel() }));
  const cards = runs.map(run => run.run());
  assert.ok(cards[0].checks.every(c => c.status === 'pass'), JSON.stringify(cards[0].checks));
  assert.equal(cards[0].digest, cards[1].digest);
  const jumps = runs[0].log.filter(e => e.kind === 'jumped');
  assert.equal(jumps.length, name === 'save' || name === 'trap' ? 0 : 1);
});

test('loading the skill leaves untrained jumpjet carriers byte-identical', () => {
  const s = scenario('shortcut');
  s.soldiers[0].skills = [];
  const a = new ScenarioRun(s, {}, { model: new ModelController(parseModel(base)) });
  const b = new ScenarioRun(s, {}, { model: trainedModel() });
  assert.equal(a.run().digest, b.run().digest);
  assert.deepEqual(a.log, b.log);
});

function field(jump?: boolean) {
  const sim = new BattleSimulation(0);
  const id = sim.spawn(0, -8, 0)!;
  sim.spawn(1, 20, 0);
  const slot = sim.byId.get(id)!;
  sim.inventory[slot] |= JUMPJET_BIT;
  sim.weaponsEnabled = false;
  sim.setInfantryController({ name: 'test', decisionInterval: 60,
    decide: () => ({ moveTo: { x: 2, z: 0 }, aimAt: 0, fire: false, ...(jump === undefined ? {} : { jump }) }) }, 1);
  return { sim, slot };
}

test('walk intent preserves a ready cooldown; omitted jump retains automatic hopping', () => {
  const walk = field(false), automatic = field();
  walk.sim.step(); automatic.sim.step();
  assert.equal(walk.sim.jumpjets.flying.size, 0);
  assert.equal(walk.sim.jumpjets.readyAt[walk.slot], 0);
  assert.equal(automatic.sim.jumpjets.flying.size, 1);
});

test('jump planning is pure and invalid landings never spend the cooldown', () => {
  const { sim, slot } = field(true);
  const plan = sim.jumpjets.plan(slot, 1, 0);
  assert.ok(plan);
  assert.equal(sim.jumpjets.readyAt[slot], 0);
  assert.equal(sim.jumpjets.flying.size, 0);
  assert.equal(sim.jumpjets.start(slot, Infinity, 0), false);
  assert.equal(sim.jumpjets.start(slot, 30, 0), false);
  assert.equal(sim.jumpjets.readyAt[slot], 0);
  sim.spawn(0, 1, 0);
  assert.equal(sim.jumpjets.start(slot, 1, 0), false);
  assert.equal(sim.jumpjets.readyAt[slot], 0);
});


test('a landing occupied after planning cancels the jump and requests a new decision', () => {
  const { sim, slot } = field(true);
  assert.ok(sim.jumpjets.plan(slot, 2, 0));
  sim.spawn(0, 2, 0);
  sim.step();
  assert.equal(sim.jumpjets.flying.size, 0);
  assert.equal(sim.jumpjets.readyAt[slot], 0);
  assert.equal(sim.intents.redecide[slot], 1);
  assert.equal(sim.x[slot], -8);
});
