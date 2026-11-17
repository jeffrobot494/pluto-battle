import { SOUND_EFFECTS, type SoundId } from './audio-synthesis.ts';
import { readSetting, writeSetting } from './settings-store.ts';

export const AUDIO_VOLUMES_KEY = 'pluto-battle.sound-volumes.v1';
export const AUDIO_MUTE_KEY = 'pluto-battle.audio-muted.v1';

/** One source of truth for the compact controls, development mixer and battle audio. */
export class AudioPreferences {
  private volumes = Object.fromEntries(SOUND_EFFECTS.map(effect => [effect.id, effect.volume])) as Record<SoundId, number>;
  private isMuted = false;
  private listeners = new Set<() => void>();

  load() {
    try {
      const saved = JSON.parse(readSetting(AUDIO_VOLUMES_KEY) ?? 'null');
      for (const { id } of SOUND_EFFECTS) {
        if (typeof saved?.[id] === 'number' && Number.isFinite(saved[id])) this.volumes[id] = this.clamp(saved[id]);
      }
    } catch { /* Use defaults if saved preferences are malformed. */ }
    this.isMuted = readSetting(AUDIO_MUTE_KEY) === 'true';
    this.notify();
  }

  get muted() { return this.isMuted; }
  getVolume(id: SoundId) { return this.volumes[id]; }
  getVolumes() { return { ...this.volumes }; }

  setMuted(muted: boolean) {
    if (this.isMuted === muted) return;
    this.isMuted = muted;
    try { writeSetting(AUDIO_MUTE_KEY, String(muted)); } catch { /* Session-only preferences. */ }
    this.notify();
  }

  setVolume(id: SoundId, value: number) {
    if (!Number.isFinite(value)) return;
    const volume = this.clamp(value);
    if (this.volumes[id] === volume) return;
    this.volumes[id] = volume;
    try { writeSetting(AUDIO_VOLUMES_KEY, JSON.stringify(this.volumes)); } catch { /* Session-only preferences. */ }
    this.notify();
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private clamp(value: number) { return Math.round(Math.max(0, Math.min(100, value))); }
  private notify() { for (const listener of this.listeners) listener(); }
}

export const audioPreferences = new AudioPreferences();
