import { audioPreferences } from './audio-preferences.ts';

/**
 * The dropship's thrusters, heard from inside the hold (dev ramp prototype, with ship-camera.ts): a low engine grumble
 * while hovering that opens into a rocket roar, like a missile leaving its silo, as the ship works harder.
 *
 * Smooth filtered noise sounds like wind (user, 2026-12-12, twice), so the roar is built from rough noise instead
 * (rocketNoise): deep noise chopped by fast random turbulence, with a crackle of sharp pops through it, as rocket
 * exhaust is. Two layers play it:
 *   grumble  the rough noise low-passed: the engines idling, always there.
 *   roar     a slower-rumbling version of the noise, driven into saturation (grit, which grows with thrust), kept low by
 *            two low-passes that open only a little with thrust (user, 2026-12-12: an opening low-pass sounds like the
 *            wind picking up; make it low and rumbly, like an explosion), with the bass lifted; it swells and spools up
 *            and down behind the throttle like engines winding up.
 * A compressor at the end lets the peak be loud without clipping. update() takes the throttle (0 hovering, 1 full
 * thrust) every frame. Silent while the game is muted; the sound-effects slider scales it. The browser only allows sound after a tap or key press, so it
 * starts on the first.
 */

/** Grumble level and cutoff (Hz) at hover and at full thrust. */
const GRUMBLE = [0.16, 0.3], GRUMBLE_CUTOFF = [220, 320];
/**
 * Roar level at hover and full thrust. Loudness follows the cube of the throttle, so middling speeds stay near the
 * hover level and only full thrust roars (user, 2026-12-12: louder peak, quieter at median speed).
 */
const ROAR = [0, 1.1];
/** Roar low-pass cutoff (Hz) and saturation drive at idle and full thrust, and its bass lift (dB below ROAR_BASS Hz). */
const ROAR_CUTOFF = [140, 420], ROAR_DRIVE = [1.5, 5], ROAR_BASS = 110, ROAR_BASS_GAIN = 8;
/** Overall level, before the compressor. */
const MASTER = 0.6;
/** Seconds for the grumble to follow the throttle (it already eases with the ship), and for the roar to spool. */
const GLIDE = 0.12, SPOOL = 0.35;
/** Fade in when the sound starts, and out when muted or disposed (seconds). */
const FADE = 0.6;
/**
 * Rough noise: loop length (s), turbulence chop rate (Hz) and depth, crackle pops per second and pop length (s). The
 * idle grumble chops at CHOP_RATE; the roar at the slower ROAR_CHOP_RATE, deeper, so it rolls like a blast's rumble.
 */
const LOOP = 6, CHOP_RATE = 24, CHOP_DEPTH = 1.1, ROAR_CHOP_RATE = 9, ROAR_CHOP_DEPTH = 1.5, CRACKLE_RATE = 90, POP = 0.0006;

const mix = ([idle, full]: number[], amount: number) => idle + (full - idle) * amount;

/** The master level the player's audio settings allow: silent when muted, scaled by the sound-effects slider. */
const level = () => audioPreferences.muted ? 0 : MASTER * audioPreferences.effectsVolume / 100;

/** One-pole low-pass coefficient for a cutoff (Hz). */
const pole = (cutoff: number, sampleRate: number) => 1 - Math.exp(-2 * Math.PI * cutoff / sampleRate);

/** Scales samples to unit RMS. */
function normalize(data: Float32Array) {
  let sum = 0;
  for (const v of data) sum += v * v;
  const scale = 1 / Math.sqrt(sum / data.length || 1);
  for (let i = 0; i < data.length; i++) data[i] *= scale;
}

/**
 * LOOP seconds of rocket exhaust noise, seamless when looped: deep (brown-weighted) noise, chopped by turbulence (random
 * swells and dips CHOP_RATE times a second, rectified so it pulses rather than wavers), plus a crackle of sharp,
 * mostly-positive pops of heavy-tailed size, all softly saturated.
 */
function rocketNoise(sampleRate: number, chopRate: number, chopDepth: number) {
  const fade = Math.floor(sampleRate * 0.25), length = Math.floor(sampleRate * LOOP), total = length + fade;
  const deep = new Float32Array(total), chop = new Float32Array(total), crackle = new Float32Array(total);
  let brown = 0, low = 0, c1 = 0, c2 = 0, pop = 0;
  const lowPole = pole(900, sampleRate), chopPole = pole(chopRate, sampleRate);
  const popDecay = Math.exp(-1 / (POP * sampleRate)), popChance = CRACKLE_RATE / sampleRate;
  for (let i = 0; i < total; i++) {
    const white = Math.random() * 2 - 1;
    brown = brown * 0.996 + white * 0.06;
    low += (white - low) * lowPole;
    deep[i] = brown + low * 0.8;
    c1 += (Math.random() * 2 - 1 - c1) * chopPole; c2 += (c1 - c2) * chopPole;
    chop[i] = c2;
    if (Math.random() < popChance) pop += (Math.random() < 0.85 ? 1 : -1) * (0.4 + 3 * Math.random() ** 3);
    pop *= popDecay;
    crackle[i] = pop;
  }
  normalize(deep); normalize(chop);
  const out = new Float32Array(total);
  for (let i = 0; i < total; i++) out[i] = deep[i] * Math.max(0.12, 1 + chopDepth * chop[i]) * 0.6;
  normalize(crackle);
  for (let i = 0; i < total; i++) out[i] = Math.tanh(out[i] * 0.9 + crackle[i] * 0.35);
  // Seamless loop: the tail crossfades into the head.
  const loop = new Float32Array(length);
  loop.set(out.subarray(0, length));
  for (let i = 0; i < fade; i++) { const k = i / fade; loop[i] = out[i] * Math.sqrt(k) + out[length + i] * Math.sqrt(1 - k); }
  return loop;
}

export class ShipThrusterSound {
  private context?: AudioContext;
  private master?: GainNode;
  private grumble?: { level: GainNode; filter: BiquadFilterNode };
  private roar?: { level: GainNode; drive: GainNode; filters: BiquadFilterNode[] };
  private sources: AudioScheduledSourceNode[] = [];
  private throttle = 0;
  private disposed = false;
  private readonly gestures = new AbortController();
  private readonly unsubscribe: () => void;

  constructor() {
    const start = () => { if (!document.hidden) this.start(); };
    document.addEventListener('pointerdown', start, { capture: true, signal: this.gestures.signal });
    document.addEventListener('keydown', start, { capture: true, signal: this.gestures.signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.context?.suspend().catch(() => {});
      else if (!audioPreferences.muted) void this.context?.resume().catch(() => {});
    }, { signal: this.gestures.signal });
    this.unsubscribe = audioPreferences.subscribe(() => {
      if (!this.context || !this.master) return;
      this.master.gain.setTargetAtTime(level(), this.context.currentTime, FADE / 4);
      if (!audioPreferences.muted) void this.context.resume().catch(() => {});
    });
    // Start now only if the page has already had a tap or key press; otherwise the browser would refuse (and warn).
    if (navigator.userActivation?.hasBeenActive) this.start();
  }

  /** Called with the ship's throttle every frame: 0 hovering, 1 full thrust. */
  update(throttle: number) {
    this.throttle = Math.max(0, Math.min(1, throttle));
    const context = this.context, grumble = this.grumble, roar = this.roar;
    if (!context || !grumble || !roar || context.state !== 'running') return;
    const t = this.throttle, now = context.currentTime, swell = t * t * t;
    grumble.level.gain.setTargetAtTime(mix(GRUMBLE, swell), now, GLIDE);
    grumble.filter.frequency.setTargetAtTime(mix(GRUMBLE_CUTOFF, t), now, GLIDE);
    roar.level.gain.setTargetAtTime(mix(ROAR, swell), now, SPOOL);
    roar.drive.gain.setTargetAtTime(mix(ROAR_DRIVE, t * t), now, SPOOL);
    for (const filter of roar.filters) filter.frequency.setTargetAtTime(mix(ROAR_CUTOFF, t * t), now, SPOOL);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.gestures.abort();
    this.unsubscribe();
    const context = this.context;
    if (!context) return;
    this.master?.gain.setTargetAtTime(0, context.currentTime, FADE / 4);
    setTimeout(() => { for (const source of this.sources) source.stop(); void context.close().catch(() => {}); }, FADE * 1000);
  }

  /** Builds the sound on the first gesture (or resumes it); does nothing while muted. */
  private start() {
    if (this.disposed || audioPreferences.muted || typeof AudioContext === 'undefined') return;
    try {
      if (!this.context) this.build(new AudioContext({ latencyHint: 'playback' }));
      if (this.context!.state !== 'running') void this.context!.resume().catch(() => {});
    } catch { /* Sound is optional. */ }
  }

  private build(context: AudioContext) {
    this.context = context;
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -18; compressor.knee.value = 12; compressor.ratio.value = 4;
    compressor.attack.value = 0.01; compressor.release.value = 0.25;
    compressor.connect(context.destination);
    const master = this.master = context.createGain();
    master.gain.setValueAtTime(0, context.currentTime);
    master.gain.setTargetAtTime(level(), context.currentTime, FADE / 3);
    master.connect(compressor);
    const lowpass = (frequency: number) => {
      const node = context.createBiquadFilter(); node.type = 'lowpass'; node.frequency.value = frequency; node.Q.value = 0.6; return node;
    };

    // The rough noise, different in each ear for width; one loop per layer.
    const noise = (chopRate: number, chopDepth: number) => {
      const buffer = context.createBuffer(2, Math.floor(context.sampleRate * LOOP), context.sampleRate);
      for (let channel = 0; channel < 2; channel++) buffer.getChannelData(channel).set(rocketNoise(context.sampleRate, chopRate, chopDepth));
      return buffer;
    };
    const play = (buffer: AudioBuffer, offset: number) => {
      const source = context.createBufferSource(); source.buffer = buffer; source.loop = true;
      this.sources.push(source); return { source, offset };
    };

    // Grumble: low-passed twice for a deep, steady idle.
    const idle = play(noise(CHOP_RATE, CHOP_DEPTH), 0), grumbleLevel = context.createGain(), grumbleFilter = lowpass(GRUMBLE_CUTOFF[0]), grumbleSteep = lowpass(GRUMBLE_CUTOFF[0]);
    grumbleLevel.gain.value = GRUMBLE[0];
    idle.source.connect(grumbleFilter); grumbleFilter.connect(grumbleSteep); grumbleSteep.connect(grumbleLevel); grumbleLevel.connect(master);
    this.grumble = { level: grumbleLevel, filter: grumbleFilter };

    // Roar: drive into a tanh saturator for grit, then a low-pass that opens with thrust.
    const thrust = play(noise(ROAR_CHOP_RATE, ROAR_CHOP_DEPTH), 0), drive = context.createGain(), shaper = context.createWaveShaper();
    drive.gain.value = ROAR_DRIVE[0];
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((i / (curve.length - 1)) * 6 - 3);
    shaper.curve = curve; shaper.oversample = '2x';
    const roarFilter = lowpass(ROAR_CUTOFF[0]), roarSteep = lowpass(ROAR_CUTOFF[0]), roarLevel = context.createGain();
    const bass = context.createBiquadFilter();
    bass.type = 'lowshelf'; bass.frequency.value = ROAR_BASS; bass.gain.value = ROAR_BASS_GAIN;
    roarLevel.gain.value = ROAR[0];
    // The shaper's curve spans -3..3 of input; scale down into it so the drive gain sets the grit.
    const into = context.createGain(); into.gain.value = 1 / 3;
    thrust.source.connect(drive); drive.connect(into); into.connect(shaper);
    shaper.connect(roarFilter); roarFilter.connect(roarSteep); roarSteep.connect(bass); bass.connect(roarLevel); roarLevel.connect(master);
    this.roar = { level: roarLevel, drive, filters: [roarFilter, roarSteep] };

    for (const { source, offset } of [idle, thrust]) source.start(0, offset);
    this.update(this.throttle);
  }
}
