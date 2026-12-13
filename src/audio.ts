import type { BattleSimulation } from './simulation.ts';
import { WEAPON_ID } from './config.ts';
import { TURRET_EFFECT } from './vehicle-types.ts';
import { audioPreferences } from './audio-preferences.ts';
import { music as backgroundMusic } from './music.ts';
import { audioBus, resumeAudio } from './audio-bus.ts';

import { SOUND_EFFECTS, synthesizeEffect, synthesizeMusic, synthesizeSniperShot, type MusicTrack, type SoundId } from './audio-synthesis.ts';

export { SOUND_EFFECTS, synthesizeEffect, synthesizeMusic, type MusicTrack, type SoundId } from './audio-synthesis.ts';

const MUSIC_SAMPLE_RATE = 48000;
const musicSamples = new Map<MusicTrack, Promise<Float32Array>>();

/** Share the generated themes across missions. Web Audio resamples to the output rate if needed. */
function prepareMusic(track: MusicTrack) {
  const cached = musicSamples.get(track);
  if (cached) return cached;
  const pending = new Promise<Float32Array<ArrayBuffer>>((resolve, reject) => {
    const worker = new Worker(new URL('./music-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<Float32Array<ArrayBuffer>>) => {
      worker.terminate();
      resolve(event.data);
    };
    const fail = (event: Event) => {
      worker.terminate();
      reject(event);
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.postMessage({ track, sampleRate: MUSIC_SAMPLE_RATE });
  }).catch(() => {
    // Generate and cache the same theme if the worker cannot supply it.
    return synthesizeMusic(track, MUSIC_SAMPLE_RATE);
  });
  musicSamples.set(track, pending);
  return pending;
}

type Voice = { source: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode; id: SoundId };
// The sniper's report shares the weapon-firing channel (its volume and mute) but keeps its own buffer and spacing,
// so rifle fire never swallows it and a volley cannot stack many cracks on the same instant.
const SNIPER_INTERVAL = 0.06;

export class BattleAudio {
  private context?: AudioContext;
  /** The effect channels' mix, into the shared effects bus (audio-bus.ts), which applies mute and the Sound effects slider. */
  private output?: GainNode;
  private compressor?: DynamicsCompressorNode;
  /** The end-of-battle themes' mix, into the shared music bus. */
  private themeOutput?: GainNode;
  private themeCompressor?: DynamicsCompressorNode;
  private channels = new Map<SoundId, GainNode>();
  private buffers = new Map<SoundId, AudioBuffer>();
  private voices = new Set<Voice>();
  private nextPlay = new Map<SoundId | 'sniper', number>();
  private sniperBuffer?: AudioBuffer;
  private sniperShots = 0;
  private simulation?: BattleSimulation;
  private cursor = 0;
  private unavailable = false;
  private isMuted = false;
  private disposed = false;
  private volumes = Object.fromEntries(SOUND_EFFECTS.map(effect => [effect.id, effect.volume])) as Record<SoundId, number>;
  private played = Object.fromEntries(SOUND_EFFECTS.map(effect => [effect.id, 0])) as Record<SoundId, number>;
  private onStateChange: () => void;
  private music?: AudioBufferSourceNode;
  private musicRequest = 0;
  private readonly tracks = new Map<MusicTrack, AudioBuffer>();
  private releaseDuck?: () => void;
  private readonly unsubscribePreferences: () => void;
  private readonly gestures = new AbortController();
  private readonly stateChanged = () => this.onStateChange();

  constructor(onStateChange: () => void = () => {}) {
    this.onStateChange = onStateChange;
    this.volumes = audioPreferences.getVolumes();
    this.isMuted = audioPreferences.muted;
    this.unsubscribePreferences = audioPreferences.subscribe(() => {
      const wasMuted = this.isMuted;
      this.isMuted = audioPreferences.muted;
      this.volumes = audioPreferences.getVolumes();
      for (const [id, channel] of this.channels) channel.gain.setTargetAtTime(this.volumes[id] / 100, this.context!.currentTime, 0.008);
      if (this.isMuted) this.stop();
      else {
        if (this.volumes.music === 0) this.stopMusic();
        if (wasMuted) void this.unlock();
      }
      this.onStateChange();
    });
    const unlock = () => { if (!document.hidden) void this.unlock(); };
    document.addEventListener('pointerdown', unlock, { capture: true, signal: this.gestures.signal });
    document.addEventListener('keydown', unlock, { capture: true, signal: this.gestures.signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.stop(); }, { signal: this.gestures.signal });
    void prepareMusic('victory');
    void prepareMusic('defeat');
  }

  get state() { return this.unavailable ? 'unavailable' : this.context?.state ?? 'locked'; }
  get muted() { return this.isMuted; }
  setMuted(muted: boolean) {
    audioPreferences.setMuted(muted);
  }
  getVolume(id: SoundId) { return this.volumes[id]; }
  setVolume(id: SoundId, volume: number) {
    audioPreferences.setVolume(id, volume);
  }

  /** Called inside a pointer/key gesture, including the first touch on mobile. */
  async unlock() {
    if (this.disposed || this.unavailable || this.isMuted) return false;
    try {
      if (!this.context) {
        const bus = audioBus();
        if (!bus) throw new Error('No Web Audio');
        const context = this.context = bus.context;
        // Effects and themes are each compressed, then leave on their own bus so only effects follow the effects slider.
        const mix = (into: GainNode) => {
          const compressor = context.createDynamicsCompressor();
          compressor.threshold.value = -16; compressor.knee.value = 15; compressor.ratio.value = 5;
          compressor.attack.value = 0.003; compressor.release.value = 0.15;
          const output = context.createGain(); output.gain.value = 0.7;
          compressor.connect(output); output.connect(into);
          return { compressor, output };
        };
        ({ compressor: this.compressor, output: this.output } = mix(bus.effects));
        ({ compressor: this.themeCompressor, output: this.themeOutput } = mix(bus.music));
        for (const { id } of SOUND_EFFECTS) {
          const channel = context.createGain(); channel.gain.value = this.volumes[id] / 100;
          channel.connect(id === 'music' ? this.themeCompressor : this.compressor); this.channels.set(id, channel);
          // The worker prepares themes separately from the short effects.
          if (id === 'music') continue;
          const samples = synthesizeEffect(id, context.sampleRate);
          const buffer = context.createBuffer(1, samples.length, context.sampleRate);
          buffer.getChannelData(0).set(samples); this.buffers.set(id, buffer);
        }
        const sniper = synthesizeSniperShot(context.sampleRate);
        this.sniperBuffer = context.createBuffer(1, sniper.length, context.sampleRate);
        this.sniperBuffer.getChannelData(0).set(sniper);
        // The engine is shared, so listen rather than take its one onstatechange slot.
        context.addEventListener('statechange', this.stateChanged);
      }
      await resumeAudio();
      this.onStateChange(); return this.context.state === 'running';
    } catch {
      this.unavailable = true; this.onStateChange(); return false;
    }
  }

  async preview(id: SoundId) {
    if (id === 'music') { await backgroundMusic.unlock(true); return; }
    if (!await this.unlock()) return;
    this.play(id, 0, true);
  }

  /** A one-off sound outside the battle's event stream (celebration shots, fireworks); `position` pans from -1 to 1. */
  cue(id: SoundId, position = 0, rate = 1) { this.play(id, Math.max(-0.75, Math.min(0.75, position)), false, rate); }

  /** Plays an end-of-battle theme on the music channel, replacing any theme already playing. */
  async playMusic(track: MusicTrack) {
    const context = this.context, channel = this.channels.get('music');
    if (this.disposed || this.isMuted || !context || !channel || context.state !== 'running' || this.volumes.music === 0) return;
    this.stopMusic();
    let buffer = this.tracks.get(track);
    if (!buffer) {
      const request = this.musicRequest;
      const samples = await prepareMusic(track);
      if (request !== this.musicRequest || this.disposed || this.isMuted || context.state !== 'running' || this.volumes.music === 0) return;
      buffer = context.createBuffer(1, samples.length, MUSIC_SAMPLE_RATE);
      buffer.getChannelData(0).set(samples); this.tracks.set(track, buffer);
    }
    const source = this.music = context.createBufferSource();
    this.releaseDuck = backgroundMusic.duck();
    source.buffer = buffer; source.connect(channel);
    source.onended = () => {
      source.disconnect();
      if (this.music === source) { this.music = undefined; this.releaseDuck?.(); this.releaseDuck = undefined; }
    };
    source.start(); this.played.music++;
  }
  private stopMusic() {
    this.musicRequest++;
    this.releaseDuck?.(); this.releaseDuck = undefined;
    const source = this.music; if (!source) return;
    this.music = undefined; source.onended = null; source.stop(); source.disconnect();
  }

  reset(sim: BattleSimulation) {
    this.stop(); this.simulation = sim; this.cursor = sim.events.cursor;
  }

  /** Consume once per rendered frame; old or paused events are never replayed. */
  update(sim: BattleSimulation, enabled = true) {
    if (this.simulation !== sim) { this.reset(sim); return; }
    const events = sim.events, end = events.cursor;
    const start = Math.max(this.cursor, end - events.capacity); this.cursor = end;
    if (!enabled || this.isMuted || this.context?.state !== 'running') return;
    // Reserve the mix for death cries before filling it with impacts and rifles.
    for (const kind of ['death', 'hit', 'shot'] as const) for (let n = start; n < end; n++) {
      const i = n % events.capacity;
      if (events.kind[i] !== kind || sim.time - events.at[i] > 0.15) continue;
      const id: SoundId = kind === 'shot' ? 'laser'
        : events.team[i] === 0 ? kind === 'death' ? 'plutonianDeath' : 'plutonianHit'
          : kind === 'death' ? 'sectoidDeath' : 'sectoidHit';
      if (kind === 'shot' && events.weapon[i] === WEAPON_ID.sniper) { this.play(id, Math.max(-0.75, Math.min(0.75, events.x[i] / sim.grid.halfWidth)), false, 1, true); continue; }
      const rate = kind !== 'shot' ? 1 : events.weapon[i] === WEAPON_ID.shotgun ? 0.42 : events.weapon[i] === WEAPON_ID.rocket ? 0.3 : events.weapon[i] === TURRET_EFFECT ? 0.76 : 1;
      this.play(id, Math.max(-0.75, Math.min(0.75, events.x[i] / sim.grid.halfWidth)), false, rate);
    }
  }

  private play(id: SoundId, position: number, preview = false, rate = 1, sniper = false) {
    const context = this.context, buffer = sniper ? this.sniperBuffer : this.buffers.get(id);
    if (this.disposed || this.isMuted || document.hidden || !context || context.state !== 'running' || this.volumes[id] === 0 || audioPreferences.effectsVolume === 0 || !buffer) return;
    const now = context.currentTime, key = sniper ? 'sniper' : id;
    if (!preview && now < (this.nextPlay.get(key) ?? 0)) return;
    // Keep both mobile CPU cost and a 1,000-soldier battle's mix bounded.
    if (this.voices.size >= 24) return;
    const source = context.createBufferSource(), gain = context.createGain(), pan = context.createStereoPanner();
    source.buffer = buffer;
    source.playbackRate.value = preview ? 1 : rate * (0.94 + Math.random() * 0.12);
    gain.gain.value = 0.48; pan.pan.value = position;
    source.connect(gain); gain.connect(pan); pan.connect(this.channels.get(id)!);
    const voice: Voice = { source, gain, pan, id }; this.voices.add(voice);
    source.onended = () => { source.disconnect(); gain.disconnect(); pan.disconnect(); this.voices.delete(voice); };
    source.start(); this.played[id]++; if (sniper) this.sniperShots++;
    this.nextPlay.set(key, now + (sniper ? SNIPER_INTERVAL : SOUND_EFFECTS.find(effect => effect.id === id)!.interval));
  }

  stop() {
    for (const voice of this.voices) { voice.source.stop(); voice.source.disconnect(); voice.gain.disconnect(); voice.pan.disconnect(); }
    this.voices.clear(); this.nextPlay.clear(); this.stopMusic();
  }

  snapshot() { return { state: this.state, activeVoices: this.voices.size, played: { ...this.played }, sniperShots: this.sniperShots, volumes: { ...this.volumes } }; }

  dispose() {
    this.unsubscribePreferences(); this.gestures.abort();
    this.disposed = true; this.stop();
    for (const channel of this.channels.values()) channel.disconnect();
    for (const node of [this.compressor, this.output, this.themeCompressor, this.themeOutput]) node?.disconnect();
    // The engine itself is shared (audio-bus.ts) and stays open.
    this.context?.removeEventListener('statechange', this.stateChanged);
  }
}
