import { finishVolley } from './flight-helper.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera } from 'three';
import { SOUND_EFFECTS, synthesizeEffect, synthesizeMusic } from '../src/audio.ts';
import { SNIPER_SHOT_SECONDS, synthesizeSniperShot } from '../src/audio-synthesis.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { BattleListener, CombatPockets, vocalLimit } from '../src/battle-acoustics.ts';
import { BATTLE_CAMERA_FOV } from '../src/config.ts';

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
  assert.equal(sim.events.cursor, 3);
  assert.deepEqual(sim.events.kind.slice(0, 3), ['shot', 'impact', 'hit']);
  assert.deepEqual(Array.from(sim.events.team.slice(0, 3)), [0, 1, 1]);
  assert.deepEqual(Array.from(sim.events.soldier.slice(0, 3)), [pluto, sectoid, sectoid]);
  for (const [i, kind] of ['muzzle', 'contact'].entries()) for (const axis of ['x', 'y', 'z'] as const)
    assert.equal(sim.events[axis][i], sim.shots[axis][i], kind + ' ' + axis);
  assert.equal(sim.events.z[2], Math.fround(sim.z[sim.byId.get(sectoid)!]), 'vocal is at the soldier');
  sim.damage(pluto, 1); sim.damage(pluto, 1000); sim.damage(sectoid, 1000);
  const end = sim.events.cursor; sim.damage(pluto, 1000); sim.damage(sectoid, 1000);
  assert.equal(sim.events.cursor, end);
  assert.deepEqual(sim.events.kind.slice(3, end), ['impact', 'hit', 'death', 'death']);
  assert.deepEqual(Array.from(sim.events.team.slice(3, end)), [0, 0, 0, 1]);
});

test('saturating the sound event buffer does not change combat damage or deaths', () => {
  const sim = new BattleSimulation(1), id = sim.id[0];
  for (let n = 0; n < sim.events.capacity * 3; n++) sim.events.emit('shot', 0, sim.time, 0, 0, 0);
  sim.damage(id, 20); assert.equal(sim.hp[0], 80);
  sim.damage(id, 1000); assert.equal(sim.hp[0], 0); assert.equal(sim.alive[0], 0);
  assert.equal(sim.events.kind[(sim.events.cursor - 1) % sim.events.capacity], 'death');
});

test('a blast emits its own origin even when it hits nothing', () => {
  const sim = new BattleSimulation(0);
  sim.spawn(0, 0, 12); sim.spawn(1, 0, -12);
  sim.queue({ type: 'explode', x: 4, y: 2, z: 3, radius: 1, damage: 35, impulse: 0 });
  sim.step();
  assert.equal(sim.events.cursor, 1);
  assert.equal(sim.events.kind[0], 'explosion');
  assert.deepEqual([sim.events.x[0], sim.events.y[0], sim.events.z[0]], [4, 2, 3]);
});

test('camera altitude and FOV-only zoom affect gain and stereo follows the camera', () => {
  const camera = new PerspectiveCamera(BATTLE_CAMERA_FOV, 1, 0.1, 350);
  const listener = new BattleListener();
  const at = (height: number, z: number) => {
    camera.position.set(0, height, z);
    camera.lookAt(0, 0, 0);
    listener.update(camera, BATTLE_CAMERA_FOV);
  };
  at(54, 25);
  const far = listener.gain(0, 0, 0, 32);
  at(9, 25);
  const close = listener.gain(0, 0, 0, 32);
  assert.ok(close > 2 * far);
  assert.ok(listener.gain(0, 0, 0, 68) > close, 'explosions carry further');
  assert.ok(listener.pan(12, 0, 0) > 0 && listener.pan(-12, 0, 0) < 0);
  assert.ok(!listener.visible(30, 0, 0) && listener.gain(30, 0, 0, 32) > 0);
  camera.fov = 24; camera.updateProjectionMatrix(); listener.update(camera, BATTLE_CAMERA_FOV);
  assert.ok(listener.gain(0, 0, 0, 32) > close);
  at(9, -25);
  assert.ok(listener.pan(12, 0, 0) < 0);
  assert.deepEqual([5, 30, 300].map(vocalLimit), [2, 3, 4]);
});

test('sustained activity creates two local pockets that trade prominence and decay', () => {
  const camera = new PerspectiveCamera(BATTLE_CAMERA_FOV, 1, 0.1, 350);
  const listener = new BattleListener(), pockets = new CombatPockets();
  const at = (x: number) => {
    camera.position.set(x, 9, 6); camera.lookAt(x, 0, 0); listener.update(camera, BATTLE_CAMERA_FOV);
  };
  at(-20);
  for (let i = 0; i < 300; i++) pockets.add(-20, 0, 0, 1);
  assert.deepEqual(pockets.update(0, listener), []);
  const sparse = new CombatPockets();
  for (let second = 0; second < 12; second++) {
    sparse.add(-20, 0, 0, 1.9);
    assert.deepEqual(sparse.update(second, listener), []);
  }
  for (let tick = 1; tick <= 12; tick++) {
    pockets.add(-20, 0, 0, 2); pockets.add(20, 0, 0, 2);
    pockets.update(tick / 10, listener);
  }
  const nearLeft = pockets.update(1.2, listener);
  assert.equal(nearLeft.length, 2);
  assert.equal(nearLeft[0].point.x, -20);
  at(20);
  assert.equal(pockets.update(1.2, listener)[0].point.x, 20);
  assert.deepEqual(pockets.update(12, listener), []);
});
