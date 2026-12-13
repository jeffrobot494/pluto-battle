import { audioPreferences } from './audio-preferences.ts';

/** Short synthesized menu feedback sounds (no downloads). Silent while the game is muted. */
let context: AudioContext | undefined;
/** Every menu sound connects here, scaled by the player's sound-effects level. */
let output: GainNode;

function audio() {
  if (audioPreferences.muted || audioPreferences.effectsVolume === 0 || typeof AudioContext === 'undefined') return undefined;
  try {
    if (!context) {
      context = new AudioContext({ latencyHint: 'interactive' });
      output = context.createGain(); output.connect(context.destination);
    }
    output.gain.value = audioPreferences.effectsVolume / 100;
    if (context.state !== 'running') void context.resume().catch(() => {});
    return context;
  } catch { return undefined; }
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

/**
 * Hatch deployment's green buzzer (dev prototype, ?ramp): a short game-show buzz, two detuned square waves through a
 * low-pass, with a hard start and a quick fade. Call inside the press (a user gesture).
 */
export function playBuzzerSound() {
  const ctx = audio();
  if (!ctx) return;
  const start = ctx.currentTime, length = 0.22, filter = ctx.createBiquadFilter(), gain = ctx.createGain();
  filter.type = 'lowpass'; filter.frequency.value = 1900; filter.Q.value = 2;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.11, start + 0.006);
  gain.gain.setValueAtTime(0.11, start + length * 0.6);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  filter.connect(gain); gain.connect(output);
  for (const frequency of [196, 203.5]) {
    const osc = ctx.createOscillator();
    osc.type = 'square'; osc.frequency.value = frequency;
    osc.connect(filter); osc.start(start); osc.stop(start + length + 0.02);
  }
}

let lastJump = -Infinity;
/** One soldier leaving the hatch: a quick falling whistle. A fast stream shares one every 70 ms. */
export function playJumpSound() {
  const ctx = audio();
  if (!ctx || ctx.currentTime - lastJump < 0.07) return;
  const start = lastJump = ctx.currentTime, length = 0.16, osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(1250 + Math.random() * 200, start);
  osc.frequency.exponentialRampToValueAtTime(420, start + length);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.05, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain); gain.connect(output);
  osc.start(start); osc.stop(start + length + 0.02);
}
