import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Original, wordless formant synthesis. The bank has four 0.8 s slots per cue, then a 6.4 s loop.
const rate = 22050, slot = 0.8 * rate, bedLength = 8 * slot;
const clips = new Float32Array(16 * slot + bedLength);
const tau = 2 * Math.PI;
let seed = 289334;
function noise() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2147483648 - 1;
}

for (let group = 0; group < 4; group++) for (let variant = 0; variant < 4; variant++) {
  const alien = group % 2 === 1, dying = group >= 2;
  const duration = dying ? [0.49, 0.62, 0.68, 0.54][variant] : [0.16, 0.22, 0.19, 0.23][variant];
  const fundamental = (alien ? 153 : 116) + [16, -9, 9, -16][variant];
  const vowel = [[590, 1120], [390, 950], [690, 1390], [460, 810]][variant];
  const breathy = variant === 1;
  let phase = 0, air = 0, helmet = 0, peak = 0;
  const start = (4 * group + variant) * slot, length = Math.floor(duration * rate);
  for (let i = 0; i < length; i++) {
    const t = i / rate, p = t / duration, white = noise();
    const pitch = fundamental * (1 + 0.52 * Math.sin(Math.PI * Math.min(1, p * 2.05)) - p * (dying ? 0.51 : 0.27))
      * (1 + (alien ? 0.10 : 0.035) * Math.sin(tau * (alien ? 27 : 12) * t)) + white * (alien ? 9 : 3);
    phase += tau * pitch / rate;
    air += (white - air) * 0.24;
    const open = (1 - p) ** 2;
    const f1 = vowel[0] + (dying ? 180 : 90) * open, f2 = vowel[1] + 200 * open;
    let buzz = 0;
    for (let harmonic = 1; harmonic <= 18; harmonic++) {
      const hz = harmonic * pitch;
      const formants = 0.83 * Math.exp(-((hz - f1) ** 2) / 53000) + 0.52 * Math.exp(-((hz - f2) ** 2) / 105000);
      buzz += Math.sin(phase * harmonic) * (formants + 0.12) / Math.sqrt(harmonic);
    }
    let texture = alien ? 0.66 + 0.34 * Math.sin(tau * (dying && variant === 3 ? 39 : 22) * t) : 1;
    if (dying && variant === 3) texture *= 0.76 + 0.24 * Math.sin(tau * 18 * t + 2 * Math.sin(tau * 9 * t));
    const voice = buzz * texture * (breathy ? 0.27 : 0.68) * (1 - 0.78 * p);
    const breath = (air - white * 0.10) * (breathy ? 1.05 : 0.40) * (0.5 + p * 0.5);
    helmet += (voice + breath - helmet) * (alien ? 0.68 : 0.29);
    const attack = Math.min(1, i / (rate * 0.015)), release = Math.min(1, (length - 1 - i) / (rate * 0.07));
    const value = Math.tanh(helmet * (alien ? 2.4 : 1.6)) * attack * release;
    clips[start + i] = value; peak = Math.max(peak, Math.abs(value));
  }
  for (let i = 0; i < length; i++) clips[start + i] *= 0.66 / peak;
}

// Scatter softened reports and distant shouts across the seam as well as the middle of the loop.
const bedStart = 16 * slot;
for (let event = 0; event < 47; event++) {
  const at = Math.floor((noise() * 0.5 + 0.5) * bedLength);
  const shout = event % 4 === 0, from = (Math.floor(event / 4) * 5 % 16) * slot, level = 0.65 + noise() * 0.24;
  const length = shout ? slot : Math.round(rate * 0.26);
  let low = 0, rumble = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    rumble += (noise() - rumble) * 0.10;
    const sound = shout ? clips[from + Math.floor(i * 0.93)] * 0.64
      : (rumble * 2 + Math.sin(tau * (130 - t * 170) * t) * 0.31) * Math.exp(-15 * t);
    low += (sound - low) * 0.10;
    clips[bedStart + (at + i) % bedLength] += low * level * Math.min(1, i / 600, (length - 1 - i) / 600);
  }
}

const wav = Buffer.alloc(44 + 2 * clips.length);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(2 * rate, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(2 * clips.length, 40);
for (let i = 0; i < clips.length; i++) wav.writeInt16LE(Math.round(Math.tanh(clips[i]) * 32767), 44 + 2 * i);
const target = new URL('../src/assets/battle/', import.meta.url);
mkdirSync(target, { recursive: true });
// Ship OGG Vorbis: deploy preflight rejects uncompressed PCM audio.
const wavPath = fileURLToPath(new URL('reactions-and-bed.wav', target));
writeFileSync(wavPath, wav);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wavPath, '-c:a', 'libvorbis', '-q:a', '4', fileURLToPath(new URL('reactions-and-bed.ogg', target))]);
rmSync(wavPath);
