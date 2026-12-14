import type { BattleSimulation } from './simulation.ts';
import type { PerspectiveCamera } from 'three';
import { BATTLE_CAMERA_FOV, WEAPON_ID } from './config.ts';
import { DRIVER, TURRET_EFFECT, turretByEffect, VEHICLE_TYPES } from './vehicle-types.ts';
import { audioPreferences } from './audio-preferences.ts';
import { music as backgroundMusic } from './music.ts';
import { audioBus, resumeAudio } from './audio-bus.ts';
import { BattleListener, CombatPockets, DISTINCTIVE_HEADROOM, VOICE_LIMIT, vocalLimit, type SoundPoint } from './battle-acoustics.ts';

import { SOUND_EFFECTS, synthesizeBattleEffect, synthesizeEffect, synthesizeMusic, synthesizeSniperShot, type MusicTrack, type SoundId } from './audio-synthesis.ts';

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

type VocalId = 'plutonianHit' | 'sectoidHit' | 'plutonianDeath' | 'sectoidDeath';
type Cue = {
  id?: SoundId;
  key: string;
  buffer: AudioBuffer;
  interval: number;
  level: number;
  rate?: number;
  range?: number;
  point?: SoundPoint;
  distinctive?: boolean;
  soldier?: number;
};
type Voice = { source: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode; cue: Cue };
type Loop = { voice: Voice; lastWanted: number };
type VocalStart = SoundPoint & { at: number; soldier: number };

const effectSettings = new Map(SOUND_EFFECTS.map(effect => [effect.id, effect]));
const vocalIds: VocalId[] = ['plutonianHit', 'sectoidHit', 'plutonianDeath', 'sectoidDeath'];
const bankUrl = new URL('./assets/battle/reactions-and-bed.ogg', import.meta.url).href;
type ReactionBank = { reactions: ReadonlyMap<SoundId, AudioBuffer[]>; bed: AudioBuffer };
const banks = new WeakMap<AudioContext, Promise<ReactionBank>>();

function loadReactionBank(context: AudioContext) {
  const cached = banks.get(context);
  if (cached) return cached;
  const pending = fetch(bankUrl).then(response => {
    if (!response.ok) throw new Error('Battle audio asset unavailable');
    return response.arrayBuffer();
  }).then(bytes => context.decodeAudioData(bytes)).then(bank => {
    const copy = (start: number, duration: number) => {
      const at = Math.round(start * bank.sampleRate);
      const clip = context.createBuffer(1, Math.round(duration * bank.sampleRate), bank.sampleRate);
      clip.getChannelData(0).set(bank.getChannelData(0).subarray(at, at + clip.length));
      return clip;
    };
    const reactions = new Map(vocalIds.map((id, group) => [id, Array.from({ length: 4 }, (_, i) =>
      copy((group * 4 + i) * 0.8, group < 2 ? 0.24 : 0.70))]));
    return { reactions, bed: copy(12.8, 6.4) };
  }).catch(error => {
    banks.delete(context);
    throw error;
  });
  banks.set(context, pending);
  return pending;
}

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
  private readonly battleBuffers = new Map<'impact' | 'explosion' | 'engine', AudioBuffer>();
  private bank?: ReactionBank;
  private voices = new Set<Voice>();
  private readonly listener = new BattleListener();
  private readonly pockets = new CombatPockets();
  private readonly bedLoops = new Map<string, Loop>();
  private readonly engineLoops = new Map<string, Loop>();
  private readonly vocalStarts: VocalStart[] = [];
  private nextPlay = new Map<string, number>();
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
  private readonly camera: PerspectiveCamera;

  constructor(camera: PerspectiveCamera, onStateChange: () => void = () => {}) {
    this.camera = camera;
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
        if (audioPreferences.effectsVolume === 0) this.stopEffects();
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
        for (const kind of ['impact', 'explosion', 'engine'] as const) {
          const samples = synthesizeBattleEffect(kind, context.sampleRate);
          const buffer = context.createBuffer(1, samples.length, context.sampleRate);
          buffer.getChannelData(0).set(samples); this.battleBuffers.set(kind, buffer);
        }
        void loadReactionBank(context).then(bank => { if (!this.disposed) this.bank = bank; }).catch(() => {
          // Synthesized reactions remain available if the bundled clips cannot be decoded.
        });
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
    const cue = this.effect(id);
    if (cue) {
      cue.buffer = this.reactionBuffer(id);
      this.start(cue, true);
    }
  }

  /** Menus and purchases are centered. Celebration sounds come from the muzzle or burst. */
  cue(id: SoundId, point?: SoundPoint, rate = 1) {
    const cue = this.effect(id);
    if (!cue) return;
    cue.point = point; cue.rate = rate; cue.range = id === 'firework' ? 62 : 46;
    this.start(cue);
  }

  private effect(id: SoundId): Cue | undefined {
    const buffer = this.buffers.get(id);
    if (buffer) return { id, key: id, buffer, interval: effectSettings.get(id)!.interval, level: 0.48 };
  }

  private reactionBuffer(id: SoundId) {
    const clips = this.bank?.reactions.get(id);
    return clips ? clips[Math.floor(Math.random() * clips.length)] : this.buffers.get(id)!;
  }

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

  /** Consume once per rendered frame, after the camera has moved. */
  update(sim: BattleSimulation, enabled = true, referenceFov = BATTLE_CAMERA_FOV) {
    this.listener.update(this.camera, referenceFov);
    if (this.simulation !== sim) { this.reset(sim); return; }
    const events = sim.events, end = events.cursor;
    const start = Math.max(this.cursor, end - events.capacity); this.cursor = end;
    const context = this.context;
    if (!enabled || this.isMuted || document.hidden || audioPreferences.effectsVolume === 0 || context?.state !== 'running') return;
    const now = context.currentTime;
    while (this.vocalStarts.length && now - this.vocalStarts[0].at >= 1) this.vocalStarts.shift();
    let visible = 0;
    const living = sim.alive[0] + sim.alive[1];
    const fleet = sim.vehicles;
    for (let i = 0; i < sim.used && visible < 100 && living >= 15; i++) {
      const ride = fleet.ride[i];
      if (sim.hp[i] <= 0 || fleet.awaitingEjection[i] || ride >= 0 && VEHICLE_TYPES[fleet.type[ride]].ridersHidden) continue;
      if (this.listener.visible(sim.x[i], sim.y[i] + 0.55, sim.z[i])) visible++;
    }
    const limit = vocalLimit(visible);
    let activeVocals = 0;
    for (const voice of this.voices) {
      if (voice.cue.soldier) activeVocals++;
      if (!voice.source.loop) this.spatialize(voice, now);
    }

    const candidates: { cue: Cue; score: number }[] = [];
    for (let n = start; n < end; n++) {
      const i = n % events.capacity;
      if (sim.time - events.at[i] > 0.15) continue;
      const kind = events.kind[i], team = events.team[i], weapon = events.weapon[i], soldier = events.soldier[i];
      const x = events.x[i], y = events.y[i], z = events.z[i];
      if (kind !== 'hit' && kind !== 'death') this.pockets.add(x, y, z, kind === 'shot' ? 0.38 : kind === 'explosion' ? 1.3 : 0.27);
      let cue: Cue, priority: number;
      if (kind === 'shot') {
        const sniper = weapon === WEAPON_ID.sniper;
        const rate = weapon === WEAPON_ID.shotgun ? 0.42 : weapon === WEAPON_ID.rocket ? 0.3 : weapon === TURRET_EFFECT ? 0.76 : 1;
        const id = 'laser', rocket = weapon === WEAPON_ID.rocket;
        cue = { id, key: sniper ? 'sniper' : rocket ? 'rocket' : id, buffer: sniper ? this.sniperBuffer! : this.buffers.get(id)!,
          range: sniper || rocket ? 59 : 46, level: sniper ? 0.69 : 0.49, interval: sniper ? 0.06 : rocket ? 0.11 : 0.055, rate, distinctive: sniper || rocket };
        priority = sniper ? 1.35 : rocket ? 1.1 : 0.86;
      } else if (kind === 'explosion') {
        const major = !turretByEffect.get(weapon)?.splash;
        cue = { key: major ? 'explosion' : 'cannonImpact', buffer: this.battleBuffers.get('explosion')!,
          range: major ? 68 : 46, level: major ? 0.48 : 0.30, interval: major ? 0.095 : 0.14, rate: major ? 1 : 1.45, distinctive: major };
        priority = major ? 1.42 : 0.95;
      } else {
        const id = vocalIds[(kind === 'death' ? 2 : 0) + team];
        if (kind === 'impact') {
          cue = { id: soldier ? id : undefined, key: soldier ? id + 'Impact' : 'impact', buffer: this.battleBuffers.get('impact')!,
            range: 37, level: soldier ? 0.35 : 0.19, interval: 0.063 };
          priority = 0.88;
        } else {
          if (kind === 'hit' && ((Math.imul(soldier, 11) + n) % 7) >= 3) continue;
          cue = { id, key: id, buffer: this.reactionBuffer(id), range: kind === 'death' ? 43 : 30,
            level: kind === 'death' ? 0.57 : 0.49, interval: 0, soldier };
          priority = kind === 'death' ? 1.26 : 1.05;
        }
      }
      const audible = this.listener.gain(x, y, z, cue.range!);
      const volume = cue.id ? this.volumes[cue.id] / 100 : 1;
      const level = audible * cue.level * volume;
      if (level < 0.008) continue;
      const onScreen = this.listener.visible(x, y, z) ? 1.15 : 1;
      cue.point = { x, y, z };
      candidates.push({ cue, score: level * priority * onScreen });
    }
    candidates.sort((a, b) => b.score - a.score);
    for (const { cue } of candidates) {
      const point = cue.point;
      if (!cue.soldier || !point) { this.start(cue); continue; }
      if (activeVocals >= limit || this.vocalStarts.length >= limit) continue;
      if (this.vocalStarts.some(start => (start.soldier === cue.soldier && now - start.at < 0.8)
        || (now - start.at < 0.16 && Math.hypot(point.x - start.x, point.y - start.y, point.z - start.z) < 2.5))) continue;
      if (this.start(cue)) { activeVocals++; this.vocalStarts.push({ ...point, at: now, soldier: cue.soldier }); }
    }

    const bed = this.pockets.update(now, this.listener);
    this.updateLoops(this.bedLoops, this.bank ? bed.map(({ key, point, level }) =>
      ({ key, point, level, buffer: this.bank!.bed, range: 35, interval: 0 })) : [], now);
    const engines: { cue: Cue; score: number }[] = [];
    if (sim.result === 'running') for (let n = 0; n < fleet.count; n++) {
      const v = fleet.active[n], speed = fleet.speed(v), key = String(fleet.id[v]);
      const x = fleet.x[v], y = fleet.y[v] + 0.7, z = fleet.z[v];
      const loop = this.engineLoops.get(key);
      if (loop) loop.voice.cue.point = { x, y, z };
      if (speed < 0.3 || fleet.seat(v, DRIVER) < 0) continue;
      const level = Math.min(0.11, 0.036 + speed * 0.008);
      const score = level * this.listener.gain(x, y, z, 27);
      if (score < 0.008) continue;
      engines.push({ score, cue: { key, point: { x, y, z }, level,
        buffer: this.battleBuffers.get('engine')!, range: 27, interval: 0, rate: Math.min(1.7, 0.75 + speed * 0.08) } });
    }
    engines.sort((a, b) => b.score - a.score);
    this.updateLoops(this.engineLoops, engines.slice(0, 2).map(({ cue }) => cue), now);
  }

  private updateLoops(loops: Map<string, Loop>, wanted: Cue[], now: number) {
    for (const [key, loop] of loops) {
      if (wanted.some(cue => cue.key === key)) continue;
      if (now - loop.lastWanted > 0.5) {
        loop.voice.source.stop(); this.release(loop.voice); loops.delete(key);
      } else this.spatialize(loop.voice, now, 0, 0.13);
    }
    for (const cue of wanted) {
      const loop = loops.get(cue.key);
      if (loop) {
        loop.lastWanted = now; loop.voice.cue = cue;
        this.spatialize(loop.voice, now, cue.level, 0.13);
        if (cue.rate) loop.voice.source.playbackRate.setTargetAtTime(cue.rate, now, 0.13);
      } else if (loops.size < 2) {
        const voice = this.start(cue, false, true);
        if (voice) loops.set(cue.key, { voice, lastWanted: now });
      }
    }
  }

  private spatialize(voice: Voice, now: number, level = voice.cue.level, glide = 0.04) {
    const { point, range } = voice.cue;
    if (!point || !range) return;
    voice.gain.gain.setTargetAtTime(level * this.listener.gain(point.x, point.y, point.z, range), now, glide);
    voice.pan.pan.setTargetAtTime(this.listener.pan(point.x, point.y, point.z), now, glide);
  }

  private start(cue: Cue, preview = false, loop = false) {
    const context = this.context, { id, key, point, range } = cue;
    if (this.disposed || this.isMuted || document.hidden || context?.state !== 'running' || id && this.volumes[id] === 0 || audioPreferences.effectsVolume === 0) return;
    const now = context.currentTime;
    if (!preview && !loop && now < (this.nextPlay.get(key) ?? 0)) return;
    if (this.voices.size >= (cue.distinctive ? VOICE_LIMIT : VOICE_LIMIT - DISTINCTIVE_HEADROOM)) return;
    const level = point && range ? cue.level * this.listener.gain(point.x, point.y, point.z, range) : cue.level;
    if (level < 0.005) return;
    const source = context.createBufferSource(), gain = context.createGain(), pan = context.createStereoPanner();
    source.buffer = cue.buffer; source.loop = loop;
    source.playbackRate.value = preview ? 1 : (cue.rate ?? 1) * (loop ? 1 : 0.94 + Math.random() * 0.12);
    gain.gain.value = loop ? 0 : level;
    pan.pan.value = point ? this.listener.pan(point.x, point.y, point.z) : 0;
    source.connect(gain); gain.connect(pan); pan.connect(id ? this.channels.get(id)! : this.compressor!);
    const voice: Voice = { source, gain, pan, cue }; this.voices.add(voice);
    source.onended = () => this.release(voice);
    source.start(0, loop ? Math.random() * cue.buffer.duration : 0);
    if (loop) this.spatialize(voice, now, cue.level, 0.13);
    else this.nextPlay.set(key, now + cue.interval);
    if (id) this.played[id]++;
    if (key === 'sniper') this.sniperShots++;
    return voice;
  }

  private release(voice: Voice) {
    voice.source.onended = null; voice.source.disconnect(); voice.gain.disconnect(); voice.pan.disconnect();
    this.voices.delete(voice);
  }

  private stopEffects() {
    for (const voice of this.voices) { voice.source.stop(); this.release(voice); }
    this.nextPlay.clear(); this.vocalStarts.length = 0; this.bedLoops.clear(); this.engineLoops.clear(); this.pockets.clear();
  }

  stop() { this.stopEffects(); this.stopMusic(); }

  snapshot() {
    return { state: this.state, activeVoices: this.voices.size, activeVocals: [...this.voices].filter(voice => voice.cue.soldier).length,
      vocalStarts: this.vocalStarts.length, bedLayers: this.bedLoops.size, bundledReactions: !!this.bank,
      played: { ...this.played }, sniperShots: this.sniperShots, volumes: { ...this.volumes } };
  }

  dispose() {
    this.unsubscribePreferences(); this.gestures.abort();
    this.disposed = true; this.stop();
    for (const channel of this.channels.values()) channel.disconnect();
    for (const node of [this.compressor, this.output, this.themeCompressor, this.themeOutput]) node?.disconnect();
    // The engine itself is shared (audio-bus.ts) and stays open.
    this.context?.removeEventListener('statechange', this.stateChanged);
  }
}
