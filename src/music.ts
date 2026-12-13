import { audioPreferences, type AudioPreferences } from './audio-preferences.ts';
import { audioBus, resumeAudio } from './audio-bus.ts';

export type MusicContext = 'title' | 'mission' | 'ui';
export const MUSIC_TRACKS = {
  title: { file: 'audio/music/title-bgm.mp3', level: 0.65 },
  mission: { file: 'audio/music/mission-bgm.mp3', level: 0.65 },
  ui: { file: 'audio/music/menu-bgm.mp3', level: 0.65 },
} satisfies Record<MusicContext, { file: string; level: number }>;

export interface MusicVoice {
  readonly position: number;
  readonly paused: boolean;
  play(): Promise<void>;
  pause(): void;
  fade(level: number, seconds: number): void;
  dispose(): void;
}

export interface MusicBackend {
  readonly state?: AudioContextState;
  unlock(): Promise<void>;
  create(track: MusicContext, position: number, onError: () => void): MusicVoice;
  volume(level: number): void;
  dispose(): void;
}

/**
 * Streaming tracks play on the shared music bus (audio-bus.ts) through this backend's own level, which carries the
 * Music slider and ducking; disposing a battlefield cannot stop it.
 */
class BrowserMusicBackend implements MusicBackend {
  private context?: AudioContext;
  private output?: GainNode;

  get state() { return this.context?.state; }

  unlock() {
    if (!this.context) {
      const bus = audioBus();
      if (!bus) return Promise.reject(new Error('No Web Audio'));
      this.context = bus.context;
      this.output = this.context.createGain();
      this.output.connect(bus.music);
    }
    return resumeAudio();
  }

  create(track: MusicContext, position: number, onError: () => void): MusicVoice {
    const context = this.context!;
    const base = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
    const media = new Audio();
    // RUN uses an opaque sandbox origin. Request CORS before src starts loading,
    // or Web Audio must silence the CDN stream even when normal media playback succeeds.
    media.crossOrigin = 'anonymous';
    media.src = new URL(MUSIC_TRACKS[track].file, new URL(base, document.baseURI)).href;
    media.loop = true;
    media.preload = 'auto';
    const source = context.createMediaElementSource(media), gain = context.createGain();
    gain.gain.value = 0;
    source.connect(gain); gain.connect(this.output!);
    let disposed = false;
    let lastPosition = position;
    let finishRestore: () => void = () => {};
    const restored = position ? new Promise<void>(resolve => { finishRestore = resolve; }) : Promise.resolve();
    let seeking = false;
    const seek = () => {
      if (disposed || !position || seeking || !media.seekable.length) return;
      const target = Number.isFinite(media.duration) && media.duration > 0 ? position % media.duration : position;
      // Metadata may arrive before any seekable audio. An early seek can silently reset to zero.
      if (media.seekable.end(media.seekable.length - 1) < target) return;
      seeking = true; media.currentTime = target;
    };
    const seeked = () => { if (seeking) { position = 0; seeking = false; finishRestore(); } };
    media.addEventListener('canplay', seek);
    media.addEventListener('progress', seek);
    media.addEventListener('seeked', seeked);
    media.addEventListener('error', onError);
    return {
      get position() { return disposed ? lastPosition : media.currentTime || position; },
      get paused() { return media.paused; },
      play: () => media.play().then(() => { seek(); return restored; }),
      pause: () => media.pause(),
      fade(level, seconds) {
        const now = context.currentTime;
        gain.gain.cancelAndHoldAtTime(now);
        gain.gain.linearRampToValueAtTime(level * MUSIC_TRACKS[track].level, now + seconds);
      },
      dispose() {
        if (disposed) return;
        lastPosition = media.currentTime || position;
        disposed = true; media.pause();
        finishRestore();
        media.removeEventListener('error', onError);
        media.removeEventListener('canplay', seek);
        media.removeEventListener('progress', seek);
        media.removeEventListener('seeked', seeked);
        media.removeAttribute('src'); media.load();
        source.disconnect(); gain.disconnect();
      },
    };
  }

  volume(level: number) {
    if (this.output && this.context) this.output.gain.setTargetAtTime(level, this.context.currentTime, 0.025);
  }

  dispose() {
    // The engine is shared (audio-bus.ts); only this backend's level leaves it.
    this.output?.disconnect();
  }
}

type Slot = { track: MusicContext; voice: MusicVoice };
type Timer = ReturnType<typeof setTimeout>;

export class MusicManager {
  private desired?: MusicContext;
  private current?: Slot;
  private pending?: Slot;
  private retiring?: Slot;
  private positions: Partial<Record<MusicContext, number>> = {};
  private generation = 0;
  private unlocked = false;
  private hidden = false;
  private disposed = false;
  private failure?: 'blocked' | 'load' | 'unavailable';
  private retirement?: Timer;
  private loading?: Timer;
  private ducks = new Set<symbol>();
  private listeners = new Set<() => void>();
  private unsubscribe: () => void;
  private readonly backend: MusicBackend;
  private readonly preferences: AudioPreferences;
  private readonly fadeSeconds: number;

  constructor(
    backend: MusicBackend = new BrowserMusicBackend(),
    preferences: AudioPreferences = audioPreferences,
    fadeSeconds = 0.4,
  ) {
    this.backend = backend; this.preferences = preferences; this.fadeSeconds = fadeSeconds;
    this.unsubscribe = preferences.subscribe(() => {
      this.updateVolume();
      if (this.canPlay()) this.start(); else this.pause();
      this.notify();
    });
  }

  get state() {
    if (this.failure) return this.failure === 'blocked' ? 'locked' : 'unavailable';
    if (!this.unlocked || this.backend.state === 'suspended') return 'locked';
    if (!this.canPlay()) return 'paused';
    return this.pending ? 'loading' : this.current && !this.current.voice.paused ? 'playing' : 'paused';
  }

  setContext(track: MusicContext) {
    if (this.disposed || this.desired === track) return;
    this.desired = track;
    this.failure = undefined;
    this.cancelTransition();
    if (this.canPlay()) this.start();
    this.notify();
  }

  /** Try at startup, and retry directly in a gesture if the browser blocks autoplay. */
  async unlock(retry = false) {
    if (this.disposed || this.hidden || this.preferences.muted || this.preferences.getVolume('music') === 0) return;
    if (this.failure && this.failure !== 'blocked' && !retry) return;
    if (retry || this.failure === 'blocked') this.failure = undefined;
    try {
      const resumed = this.backend.unlock();
      this.unlocked = true;
      this.updateVolume();
      this.start();
      await resumed;
      if (this.disposed) return;
      // resume() can remain pending until the first gesture. Start the latest track then.
      if (this.state === 'locked') { this.failure = undefined; this.start(); }
    } catch (error) {
      if (this.disposed) return;
      this.failure = error instanceof Error && error.name === 'NotAllowedError' ? 'blocked' : 'unavailable'; this.pause();
    }
    this.notify();
  }

  setHidden(hidden: boolean) {
    if (this.hidden === hidden || this.disposed) return;
    this.hidden = hidden;
    if (hidden) this.pause();
    else if (this.unlocked) void this.unlock();
    this.notify();
  }

  setMuted(muted: boolean) { this.preferences.setMuted(muted); }
  setVolume(volume: number) { this.preferences.setVolume('music', volume); }

  /** A release handle keeps overlapping/cancelled fanfares from leaving music permanently quiet. */
  duck() {
    const token = Symbol();
    this.ducks.add(token); this.updateVolume();
    return () => { this.ducks.delete(token); this.updateVolume(); };
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  snapshot() {
    const positions = { ...this.positions };
    for (const slot of [this.current, this.retiring]) if (slot) positions[slot.track] = slot.voice.position;
    return {
      state: this.state, context: this.desired, track: this.current?.track,
      position: this.current?.voice.position ?? 0, positions,
      activeTracks: [this.current, this.pending, this.retiring].filter(slot => slot && !slot.voice.paused).map(slot => slot!.track),
      muted: this.preferences.muted, volume: this.preferences.getVolume('music'), ducked: this.ducks.size > 0,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true; this.cancelTransition(); this.release(this.current); this.current = undefined;
    this.unsubscribe(); this.listeners.clear(); this.ducks.clear(); this.backend.dispose();
  }

  private canPlay() {
    return !this.disposed && this.unlocked && !this.hidden && !this.preferences.muted && this.preferences.getVolume('music') > 0;
  }

  private updateVolume() {
    if (this.disposed) return;
    this.backend.volume(this.preferences.muted ? 0 : this.preferences.getVolume('music') / 100 * (this.ducks.size ? 0.2 : 1));
  }

  private start() {
    if (!this.desired || !this.canPlay() || this.failure || this.pending) return;
    if (this.current?.track === this.desired && !this.current.voice.paused) return;
    const request = ++this.generation;
    let slot: Slot;
    try {
      slot = this.current?.track === this.desired ? this.current : {
        track: this.desired,
        voice: this.backend.create(this.desired, this.positions[this.desired] ?? 0, () => this.failed(slot, 'load')),
      };
      this.pending = slot;
      this.loading = setTimeout(() => {
        if (request === this.generation) this.failed(slot, this.backend.state === 'suspended' ? 'blocked' : 'load');
      }, 15000);
      void slot.voice.play().then(() => {
        if (request !== this.generation || !this.canPlay()) {
          // A late play resolution may follow pause/disposal; it must remain silent.
          if (this.current !== slot && this.pending !== slot) slot.voice.dispose();
          else if (!this.canPlay()) slot.voice.pause();
          return;
        }
        if (this.backend.state === 'suspended') { this.failed(slot, 'blocked'); return; }
        this.pending = undefined;
        if (this.loading !== undefined) clearTimeout(this.loading);
        this.loading = undefined;
        const previous = this.current;
        this.current = slot;
        slot.voice.fade(1, this.fadeSeconds);
        if (previous && previous !== slot) {
          previous.voice.fade(0, this.fadeSeconds);
          this.retire(previous);
        }
        this.notify();
      }).catch(error => {
        if (request === this.generation) this.failed(slot, error?.name === 'NotAllowedError' ? 'blocked' : 'load');
      });
    } catch {
      this.failure = 'unavailable'; this.pause(); this.notify();
    }
  }

  private failed(slot: Slot, reason: 'blocked' | 'load') {
    if (this.disposed || slot !== this.pending && slot !== this.current) return;
    this.failure = reason;
    this.cancelTransition();
    if (this.current) {
      this.current.voice.fade(0, this.fadeSeconds);
      this.retire(this.current); this.current = undefined;
    }
    this.notify();
  }

  private retire(slot: Slot) {
    this.retiring = slot;
    this.retirement = setTimeout(() => {
      this.release(slot); this.retiring = undefined; this.retirement = undefined; this.notify();
    }, this.fadeSeconds * 1000);
  }

  private cancelTransition() {
    this.generation++;
    if (this.loading !== undefined) clearTimeout(this.loading);
    this.loading = undefined;
    if (this.retirement !== undefined) clearTimeout(this.retirement);
    this.retirement = undefined;
    this.release(this.retiring); this.retiring = undefined;
    if (this.pending && this.pending !== this.current) this.release(this.pending);
    this.pending = undefined;
  }

  private pause() {
    this.cancelTransition();
    this.current?.voice.fade(0, 0);
    this.current?.voice.pause();
  }

  private release(slot?: Slot) {
    if (!slot) return;
    this.positions[slot.track] = slot.voice.position;
    slot.voice.dispose();
  }

  private notify() { for (const listener of this.listeners) listener(); }
}

export const music = new MusicManager();
