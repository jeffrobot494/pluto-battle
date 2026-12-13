// Render matched local sound trials using Chromium's OfflineAudioContext. No device volume or save changes.
// Run from the repository root. The pre-change trial reads two files at ae25dd4 from the local history.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { launchBattleBrowser } from './battle-browser.mjs';
import assert from 'node:assert/strict';

const out = 'artifacts/pluto-loop/cockpit';
mkdirSync(out, { recursive: true });
const browser = await launchBattleBrowser();
const rate = 24000;
try {
  for (const mix of ['baseline', 'A', 'B']) {
    const page = await browser.newPage();
    const source = name => mix === 'baseline'
      ? execFileSync('git', ['show', 'ae25dd4:src/' + name + '.ts'], { encoding: 'utf8' })
      : readFileSync('src/' + name + '.ts', 'utf8');
    // The audition-only alternative keeps its tuning out of the game. Use the same cue timings and RNG seed.
    let engine = source('ship-thruster-sound'), cues = source('ui-sounds');
    if (mix === 'B') {
      engine = engine.replace('0.2, 0.37', '0.18, 0.32').replace('MASTER = 0.69', 'MASTER = 0.63').replace('SPOOL = 0.23', 'SPOOL = 0.32');
      cues = cues.replace('0.052, 0.12', '0.052, 0.043').replace('0.115, 0.155', '0.115, 0.062')
        .replace('0.155, event.streamed ? 0.045 : 0.072', '0.21, event.streamed ? 0.064 : 0.105');
    }
    const bundle = buildSync({
      stdin: {
        contents: engine + '\n' + cues.replace(/import .* from '.\/audio-bus.ts';/, '') + '\nexport { audioPreferences };',
        resolveDir: process.cwd() + '/src', loader: 'ts',
      }, bundle: true, write: false, format: 'iife', globalName: 'trial',
    });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.mouse.click(15, 15);
    const { pcm, levels, voices } = await page.evaluate(async ({ rate }) => {
      let seed = 315;
      Math.random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
      const context = new OfflineAudioContext(1, rate * 7, rate);
      const resume = context.resume.bind(context);
      // The real-time bus sees an unlocked engine while the test advances the offline clock.
      Object.defineProperty(context, 'state', { value: 'running' });
      window.AudioContext = function () { return context; };
      const voices = { created: 0, stopped: 0, loops: 0 };
      for (const kind of ['createOscillator', 'createBufferSource']) {
        const create = context[kind].bind(context);
        context[kind] = () => {
          const source = create(), stop = source.stop.bind(source);
          voices.created++;
          if (kind === 'createBufferSource') voices.loops++;
          let stopped = false;
          source.stop = (...args) => {
            if (!stopped) voices.stopped++;
            stopped = true;
            return stop(...args);
          };
          return source;
        };
      }
      const engine = new trial.ShipThrusterSound();
      const cues = trial.CockpitSound && new trial.CockpitSound();
      const pending = [];
      for (let i = 1; i < 70; i++) {
        pending.push(context.suspend(i / 10).then(async () => {
          if (i <= 55) engine.update(i >= 10 && i < 19 ? 0.85 : 0);
          if (i === 25) cues?.play({ type: 'select', category: 'rifle' });
          if (i === 28) cues?.play({ type: 'target' });
          if (i === 31 || (i >= 36 && i <= 46)) {
            if (!cues) { if (i === 31) trial.playBuzzerSound(); trial.playJumpSound(); }
            else for (let n = 0; n < 6; n++) cues.play({ type: 'launch', streamed: i > 31 });
          }
          if (i >= 42 && i <= 51) cues?.play({ type: 'landing' });
          if (i === 55) {
            cues?.dispose();
            // Run the engine's release timer deterministically without blocking on wall time.
            const schedule = window.setTimeout;
            window.setTimeout = fn => fn();
            engine.dispose();
            window.setTimeout = schedule;
          }
          if (i === 56) trial.playGateSound?.();
          if (i === 67) {
            trial.audioPreferences.setMuted(true);
            trial.playGateSound?.();
            trial.audioPreferences.setMuted(false);
            trial.audioPreferences.setEffectsVolume(0);
            trial.playGateSound?.();
          }
          await resume();
        }));
      }
      const samples = (await context.startRendering()).getChannelData(0);
      await Promise.all(pending);
      const rms = (a, b) => Math.sqrt(samples.slice(rate*a, rate*b).reduce((s,x) => s+x*x,0) / ((b-a)*rate));
      const levels = {
        idle: rms(0.5,1), thrust: rms(1.4,1.9), first: rms(3.1,3.35), stream: rms(3.6,4.6),
        gate: rms(5.6,6.5), muted: rms(6.75,7), peak: samples.reduce((s,x) => Math.max(s,Math.abs(x)),0),
      };
      const data = new Uint8Array(Int16Array.from(samples, x => Math.round(x * 32767)).buffer);
      let binary = '';
      for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.slice(i, i + 8192));
      return { pcm: btoa(binary), levels, voices };
    }, { rate });
    await page.close();
    const data = Buffer.from(pcm, 'base64'), header = Buffer.alloc(44);
    header.write('RIFF'); header.writeUInt32LE(data.length + 36, 4); header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
    header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40);
    writeFileSync(out + '/mix-' + mix + '.wav', Buffer.concat([header, data]));
    console.log(mix, levels, voices);
    assert(levels.idle > 0 && levels.thrust > levels.idle && levels.peak < 1 && levels.muted === 0);
    assert.equal(voices.loops, 2);
    assert.equal(voices.created, voices.stopped);
    if (mix !== 'baseline') {
      assert(levels.gate > 0);
      assert.equal(voices.created, 25); // 2 loops + select + target + 3 latch/departure + 11 stream + 5 landings + 2 gate.
    }
  }
} finally { await browser.close(); }
