import { audioPreferences } from './audio-preferences.ts';

/**
 * The dropship's thrusters, heard from inside the hold (dev ramp prototype, with ship-camera.ts): a steady engine
 * rumble while hovering that opens into a jet roar, with a spooling turbine whine, as the ship works harder.
 *
 * Synthesized (no downloads), in layers fed by one loop of white noise and a few oscillators:
 *   rumble  noise low-passed at a fixed 180 Hz: the engines' body, always there.
 *   roar    noise band-passed around 1 kHz: the broad jet roar that thrust brings up.
 *   hiss    noise high-passed: exhaust hiss on top at full thrust.
 *   whine   two sines at an inharmonic ratio, like turbine blades, whose pitch spools up and down behind the throttle.
 *   hum     a low triangle with a slow flutter, under everything.
 * The filters barely move (a filter sweeping over low noise is what sounds like wind on a microphone); thrust changes
 * the balance between the layers instead. update() takes the throttle (0 hovering, 1 full thrust) every frame.
 * Silent while the game is muted. The browser only allows sound after a tap or key press, so it starts on the first.
 */

/**
 * Each layer's level at hover and at full thrust. Loudness follows the cube of the throttle, so middling speeds stay
 * near the hover level and only full thrust roars (user, 2026-12-12: louder peak, quieter at median speed).
 */
const RUMBLE = [0.05, 0.11], ROAR = [0.004, 0.14], HISS = [0.0005, 0.02], WHINE = [0.0015, 0.008], HUM = [0.018, 0.05];
/** Roar band centre (Hz), rising a little with thrust. */
const ROAR_CENTRE = [750, 1300];
/** Turbine whine pitch (Hz) at idle and full spool; the second blade tone sits at WHINE_RATIO above it. */
const WHINE_PITCH = [1500, 2700], WHINE_RATIO = 1.414;
/** Hum pitch (Hz) at hover and at full thrust. */
const HUM_PITCH = [41, 52];
/** Overall level, kept low: a background presence, under the music and effects. */
const MASTER = 0.5;
/** Seconds for the levels to follow the throttle (it already eases with the ship), and for the turbine to spool. */
const GLIDE = 0.12, SPOOL = 0.7;
/** Fade in when the sound starts, and out when muted or disposed (seconds). */
const FADE = 0.6;

const mix = ([idle, full]: number[], amount: number) => idle + (full - idle) * amount;

export class ShipThrusterSound {
  private context?: AudioContext;
  private master?: GainNode;
  private layers?: { rumble: GainNode; roar: GainNode; hiss: GainNode; whine: GainNode; hum: GainNode };
  private roarBand?: BiquadFilterNode;
  private blades: OscillatorNode[] = [];
  private humOscillator?: OscillatorNode;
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
      this.master.gain.setTargetAtTime(audioPreferences.muted ? 0 : MASTER, this.context.currentTime, FADE / 4);
      if (!audioPreferences.muted) void this.context.resume().catch(() => {});
    });
    // Start now only if the page has already had a tap or key press; otherwise the browser would refuse (and warn).
    if (navigator.userActivation?.hasBeenActive) this.start();
  }

  /** Called with the ship's throttle every frame: 0 hovering, 1 full thrust. */
  update(throttle: number) {
    this.throttle = Math.max(0, Math.min(1, throttle));
    const context = this.context, layers = this.layers;
    if (!context || !layers || context.state !== 'running') return;
    const t = this.throttle, now = context.currentTime, swell = t * t * t;
    layers.rumble.gain.setTargetAtTime(mix(RUMBLE, swell), now, GLIDE);
    layers.roar.gain.setTargetAtTime(mix(ROAR, swell), now, GLIDE);
    layers.hiss.gain.setTargetAtTime(mix(HISS, swell), now, GLIDE);
    layers.hum.gain.setTargetAtTime(mix(HUM, swell), now, GLIDE);
    layers.whine.gain.setTargetAtTime(mix(WHINE, t * t), now, SPOOL);
    this.roarBand!.frequency.setTargetAtTime(mix(ROAR_CENTRE, t * t), now, GLIDE);
    const pitch = mix(WHINE_PITCH, t);
    this.blades[0].frequency.setTargetAtTime(pitch, now, SPOOL);
    this.blades[1].frequency.setTargetAtTime(pitch * WHINE_RATIO, now, SPOOL);
    this.humOscillator!.frequency.setTargetAtTime(mix(HUM_PITCH, t), now, GLIDE * 3);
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
    const master = this.master = context.createGain();
    master.gain.setValueAtTime(0, context.currentTime);
    master.gain.setTargetAtTime(MASTER, context.currentTime, FADE / 3);
    master.connect(context.destination);
    const layer = (level: number) => { const gain = context.createGain(); gain.gain.value = level; gain.connect(master); return gain; };
    const filter = (type: BiquadFilterType, frequency: number, q: number) => {
      const node = context.createBiquadFilter(); node.type = type; node.frequency.value = frequency; node.Q.value = q; return node;
    };

    // 4 s of white noise looped (the seam is inaudible in noise), different in each ear for width.
    const length = context.sampleRate * 4, buffer = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    const noise = context.createBufferSource();
    noise.buffer = buffer; noise.loop = true;

    const rumble = layer(RUMBLE[0]), roar = layer(ROAR[0]), hiss = layer(HISS[0]), whine = layer(WHINE[0]), hum = layer(HUM[0]);
    // Rumble: two fixed low-passes, steep, so it is a deep steady bed rather than a gusty one.
    const low = [filter('lowpass', 180, 0.5), filter('lowpass', 180, 0.5)];
    noise.connect(low[0]); low[0].connect(low[1]); low[1].connect(rumble);
    // Roar: a wide band in the middle, where a jet's noise is loudest.
    const band = this.roarBand = filter('bandpass', ROAR_CENTRE[0], 0.6);
    noise.connect(band); band.connect(roar);
    const high = filter('highpass', 3500, 0.7);
    noise.connect(high); high.connect(hiss);

    // Whine: two sine blade tones, with a fast shimmer in pitch so they sound mechanical rather than electronic.
    const shimmer = context.createOscillator(), shimmerDepth = context.createGain();
    shimmer.frequency.value = 7.3; shimmerDepth.gain.value = 6;
    shimmer.connect(shimmerDepth);
    this.blades = [WHINE_PITCH[0], WHINE_PITCH[0] * WHINE_RATIO].map(pitch => {
      const blade = context.createOscillator();
      blade.type = 'sine'; blade.frequency.value = pitch;
      shimmerDepth.connect(blade.frequency); blade.connect(whine);
      return blade;
    });

    // Hum: a soft triangle low in the mix, with a slow flutter so it breathes rather than drones.
    const oscillator = this.humOscillator = context.createOscillator();
    oscillator.type = 'triangle'; oscillator.frequency.value = HUM_PITCH[0];
    const flutter = context.createOscillator(), depth = context.createGain();
    flutter.frequency.value = 0.37; depth.gain.value = 1.2;
    flutter.connect(depth); depth.connect(oscillator.frequency);
    oscillator.connect(hum);

    this.layers = { rumble, roar, hiss, whine, hum };
    this.sources = [noise, oscillator, flutter, shimmer, ...this.blades];
    for (const source of this.sources) source.start();
    this.update(this.throttle);
  }
}
