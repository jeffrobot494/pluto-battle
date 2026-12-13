export const SOUND_EFFECTS = [
  { id: 'laser', label: 'Weapon firing', volume: 30, duration: 0.18, interval: 0.045 },
  { id: 'plutonianHit', label: 'Plutonian hit', volume: 55, duration: 0.24, interval: 0.075 },
  { id: 'sectoidHit', label: 'Sectoid hit', volume: 55, duration: 0.27, interval: 0.075 },
  { id: 'plutonianDeath', label: 'Plutonian dying', volume: 70, duration: 0.65, interval: 0.12 },
  { id: 'sectoidDeath', label: 'Sectoid dying', volume: 70, duration: 0.76, interval: 0.12 },
  { id: 'firework', label: 'Fireworks', volume: 55, duration: 0.7, interval: 0.09 },
  { id: 'purchase', label: 'Purchases', volume: 50, duration: 0.34, interval: 0.07 },
  // The end-of-battle themes share this channel; previewing it plays the victory fanfare.
  { id: 'music', label: 'Music', volume: 50, duration: 4.6, interval: 0 },
] as const;
export type MusicTrack = 'victory' | 'defeat';
export type SoundId = typeof SOUND_EFFECTS[number]['id'];

/** Original, reusable PCM effects. No downloads or per-shot synthesis. */
export function synthesizeEffect(id: SoundId, sampleRate: number): Float32Array {
  if (id === 'music') return synthesizeMusic('victory', sampleRate);
  if (id === 'firework') return normalize(synthesizeFirework(sampleRate), sampleRate);
  if (id === 'purchase') return normalize(synthesizePurchase(sampleRate), sampleRate);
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

export function synthesizeBattleEffect(kind: 'impact' | 'explosion' | 'engine', rate: number) {
  const duration = kind === 'engine' ? 1 : kind === 'impact' ? 0.15 : 0.8;
  const samples = new Float32Array(Math.ceil(duration * rate));
  let seed = 57883, low = 0, phase = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate, turn = 2 * Math.PI * t;
    if (kind === 'engine') {
      const cycles = 76 * turn + 0.9 * Math.sin(3 * turn);
      samples[i] = (0.49 * Math.sin(cycles) + 0.25 * Math.sin(2 * cycles) + 0.20 * Math.sin(3 * cycles))
        * (0.82 + 0.18 * Math.sin(5 * turn));
      continue;
    }
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    low += (noise - low) * Math.min(1, (kind === 'impact' ? 8500 : 2100) / rate);
    const explosion = kind === 'explosion';
    phase += 2 * Math.PI * ((explosion ? 48 : 115) + (explosion ? 129 : 400) * Math.exp(-t * 38)) / rate;
    const thud = Math.sin(phase) + 0.38 * Math.sin(phase * 2);
    samples[i] = (thud * 0.28 + low * (explosion ? 1.65 : 0.9) + noise * Math.exp(-t * 125) * 0.3)
      * Math.exp(-t * (explosion ? 7.4 : 33));
  }
  return kind === 'engine' ? samples : normalize(samples, rate);
}

export const SNIPER_SHOT_SECONDS = 0.34;
/**
 * The sniper rifle's kinetic report, played on the weapon-firing channel: a bright supersonic crack, a short
 * mechanical clack, a low recoil thump with a mid-range punch phone speakers can carry, and a quick dark tail.
 */
export function synthesizeSniperShot(sampleRate: number) {
  const samples = new Float32Array(Math.ceil(SNIPER_SHOT_SECONDS * sampleRate));
  let seed = 51277, previous = 0, low = 0, mid = 0, thump = 0, punch = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    // First difference of white noise: a thin, hard-edged crack.
    const crack = (noise - previous) * 0.5; previous = noise;
    low += (noise - low) * 0.06; mid += (noise - mid) * 0.45;
    thump += Math.PI * 2 * (68 + 90 * Math.exp(-t * 40)) / sampleRate;
    punch += Math.PI * 2 * (210 + 260 * Math.exp(-t * 60)) / sampleRate;
    const clack = Math.sin(Math.PI * 2 * 2350 * t) * Math.exp(-Math.max(0, t - 0.012) * 260) * (t > 0.012 ? 1 : 0);
    samples[i] = crack * Math.exp(-t * 120) * 1.8
      // Band-limited blast noise where small speakers are loudest.
      + (mid - low) * Math.exp(-t * 60) * 1.3
      + clack * 0.45
      + Math.sin(thump) * Math.exp(-t * 18) * 0.45
      + Math.sin(punch) * Math.exp(-t * 30) * 0.75
      + low * Math.exp(-t * 14) * 0.9;
  }
  return normalize(samples, sampleRate);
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

/** A purchase: two quick, bright coin chimes (a rising fourth) with a metallic shimmer. */
function synthesizePurchase(sampleRate: number) {
  const duration = SOUND_EFFECTS.find(effect => effect.id === 'purchase')!.duration;
  const samples = new Float32Array(Math.ceil(duration * sampleRate));
  for (const [start, frequency, gain] of [[0, 1318.5, 0.75], [0.075, 1760, 1]] as const) {
    const first = Math.floor(start * sampleRate);
    for (let i = first; i < samples.length; i++) {
      const t = (i - first) / sampleRate, w = Math.PI * 2 * frequency * t;
      // Inharmonic partials give the struck-metal ring of a coin.
      const tone = Math.sin(w) + Math.sin(w * 2.76) * 0.35 * Math.exp(-t * 30) + Math.sin(w * 5.4) * 0.15 * Math.exp(-t * 60);
      samples[i] += tone * Math.exp(-t * 13) * Math.min(1, t / 0.002) * gain;
    }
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
