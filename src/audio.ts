import type { BattleSimulation } from './simulation.ts';
import { WEAPON_ID } from './config.ts';
import { TURRET_EFFECT } from './vehicle-types.ts';
import { readSetting, writeSetting } from './settings-store.ts';

export const SOUND_EFFECTS = [
  { id: 'laser', label: 'Weapon firing', volume: 30, duration: 0.18, interval: 0.045 },
  { id: 'plutonianHit', label: 'Plutonian hit', volume: 55, duration: 0.24, interval: 0.075 },
  { id: 'sectoidHit', label: 'Sectoid hit', volume: 55, duration: 0.27, interval: 0.075 },
  { id: 'plutonianDeath', label: 'Plutonian dying', volume: 70, duration: 0.65, interval: 0.12 },
  { id: 'sectoidDeath', label: 'Sectoid dying', volume: 70, duration: 0.76, interval: 0.12 },
  { id: 'firework', label: 'Fireworks', volume: 55, duration: 0.7, interval: 0.09 },
  // The end-of-battle themes share this channel; previewing it plays the victory fanfare.
  { id: 'music', label: 'Music', volume: 60, duration: 4.6, interval: 0 },
] as const;
export type MusicTrack = 'victory' | 'defeat';
export type SoundId = typeof SOUND_EFFECTS[number]['id'];
const STORAGE_KEY = 'pluto-battle.sound-volumes.v1';

/** Original, reusable PCM effects. No downloads or per-shot synthesis. */
export function synthesizeEffect(id: SoundId, sampleRate: number): Float32Array {
  if (id === 'music') return synthesizeMusic('victory', sampleRate);
  if (id === 'firework') return normalize(synthesizeFirework(sampleRate), sampleRate);
  const duration = SOUND_EFFECTS.find(effect => effect.id === id)!.duration;
  const samples = new Float32Array(Math.ceil(duration * sampleRate));
  let phase = 0, lowNoise = 0, seed = 74319, peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate, progress = t / duration;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    lowNoise += (noise - lowNoise) * 0.13;
    let frequency: number, value: number;
    if (id === 'laser') {
      frequency = 190 + 1900 * Math.exp(-t * 24);
      phase += Math.PI * 2 * frequency / sampleRate;
      value = (Math.sin(phase) * 0.75 + Math.sin(phase * 2.01) * 0.18 + noise * 0.07) * Math.exp(-t * 23);
    } else if (id === 'plutonianHit' || id === 'plutonianDeath') {
      const dying = id === 'plutonianDeath';
      frequency = dying ? 145 - progress * 75 : 150 - progress * 48;
      phase += Math.PI * 2 * frequency / sampleRate;
      // Low, rough vocal harmonics under a short armor impact.
      const voice = (Math.sin(phase) + Math.sin(phase * 2) * 0.5 + Math.sin(phase * 3) * 0.3)
        * (0.7 + 0.3 * Math.sin(t * 82)) * 0.42;
      const impact = lowNoise * Math.exp(-t * 45) * 2.5;
      value = (voice + lowNoise * 0.32 + impact) * Math.exp(-progress * (dying ? 2.7 : 4.5));
    } else {
      const dying = id === 'sectoidDeath';
      frequency = (dying ? 730 - progress * 520 : 880 - progress * 430)
        + Math.sin(t * (dying ? 100 : 140)) * (dying ? 95 : 60);
      phase += Math.PI * 2 * frequency / sampleRate;
      // Nasal, warbling alien cry with a chittering, noisy attack.
      const cry = Math.sin(phase + Math.sin(phase * 0.49) * 1.8) * 0.7 + Math.sin(phase * 1.51) * 0.2;
      value = (cry * (0.72 + 0.28 * Math.sin(t * 125)) + noise * Math.exp(-t * 35) * 0.25)
        * Math.exp(-progress * (dying ? 2.8 : 4));
    }
    const envelope = Math.min(1, t / 0.005) * Math.min(1, (duration - t) / 0.035);
    samples[i] = value * envelope; peak = Math.max(peak, Math.abs(samples[i]));
  }
  // Common headroom makes the independent volume controls predictable.
  if (peak > 0) for (let i = 0; i < samples.length; i++) samples[i] *= 0.7 / peak;
  return samples;
}

/** Fades both ends so neither clicks, then scales to the shared 0.7 peak. */
function normalize(samples: Float32Array, sampleRate: number) {
  const fadeIn = Math.ceil(sampleRate * 0.005), fadeOut = Math.ceil(sampleRate * 0.05);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    samples[i] *= Math.min(1, i / fadeIn, (samples.length - 1 - i) / fadeOut);
    peak = Math.max(peak, Math.abs(samples[i]));
  }
  if (peak > 0) for (let i = 0; i < samples.length; i++) samples[i] *= 0.7 / peak;
  return samples;
}

/** A firework: a sharp crack, a low thump and a sparse crackling tail. */
function synthesizeFirework(sampleRate: number) {
  const duration = SOUND_EFFECTS.find(effect => effect.id === 'firework')!.duration;
  const samples = new Float32Array(Math.ceil(duration * sampleRate));
  let seed = 90127, low = 0, phase = 0, crackle = 0;
  const decay = Math.exp(-3000 / sampleRate);
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    low += (noise - low) * 0.08;
    phase += Math.PI * 2 * (110 - t * 90) / sampleRate;
    // Sparse random clicks that thin out as the sparks burn away.
    if (t > 0.08 && seed / 4294967296 < 70 * Math.exp(-t * 3.5) / sampleRate) crackle = 1;
    crackle *= decay;
    samples[i] = noise * Math.exp(-t * 55) * 1.1 + Math.sin(phase) * Math.exp(-t * 14) * 0.8 + low * Math.exp(-t * 9) * 0.6 + noise * crackle * 0.45;
  }
  return samples;
}

/** Frequency of a note name such as `A4`, `Bb2` or `C#5`. */
function note(name: string) {
  const [, letter, accidental, octave] = /^([A-G])([#b]?)(\d)$/.exec(name)!;
  const semitones = ({ C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 } as Record<string, number>)[letter] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0);
  return 440 * 2 ** (Number(octave) - 4 + semitones / 12);
}

type Instrument = 'brass' | 'pad' | 'drone' | 'timpani' | 'warble';
/** Adds one note into `out`: start and length in seconds, `gain` its level. */
function addNote(out: Float32Array, sampleRate: number, instrument: Instrument, frequency: number, start: number, length: number, gain: number) {
  const release = instrument === 'brass' ? 0.09 : 0.9;
  const first = Math.floor(start * sampleRate), last = Math.min(out.length, Math.ceil((start + length + release) * sampleRate));
  let phase = 0, phase2 = 0, filtered = 0;
  for (let i = first; i < last; i++) {
    const t = (i - first) / sampleRate;
    const held = t < length ? 1 : Math.max(0, 1 - (t - length) / release);
    let value = 0;
    if (instrument === 'brass') {
      // A bright, buzzy horn: the harmonics open up with the attack, then a late vibrato.
      const swell = Math.min(1, t / 0.035), vibrato = 1 + Math.min(1, Math.max(0, t - 0.15) * 4) * 0.005 * Math.sin(t * Math.PI * 2 * 5.6);
      phase += Math.PI * 2 * frequency * vibrato / sampleRate;
      const brightness = 0.3 + 0.6 * swell;
      for (let h = 1; h <= 9; h++) value += Math.sin(phase * h) * brightness ** (h - 1) / h;
      value *= swell * (t < 0.1 ? 1 : 0.82) * held;
    } else if (instrument === 'pad' || instrument === 'drone') {
      // Two detuned saws through a one-pole low-pass: dark and slowly breathing.
      phase += frequency / sampleRate; phase2 += frequency * 1.006 / sampleRate;
      const saw = (phase % 1) * 2 - 1 + ((phase2 % 1) * 2 - 1);
      filtered += (saw - filtered) * (instrument === 'drone' ? 0.02 : 0.05 + 0.03 * Math.sin(t * 1.3));
      value = filtered * Math.min(1, t / (instrument === 'drone' ? 0.8 : 0.35)) * held;
    } else if (instrument === 'timpani') {
      phase += Math.PI * 2 * frequency * (1 + 0.5 * Math.exp(-t * 30)) / sampleRate;
      value = Math.sin(phase) * Math.exp(-t * 4) * Math.min(1, t / 0.002);
    } else {
      // The Sectoids' nasal warble, faint and high, wavering over the drone.
      phase += Math.PI * 2 * (frequency + Math.sin(t * 38) * frequency * 0.04) / sampleRate;
      value = Math.sin(phase + Math.sin(phase * 0.49) * 1.6) * Math.min(1, t / 0.2) * held * (0.6 + 0.4 * Math.sin(t * 7));
    }
    out[i] += value * gain;
  }
}

/** The end-of-battle themes, both original: a trumpet fanfare for a win, a slow sinking dirge for a loss. */
export function synthesizeMusic(track: MusicTrack, sampleRate: number): Float32Array {
  const out = new Float32Array(Math.ceil((track === 'victory' ? 4.6 : 6.4) * sampleRate));
  type Line = [string, number, number];
  if (track === 'victory') {
    // A pickup triplet, a leap up, a turn and a long top note over the full chord.
    const lead: Line[] = [['G4', 0, 0.11], ['G4', 0.14, 0.11], ['G4', 0.28, 0.11], ['C5', 0.42, 0.34], ['E5', 0.8, 0.15], ['G5', 0.98, 0.48],
      ['E5', 1.5, 0.15], ['G5', 1.68, 0.15], ['C6', 1.86, 2.1]];
    // A second trumpet in harmony under the long notes.
    const second: Line[] = [['E4', 0.42, 0.34], ['C5', 0.98, 0.48], ['E5', 1.86, 2.1], ['G4', 1.86, 2.1]];
    for (const [name, start, length] of lead) addNote(out, sampleRate, 'brass', note(name), start, length, 0.32);
    for (const [name, start, length] of second) addNote(out, sampleRate, 'brass', note(name), start, length, 0.2);
    for (const [name, start] of [['C3', 0.42], ['G2', 0.98], ['C3', 1.86], ['C2', 1.86]] as [string, number][]) addNote(out, sampleRate, 'timpani', note(name), start, 0, 0.5);
  } else {
    // A chromatic sink from A down to D, over a low drone that never resolves.
    const lead: Line[] = [['A3', 0, 1], ['Ab3', 1, 1], ['G3', 2, 1], ['D3', 3, 2.6]];
    for (const [name, start, length] of lead) addNote(out, sampleRate, 'pad', note(name), start, length, 0.35);
    for (const [name, start, length] of [['F3', 3, 2.6], ['Bb2', 3.6, 2]] as Line[]) addNote(out, sampleRate, 'pad', note(name), start, length, 0.22);
    addNote(out, sampleRate, 'drone', note('D2'), 0, 5.4, 0.55);
    for (const start of [0, 2, 3]) addNote(out, sampleRate, 'timpani', note('D2'), start, 0, 0.55);
    addNote(out, sampleRate, 'warble', note('A5'), 3.4, 2.2, 0.05);
  }
  return normalize(out, sampleRate);
}

type Voice = { source: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode; id: SoundId };

export class BattleAudio {
  private context?: AudioContext;
  private output?: GainNode;
  private compressor?: DynamicsCompressorNode;
  private channels = new Map<SoundId, GainNode>();
  private buffers = new Map<SoundId, AudioBuffer>();
  private voices = new Set<Voice>();
  private nextPlay = new Map<SoundId, number>();
  private simulation?: BattleSimulation;
  private cursor = 0;
  private unavailable = false;
  private isMuted = false;
  private disposed = false;
  private volumes = Object.fromEntries(SOUND_EFFECTS.map(effect => [effect.id, effect.volume])) as Record<SoundId, number>;
  private played = Object.fromEntries(SOUND_EFFECTS.map(effect => [effect.id, 0])) as Record<SoundId, number>;
  private onStateChange: () => void;
  private music?: AudioBufferSourceNode;
  private readonly tracks = new Map<MusicTrack, AudioBuffer>();

  constructor(onStateChange: () => void = () => {}) {
    this.onStateChange = onStateChange;
    try {
      const saved = JSON.parse(readSetting(STORAGE_KEY) ?? 'null');
      for (const { id } of SOUND_EFFECTS) {
        if (typeof saved?.[id] === 'number' && Number.isFinite(saved[id])) this.volumes[id] = Math.round(Math.max(0, Math.min(100, saved[id])));
      }
    } catch { /* Storage may be disabled; the mixer still works for this visit. */ }
  }

  get state() { return this.unavailable ? 'unavailable' : this.context?.state ?? 'locked'; }
  get muted() { return this.isMuted; }
  setMuted(muted: boolean) {
    if (this.isMuted === muted) return;
    this.isMuted = muted;
    if (muted) this.stop();
    this.onStateChange();
  }
  getVolume(id: SoundId) { return this.volumes[id]; }
  setVolume(id: SoundId, volume: number) {
    if (!Number.isFinite(volume)) return;
    this.volumes[id] = Math.round(Math.max(0, Math.min(100, volume)));
    const channel = this.channels.get(id);
    if (channel && this.context) channel.gain.setTargetAtTime(this.volumes[id] / 100, this.context.currentTime, 0.008);
    try { writeSetting(STORAGE_KEY, JSON.stringify(this.volumes)); } catch { /* Session-only settings. */ }
  }

  /** Called inside a pointer/key gesture, including the first touch on mobile. */
  async unlock() {
    if (this.disposed || this.unavailable || this.isMuted) return false;
    try {
      if (!this.context) {
        const context = this.context = new AudioContext({ latencyHint: 'interactive' });
        const compressor = this.compressor = context.createDynamicsCompressor();
        compressor.threshold.value = -16; compressor.knee.value = 15; compressor.ratio.value = 5;
        compressor.attack.value = 0.003; compressor.release.value = 0.15;
        const output = this.output = context.createGain(); output.gain.value = 0.7;
        compressor.connect(output); output.connect(context.destination);
        for (const { id } of SOUND_EFFECTS) {
          const channel = context.createGain(); channel.gain.value = this.volumes[id] / 100;
          channel.connect(compressor); this.channels.set(id, channel);
          // Themes are synthesized when first played, not on the first tap.
          if (id === 'music') continue;
          const samples = synthesizeEffect(id, context.sampleRate);
          const buffer = context.createBuffer(1, samples.length, context.sampleRate);
          buffer.getChannelData(0).set(samples); this.buffers.set(id, buffer);
        }
        context.onstatechange = () => this.onStateChange();
      }
      if (this.context.state !== 'running') await this.context.resume();
      this.onStateChange(); return this.context.state === 'running';
    } catch {
      this.unavailable = true; this.onStateChange(); return false;
    }
  }

  async preview(id: SoundId) {
    if (!await this.unlock()) return;
    if (id === 'music') this.playMusic('victory'); else this.play(id, 0, true);
  }

  /** A one-off sound outside the battle's event stream (celebration shots, fireworks); `position` pans from -1 to 1. */
  cue(id: SoundId, position = 0, rate = 1) { this.play(id, Math.max(-0.75, Math.min(0.75, position)), false, rate); }

  /** Plays an end-of-battle theme on the music channel, replacing any theme already playing. */
  playMusic(track: MusicTrack) {
    const context = this.context, channel = this.channels.get('music');
    if (this.disposed || this.isMuted || !context || !channel || context.state !== 'running' || this.volumes.music === 0) return;
    this.stopMusic();
    let buffer = this.tracks.get(track);
    if (!buffer) {
      const samples = synthesizeMusic(track, context.sampleRate);
      buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.getChannelData(0).set(samples); this.tracks.set(track, buffer);
    }
    const source = this.music = context.createBufferSource();
    source.buffer = buffer; source.connect(channel);
    source.onended = () => { source.disconnect(); if (this.music === source) this.music = undefined; };
    source.start(); this.played.music++;
  }
  private stopMusic() {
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
      const rate = kind !== 'shot' ? 1 : events.weapon[i] === WEAPON_ID.sniper ? 0.65 : events.weapon[i] === WEAPON_ID.shotgun ? 0.42 : events.weapon[i] === WEAPON_ID.rocket ? 0.3 : events.weapon[i] === TURRET_EFFECT ? 0.76 : 1;
      this.play(id, Math.max(-0.75, Math.min(0.75, events.x[i] / sim.grid.halfWidth)), false, rate);
    }
  }

  private play(id: SoundId, position: number, preview = false, rate = 1) {
    const context = this.context;
    if (this.disposed || this.isMuted || document.hidden || !context || context.state !== 'running' || this.volumes[id] === 0 || !this.buffers.has(id)) return;
    const now = context.currentTime;
    if (!preview && now < (this.nextPlay.get(id) ?? 0)) return;
    // Keep both mobile CPU cost and a 1,000-soldier battle's mix bounded.
    if (this.voices.size >= 24) return;
    const source = context.createBufferSource(), gain = context.createGain(), pan = context.createStereoPanner();
    source.buffer = this.buffers.get(id)!;
    source.playbackRate.value = preview ? 1 : rate * (0.94 + Math.random() * 0.12);
    gain.gain.value = 0.48; pan.pan.value = position;
    source.connect(gain); gain.connect(pan); pan.connect(this.channels.get(id)!);
    const voice: Voice = { source, gain, pan, id }; this.voices.add(voice);
    source.onended = () => { source.disconnect(); gain.disconnect(); pan.disconnect(); this.voices.delete(voice); };
    source.start(); this.played[id]++;
    this.nextPlay.set(id, now + SOUND_EFFECTS.find(effect => effect.id === id)!.interval);
  }

  stop() {
    for (const voice of this.voices) { voice.source.stop(); voice.source.disconnect(); voice.gain.disconnect(); voice.pan.disconnect(); }
    this.voices.clear(); this.nextPlay.clear(); this.stopMusic();
  }

  snapshot() { return { state: this.state, activeVoices: this.voices.size, played: { ...this.played }, volumes: { ...this.volumes } }; }

  dispose() {
    this.disposed = true; this.stop();
    for (const channel of this.channels.values()) channel.disconnect();
    this.compressor?.disconnect(); this.output?.disconnect();
    if (this.context) { this.context.onstatechange = null; void this.context.close().catch(() => {}); }
  }
}
