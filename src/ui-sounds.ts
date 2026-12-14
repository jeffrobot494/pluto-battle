import type { CockpitEvent } from './hatch-deploy.ts';
import { audioBus, effectsAudible, resumeAudio } from './audio-bus.ts';

/** Short synthesized menu feedback sounds (no downloads), on the shared effects bus (audio-bus.ts). */
/** Every menu sound connects here: the effects bus, which applies mute and the Sound effects slider. */
let output: GainNode;

function audio() {
  if (!effectsAudible()) return undefined;
  const bus = audioBus();
  if (!bus) return undefined;
  output = bus.effects;
  void resumeAudio().catch(() => {});
  return bus.context;
}

/** One soft square-wave blip: pitch in Hz, start offset and length in seconds. */
function blip(ctx: AudioContext, frequency: number, at: number, length: number, level: number) {
  const start = ctx.currentTime + at, osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = 'square'; osc.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(level, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain); gain.connect(output);
  osc.start(start); osc.stop(start + length + 0.02);
}

/** Armory recruitment: a rising two-note chirp, three notes for a batch of 10. Call inside the click (a user gesture). */
export function playRecruitSound(count: number) {
  const ctx = audio();
  if (!ctx) return;
  const notes = count >= 10 ? [660, 880, 1320] : [660, 990];
  notes.forEach((frequency, index) => blip(ctx, frequency, index * 0.065, 0.11, 0.07));
}

let lastDenied = -Infinity;
/**
 * A tap the game refuses (no credits, a tile that cannot be used, ground inside an enemy no-deploy zone): a short low
 * "burp", a sawtooth sliding down an octave through a closing low-pass, with a fast flutter for the gurgle.
 * Rapid repeated taps share one burp rather than stacking.
 */
export function playDeniedSound() {
  const ctx = audio();
  if (!ctx || ctx.currentTime - lastDenied < 0.12) return;
  const start = lastDenied = ctx.currentTime, length = 0.17;
  const osc = ctx.createOscillator(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(185, start);
  osc.frequency.exponentialRampToValueAtTime(90, start + length);
  filter.type = 'lowpass'; filter.Q.value = 6;
  filter.frequency.setValueAtTime(860, start);
  filter.frequency.exponentialRampToValueAtTime(270, start + length);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.24, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  // Flutter: a 28 Hz wobble on the level.
  const lfo = ctx.createOscillator(), depth = ctx.createGain(), flutter = ctx.createGain();
  lfo.frequency.value = 28; depth.gain.value = 0.45; flutter.gain.value = 1;
  lfo.connect(depth); depth.connect(flutter.gain);
  osc.connect(filter); filter.connect(flutter); flutter.connect(gain); gain.connect(output);
  osc.start(start); lfo.start(start);
  osc.stop(start + length + 0.02); lfo.stop(start + length + 0.02);
}

/** One decaying sine partial, for the bell part of the purchase sound. */
function bell(ctx: AudioContext, frequency: number, at: number, length: number, level: number) {
  const start = ctx.currentTime + at, osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = 'sine'; osc.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(level, start + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain); gain.connect(output);
  osc.start(start); osc.stop(start + length + 0.02);
}

/** Squad equipment purchase: a cash-register "cha-ching" (a noisy drawer clack, then a bright two-note bell). Call inside the tap. */
export function playPurchaseSound() {
  const ctx = audio();
  if (!ctx) return;
  // "Cha": a short band-passed noise burst.
  const length = Math.ceil(ctx.sampleRate * 0.06), buffer = ctx.createBuffer(1, length, ctx.sampleRate), data = buffer.getChannelData(0);
  let seed = 9127;
  for (let i = 0; i < length; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; data[i] = (seed / 2147483648 - 1) * (1 - i / length); }
  const noise = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
  noise.buffer = buffer; filter.type = 'bandpass'; filter.frequency.value = 3200; filter.Q.value = 1.2; gain.gain.value = 0.16;
  noise.connect(filter); filter.connect(gain); gain.connect(output); noise.start();
  // "Ching": two bell strikes with inharmonic partials.
  for (const [at, root] of [[0.07, 1568], [0.14, 2093]] as const) {
    bell(ctx, root, at, 0.55, 0.06); bell(ctx, root * 2.76, at, 0.25, 0.02); bell(ctx, root * 5.4, at, 0.1, 0.01);
  }
}

/** Short pitch sweeps. Every voice has a finite stop time, including after mute. */
function sweep(ctx: AudioContext, wave: OscillatorType, from: number, to: number, length: number, level: number, delay = 0) {
  const start = ctx.currentTime + delay, osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(to, start + length);
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(level, start + Math.min(0.025, length * 0.06));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain); gain.connect(output);
  osc.start(start); osc.stop(start + length);
  return osc;
}

/** Spool up, then pass through the gate. Only for an accepted trip. */
export function playGateSound() {
  try {
    const ctx = audio();
    if (!ctx) return;
    sweep(ctx, 'triangle', 148, 870, 0.72, 0.095);
    sweep(ctx, 'sine', 510, 74, 0.65, 0.125, 0.37);
  } catch { /* Travel never depends on audio. */ }
}

/** A short burst of filtered noise (the vortex's crackles), on the effects bus. */
function crackle(ctx: AudioContext, at: number, length: number, level: number, frequency: number) {
  const samples = Math.ceil(ctx.sampleRate * length), buffer = ctx.createBuffer(1, samples, ctx.sampleRate), data = buffer.getChannelData(0);
  let seed = Math.floor(frequency * 7919) >>> 0;
  for (let i = 0; i < samples; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    // Spiky: most samples near zero, a few full-scale snaps.
    const r = seed / 2147483648 - 1;
    data[i] = r * r * r * (1 - i / samples);
  }
  const start = ctx.currentTime + at, noise = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
  noise.buffer = buffer; filter.type = 'highpass'; filter.frequency.value = frequency; gain.gain.value = level;
  noise.connect(filter); filter.connect(gain); gain.connect(output);
  noise.start(start); noise.stop(start + length + 0.02);
}

/**
 * The jump vortex opening (menu-ship/jump-vortex.js): a low swirl that rises as it engulfs the view, with electric
 * crackles while the green lightning strikes. Call inside the Attack tap. `playJumpBurst` is the "pow" as it blows open.
 */
export function playJumpSound(seconds = 1.2) {
  try {
    const ctx = audio();
    if (!ctx) return;
    sweep(ctx, 'sawtooth', 48, 96, seconds + 0.3, 0.05);
    sweep(ctx, 'sine', 70, 140, seconds + 0.3, 0.12);
    sweep(ctx, 'triangle', 220, 660, seconds * 0.9, 0.03, 0.1);
    for (let i = 0; i < 7; i++) crackle(ctx, seconds * 0.4 + i * seconds * 0.11 + (i % 3) * 0.03, 0.05 + (i % 2) * 0.04, 0.22, 1800 + i * 450);
  } catch { /* Travel never depends on audio. */ }
}
export function playJumpBurst() {
  try {
    const ctx = audio();
    if (!ctx) return;
    sweep(ctx, 'sine', 150, 38, 0.45, 0.32);
    sweep(ctx, 'triangle', 900, 120, 0.25, 0.05);
    crackle(ctx, 0, 0.18, 0.3, 1200);
  } catch { /* Travel never depends on audio. */ }
}

/** One cockpit owns its cue tails and rate limits. Fast streams coalesce irrespective of the simulation tick rate. */
export class CockpitSound {
  private sources = new Set<OscillatorNode>();
  private last = new Map<string, number>();

  play(event: CockpitEvent) {
    if (event.type === 'stream' || event.type === 'denied') return;
    try {
      const ctx = audio();
      if (!ctx) return;
      const now = ctx.currentTime;
      if (now - (this.last.get(event.type) ?? -Infinity) < (event.type === 'landing' ? 0.15 : 0.08)) return;
      this.last.set(event.type, now);
      const cue = (wave: OscillatorType, from: number, to: number, length: number, level: number, delay = 0) => {
        const source = sweep(ctx, wave, from, to, length, level, delay);
        this.sources.add(source);
        source.onended = () => this.sources.delete(source);
      };
      switch (event.type) {
        case 'select': {
          const pitch = event.category === 'sniper' ? 820 : event.category === 'rocket' ? 430 : 610;
          cue('triangle', pitch, pitch * 1.45, 0.1, 0.075);
          break;
        }
        case 'target': cue('sine', 760, 990, 0.075, 0.055); break;
        case 'launch':
          // A short two-part latch on a new press, then a pitched departure on the stream.
          if (!event.streamed) {
            cue('triangle', 1180, 255, 0.052, 0.12);
            cue('sine', 350, 93, 0.115, 0.155, 0.021);
          }
          cue('triangle', 1110 + Math.random() * 175, 345, 0.155, event.streamed ? 0.045 : 0.072, 0.025);
          break;
        case 'landing': cue('sine', 264, 105, 0.13, 0.056); break;
        case 'ability':
          // An ability key: LAUNCH's two-part latch going down; a lighter, rising click coming back up.
          if (event.selected) { cue('triangle', 1180, 255, 0.052, 0.1); cue('sine', 350, 93, 0.115, 0.13, 0.021); }
          else cue('triangle', 420, 760, 0.06, 0.06);
          break;
        case 'cast': cue('triangle', 980, 240, 0.08, 0.08); cue('sine', 260, 70, 0.18, 0.12, 0.02); break;
      }
    } catch { /* Feedback cannot interrupt a committed jump. */ }
  }

  dispose() {
    for (const source of this.sources) { source.stop(); source.disconnect(); }
    this.sources.clear();
  }
}
