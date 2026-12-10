import { finishVolley } from './flight-helper.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SOUND_EFFECTS, synthesizeEffect, synthesizeMusic } from '../src/audio.ts';
import { SNIPER_SHOT_SECONDS, synthesizeSniperShot } from '../src/audio-synthesis.ts';
import { BattleSimulation } from '../src/simulation.ts';

test('every effect and the music produce distinct, finite audio with headroom and click-free ends', () => {
  const signatures = new Set<string>();
  for (const rate of [22050, 44100, 48000]) for (const effect of SOUND_EFFECTS) {
    const samples = synthesizeEffect(effect.id, rate);
    assert.equal(samples.length, Math.ceil(effect.duration * rate));
    let peak = 0, energy = 0;
    for (const value of samples) {
      assert.ok(Number.isFinite(value)); peak = Math.max(peak, Math.abs(value)); energy += value * value;
    }
    assert.ok(peak > 0.69 && peak < 0.71);
    assert.ok(energy / samples.length > 0.001, effect.id);
    assert.equal(Math.abs(samples[0]), 0); assert.ok(Math.abs(samples.at(-1)!) < 0.001);
    if (rate === 44100) signatures.add(Array.from(samples.slice(100, 108)).join(','));
  }
  assert.equal(signatures.size, SOUND_EFFECTS.length);
});

test('the sniper report is a short, click-free kinetic shot distinct from the laser, with headroom for volleys', () => {
  for (const rate of [22050, 44100, 48000]) {
    const samples = synthesizeSniperShot(rate), laser = synthesizeEffect('laser', rate);
    assert.equal(samples.length, Math.ceil(SNIPER_SHOT_SECONDS * rate));
    let peak = 0, early = 0, late = 0;
    samples.forEach((value, i) => {
      assert.ok(Number.isFinite(value)); peak = Math.max(peak, Math.abs(value));
      if (i < rate * 0.06) early += value * value; else late += value * value;
    });
    assert.ok(peak > 0.69 && peak < 0.71);
    assert.ok(early > late, 'most energy lands in the first 60 ms: a quick decay');
    assert.equal(Math.abs(samples[0]), 0); assert.ok(Math.abs(samples.at(-1)!) < 0.001);
    assert.notDeepEqual(Array.from(samples.slice(100, 108)), Array.from(laser.slice(100, 108)));
  }
});

test('both end-of-battle themes are finite, clean at the ends and distinct', () => {
  const victory = synthesizeMusic('victory', 44100), defeat = synthesizeMusic('defeat', 44100);
  for (const samples of [victory, defeat]) {
    let peak = 0;
    for (const value of samples) { assert.ok(Number.isFinite(value)); peak = Math.max(peak, Math.abs(value)); }
    assert.ok(peak > 0.69 && peak < 0.71);
    assert.equal(samples[0], 0); assert.ok(Math.abs(samples.at(-1)!) < 0.001);
  }
  assert.ok(defeat.length > victory.length);
});

test('combat emits firing and the victim team for hits and deaths without duplicate death cries', () => {
  const sim = new BattleSimulation(0);
  const pluto = sim.spawn(0, 0, 2)!, sectoid = sim.spawn(1, 0, -2)!;
  sim.target[sim.byId.get(pluto)!] = sectoid;
  sim.nextFire[sim.byId.get(pluto)!] = 0;
  sim.nextFire[sim.byId.get(sectoid)!] = 100;
  sim.step();
  assert.equal(sim.events.cursor, 1, 'launch sound precedes impact sound');
  finishVolley(sim);
  assert.equal(sim.events.cursor, 2);
  assert.deepEqual(sim.events.kind.slice(0, 2), ['shot', 'hit']);
  assert.deepEqual(Array.from(sim.events.team.slice(0, 2)), [0, 1]);
  sim.damage(pluto, 1); sim.damage(pluto, 1000); sim.damage(sectoid, 1000);
  const end = sim.events.cursor; sim.damage(pluto, 1000); sim.damage(sectoid, 1000);
  assert.equal(sim.events.cursor, end);
  assert.deepEqual(sim.events.kind.slice(2, end), ['hit', 'death', 'death']);
  assert.deepEqual(Array.from(sim.events.team.slice(2, end)), [0, 0, 1]);
});

test('saturating the sound event buffer does not change combat damage or deaths', () => {
  const sim = new BattleSimulation(1), id = sim.id[0];
  for (let n = 0; n < sim.events.capacity * 3; n++) sim.events.emit('shot', 0, 0, sim.time);
  sim.damage(id, 20); assert.equal(sim.hp[0], 80);
  sim.damage(id, 1000); assert.equal(sim.hp[0], 0); assert.equal(sim.alive[0], 0);
  assert.equal(sim.events.kind[(sim.events.cursor - 1) % sim.events.capacity], 'death');
});
