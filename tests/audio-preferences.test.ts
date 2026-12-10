import test from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO_MUTE_KEY, AUDIO_VOLUMES_KEY, AudioPreferences } from '../src/audio-preferences.ts';
import { installSettingsStore } from '../src/settings-store.ts';

test('saved music changes preserve effect volumes and global mute across preference reloads', () => {
  const writes: Record<string, string> = {};
  installSettingsStore({ [AUDIO_VOLUMES_KEY]: '{"laser":17,"music":37}', [AUDIO_MUTE_KEY]: 'false' }, (key, value) => { writes[key] = value; });
  const preferences = new AudioPreferences(); preferences.load();
  preferences.setVolume('music', 43); preferences.setMuted(true);
  assert.equal(JSON.parse(writes[AUDIO_VOLUMES_KEY]).laser, 17);
  assert.equal(writes[AUDIO_MUTE_KEY], 'true');
  const reloaded = new AudioPreferences(); reloaded.load();
  assert.equal(reloaded.getVolume('music'), 43);
  assert.equal(reloaded.getVolume('laser'), 17);
  assert.equal(reloaded.muted, true);
});

test('invalid settings are bounded or ignored, and corrupt levels do not lose saved mute', () => {
  installSettingsStore({ [AUDIO_VOLUMES_KEY]: '{"laser":-20,"music":150,"sectoidHit":"loud"}', [AUDIO_MUTE_KEY]: 'false' }, () => {});
  const preferences = new AudioPreferences(); preferences.load();
  assert.equal(preferences.getVolume('laser'), 0);
  assert.equal(preferences.getVolume('music'), 100);
  assert.equal(preferences.getVolume('sectoidHit'), 55);
  preferences.setVolume('music', NaN); assert.equal(preferences.getVolume('music'), 100);
  installSettingsStore({ [AUDIO_VOLUMES_KEY]: 'broken JSON', [AUDIO_MUTE_KEY]: 'true' }, () => {});
  const corrupt = new AudioPreferences(); corrupt.load();
  assert.equal(corrupt.getVolume('music'), 50);
  assert.equal(corrupt.muted, true);
});
