import { audioPreferences } from './audio-preferences.ts';

/** Short synthesized menu feedback sounds (no downloads). Silent while the game is muted. */
let context: AudioContext | undefined;

function audio() {
  if (audioPreferences.muted || typeof AudioContext === 'undefined') return undefined;
  try {
    context ??= new AudioContext({ latencyHint: 'interactive' });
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
  osc.connect(gain); gain.connect(ctx.destination);
  osc.start(start); osc.stop(start + length + 0.02);
}

/** Armory recruitment: a rising two-note chirp, three notes for a batch of 10. Call inside the click (a user gesture). */
export function playRecruitSound(count: number) {
  const ctx = audio();
  if (!ctx) return;
  const notes = count >= 10 ? [660, 880, 1320] : [660, 990];
  notes.forEach((frequency, index) => blip(ctx, frequency, index * 0.065, 0.11, 0.07));
}

/** A click on a disabled or failed purchase: one low blip. */
export function playDeniedSound() {
  const ctx = audio();
  if (ctx) blip(ctx, 180, 0, 0.14, 0.06);
}
