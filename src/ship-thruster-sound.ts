import { audioPreferences } from './audio-preferences.ts';

/**
 * The dropship's thrusters, heard from inside the hold (dev ramp prototype, with ship-camera.ts): a low, soft rumble
 * that is always there while hovering and swells, brightens and rises a little in pitch as the ship works harder.
 *
 * Synthesized (no downloads): looping white noise through two low-pass filters for the roar, and a quiet low hum for
 * the engine's body. update() takes the throttle (0 hovering, 1 full thrust) every frame; the levels glide to it.
 * Silent while the game is muted. The browser only allows sound after a tap or key press, so it starts on the first.
 */

/** Roar level and low-pass cutoff (Hz) at hover and at full thrust. */
const ROAR_IDLE = 0.05, ROAR_FULL = 0.34;
const CUTOFF_IDLE = 140, CUTOFF_FULL = 520;
/** Hum level and pitch (Hz) at hover and at full thrust. */
const HUM_IDLE = 0.018, HUM_FULL = 0.06;
const HUM_PITCH_IDLE = 41, HUM_PITCH_FULL = 52;
/** Overall level, kept low: a background presence, under the music and effects. */
const MASTER = 0.5;
/** Seconds for the sound to follow the throttle; the throttle itself already eases with the ship. */
const GLIDE = 0.12;
/** Fade in when the sound starts, and out when muted or disposed (seconds). */
const FADE = 0.6;

export class ShipThrusterSound {
  private context?: AudioContext;
  private master?: GainNode;
  private roar?: GainNode;
  private filters: BiquadFilterNode[] = [];
  private hum?: GainNode;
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
    const context = this.context;
    if (!context || context.state !== 'running') return;
    const t = this.throttle, now = context.currentTime;
    // Loudness follows the cube of the throttle: middling speeds stay near the hover level and only full thrust roars
    // (user, 2026-12-12: louder peak, quieter at median speed). Brightness follows the square, for the same shape.
    const swell = t * t * t;
    this.roar!.gain.setTargetAtTime(ROAR_IDLE + (ROAR_FULL - ROAR_IDLE) * swell, now, GLIDE);
    const cutoff = CUTOFF_IDLE * (CUTOFF_FULL / CUTOFF_IDLE) ** (t * t);
    for (const filter of this.filters) filter.frequency.setTargetAtTime(cutoff, now, GLIDE);
    this.hum!.gain.setTargetAtTime(HUM_IDLE + (HUM_FULL - HUM_IDLE) * swell, now, GLIDE);
    this.humOscillator!.frequency.setTargetAtTime(HUM_PITCH_IDLE + (HUM_PITCH_FULL - HUM_PITCH_IDLE) * t, now, GLIDE * 3);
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

    // Roar: 4 s of white noise looped (the seam is inaudible in noise), low-passed twice for a deep, steep rumble.
    const length = context.sampleRate * 4, buffer = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    const noise = context.createBufferSource();
    noise.buffer = buffer; noise.loop = true;
    let node: AudioNode = noise;
    for (let n = 0; n < 2; n++) {
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = CUTOFF_IDLE; filter.Q.value = 0.5;
      node.connect(filter); node = filter; this.filters.push(filter);
    }
    const roar = this.roar = context.createGain();
    roar.gain.value = ROAR_IDLE;
    node.connect(roar); roar.connect(master);

    // Hum: a soft triangle low in the mix, with a slow flutter so it breathes rather than drones.
    const hum = this.hum = context.createGain();
    hum.gain.value = HUM_IDLE;
    const oscillator = this.humOscillator = context.createOscillator();
    oscillator.type = 'triangle'; oscillator.frequency.value = HUM_PITCH_IDLE;
    const flutter = context.createOscillator(), depth = context.createGain();
    flutter.frequency.value = 0.37; depth.gain.value = 1.2;
    flutter.connect(depth); depth.connect(oscillator.frequency);
    oscillator.connect(hum); hum.connect(master);

    this.sources = [noise, oscillator, flutter];
    for (const source of this.sources) source.start();
    this.update(this.throttle);
  }
}
