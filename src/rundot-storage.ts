import { CONTROL_STYLE_KEYS } from './game-settings.ts';
import { installSettingsStore } from './settings-store.ts';
import { AUDIO_MUTE_KEY } from './audio-preferences.ts';
import { HINTS_SEEN_KEY } from './hints.ts';
import { PURCHASE_KEYS } from './credit-shop.ts';
import { INVERT_LOOK_KEY } from './look-preferences.ts';

/** Keys of the player settings persisted in RUN app storage. */
export const SETTINGS_KEYS = ['pluto-battle-tuning-v1', 'pluto-battle-equipment-v1', 'pluto-battle.sound-volumes.v1', AUDIO_MUTE_KEY, 'pluto-battle-soldiers-v1', 'pluto-battle-soldier-ai-v1', HINTS_SEEN_KEY, PURCHASE_KEYS, INVERT_LOOK_KEY, ...Object.values(CONTROL_STYLE_KEYS)] as const;

if (window.parent === window) {
  try {
    const storage = window.localStorage; // @rundot-ignore-storage Standalone adapter only.
    installSettingsStore(Object.fromEntries(SETTINGS_KEYS.map(key => [key, storage.getItem(key)])), (key, value) => storage.setItem(key, value));
  }
  catch (error) { console.warn('Browser settings unavailable', error); }
} else {
  try {
    const { default: api } = await import('@series-inc/rundot-game-sdk/api');
    const loadAll = Promise.all(SETTINGS_KEYS.map(async key => [key, await api.appStorage.getItem(key)] as const));
    const entries = await Promise.race([loadAll, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))]);
    installSettingsStore(Object.fromEntries(entries), (key, value) => {
      api.appStorage.setItem(key, value).catch(error => console.warn(`Setting ${key} not saved`, error));
    });
  } catch (error) { console.warn('Saved settings unavailable; using defaults', error); }
}
