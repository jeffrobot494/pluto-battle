import { audioPreferences } from './audio-preferences.ts';

/**
 * The dropship's thrusters, heard from inside the hold (dev ramp prototype, with ship-camera.ts): a steady engine
 * rumble while hovering that opens into a jet roar, with a deep spooling roar under it, as the ship works harder.
 *
 * Synthesized (no downloads), in layers fed by one loop of white noise and a few oscillators:
 *   rumble  noise low-passed at a fixed 180 Hz: the engines' body, always there.
 *   roar    noise band-passed around 1 kHz: the broad jet roar that thrust brings up.
 *   hiss    noise high-passed: exhaust hiss on top at full thrust.
 *   spool   noise in a low band (100-300 Hz) that swells and climbs behind the throttle, lagging like engines spooling
 *           up and down (user, 2026-12-12: a low roar, not a whine).
 *   hum     a low triangle with a slow flutter, under everything.
 * The filters barely move (a filter sweeping over low noise is what sounds like wind on a microphone); thrust changes
 * the balance between the layers instead. update() takes the throttle (0 hovering, 1 full thrust) every frame.
 * Silent while the game is muted. The browser only allows sound after a tap or key press, so it starts on the first.
 */

/**
 * Each layer's level at hover and at full thrust. Loudness follows the cube of the throttle, so middling speeds stay
 * near the hover level and only full thrust roars (user, 2026-12-12: louder peak, quieter at median speed).
 */
const RUMBLE = [0.05, 0.11], ROAR = [0.004, 0.14], HISS = [0.0005, 0.02], SPOOL_LEVEL = [0.003, 0.2], HUM = [0.018, 0.05];
/** Roar band centre (Hz), rising a little with thrust. */
const ROAR_CENTRE = [750, 1300];
/** Spool roar band centre (Hz) at idle and full spool. */
const SPOOL_CENTRE = [100, 300];
/** Hum pitch (Hz) at hover and at full thrust. */
const HUM_PITCH = [41, 52];
/** Overall level, kept low: a background presence, under the music and effects. */
const MASTER = 0.5;
/** Seconds for the levels to follow the throttle (it already eases with the ship), and for the engines to spool. */
const GLIDE = 0.12, SPOOL = 0.7;
/** Fade in when the sound starts, and out when muted or disposed (seconds). */
const FADE = 0.6;

const mix = ([idle, full]: number[], amount: number) => idle + (full - idle) * amount;

export class ShipThrusterSound {
  private context?: AudioContext;
  private master?: GainNode;
  private layers?: { rumble: GainNode; roar: GainNode; hiss: GainNode; spool: GainNode; hum: GainNode };
  private roarBand?: BiquadFilterNode;
  private spoolBand?: BiquadFilterNode;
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
    layers.spool.gain.setTargetAtTime(mix(SPOOL_LEVEL, t * t), now, SPOOL);
    this.roarBand!.frequency.setTargetAtTime(mix(ROAR_CENTRE, t * t), now, GLIDE);
    this.spoolBand!.frequency.setTargetAtTime(mix(SPOOL_CENTRE, t), now, SPOOL);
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

    const rumble = layer(RUMBLE[0]), roar = layer(ROAR[0]), hiss = layer(HISS[0]), spool = layer(SPOOL_LEVEL[0]), hum = layer(HUM[0]);
    // Rumble: two fixed low-passes, steep, so it is a deep steady bed rather than a gusty one.
    const low = [filter('lowpass', 180, 0.5), filter('lowpass', 180, 0.5)];
    noise.connect(low[0]); low[0].connect(low[1]); low[1].connect(rumble);
    // Roar: a wide band in the middle, where a jet's noise is loudest.
    const band = this.roarBand = filter('bandpass', ROAR_CENTRE[0], 0.6);
    noise.connect(band); band.connect(roar);
    const high = filter('highpass', 3500, 0.7);
    noise.connect(high); high.connect(hiss);

    // Spool: a low band of the noise, its centre climbing with the engines, for a deep roar that winds up and down.
    const spoolBand = this.spoolBand = filter('bandpass', SPOOL_CENTRE[0], 1.2);
    noise.connect(spoolBand); spoolBand.connect(spool);

    // Hum: a soft triangle low in the mix, with a slow flutter so it breathes rather than drones.
    const oscillator = this.humOscillator = context.createOscillator();
    oscillator.type = 'triangle'; oscillator.frequency.value = HUM_PITCH[0];
    const flutter = context.createOscillator(), depth = context.createGain();
    flutter.frequency.value = 0.37; depth.gain.value = 1.2;
    flutter.connect(depth); depth.connect(oscillator.frequency);
    oscillator.connect(hum);

    this.layers = { rumble, roar, hiss, spool, hum };
    this.sources = [noise, oscillator, flutter];
    for (const source of this.sources) source.start();
    this.update(this.throttle);
  }
}
