import { readSetting, writeSetting } from './settings-store.ts';

/** Invert look (bridge Settings): dragging or moving the mouse up looks up instead of down. Saved with the player's settings. */
export const INVERT_LOOK_KEY = 'pluto-battle-invert-look-v1';
export const invertLook = () => readSetting(INVERT_LOOK_KEY) === 'true';
export function setInvertLook(on: boolean) {
  try { writeSetting(INVERT_LOOK_KEY, String(on)); } catch { /* Session-only preference. */ }
}
