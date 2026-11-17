import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioPreferences } from '../src/audio-preferences.ts';
import { MusicManager, type MusicBackend, type MusicContext, type MusicVoice } from '../src/music.ts';

function deferred() {
  let resolve!: () => void, reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

class FakeVoice implements MusicVoice {
  position: number;
  paused = true;
  disposed = false;
  starts = 0;
  level = 0;
  gate?: ReturnType<typeof deferred>;
  readonly track: MusicContext;
  readonly error: () => void;
  constructor(track: MusicContext, position: number, error: () => void) { this.track = track; this.position = position; this.error = error; }
  play() {
    this.starts++;
    if (this.gate) return this.gate.promise.then(() => { this.paused = false; });
    this.paused = false; return Promise.resolve();
  }
  pause() { this.paused = true; }
  fade(level: number) { this.level = level; }
  dispose() { this.disposed = true; this.paused = true; }
}

class FakeBackend implements MusicBackend {
  state: AudioContextState = 'running';
  voices: FakeVoice[] = [];
  level = 0;
  closed = false;
  gate?: ReturnType<typeof deferred>;
  unlockError = false;
  resumeGate?: ReturnType<typeof deferred>;
  unlock() { return this.unlockError ? Promise.reject(new Error('No audio')) : this.resumeGate?.promise ?? Promise.resolve(); }
  create(track: MusicContext, position: number, error: () => void) {
    const voice = new FakeVoice(track, position, error);
    voice.gate = this.gate; this.gate = undefined;
    this.voices.push(voice); return voice;
  }
  volume(level: number) { this.level = level; }
  dispose() { this.closed = true; }
}

function fixture(t: { after(fn: () => void): void }) {
  const backend = new FakeBackend(), preferences = new AudioPreferences();
  const music = new MusicManager(backend, preferences);
  t.after(() => music.dispose());
  return { music, backend, preferences };
}
const settled = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

test('same-context navigation keeps the source and cross-context returns resume saved positions', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { music, backend } = fixture(t);
  music.setContext('title');
  assert.equal(backend.voices.length, 0, 'the app initiates its playback attempt after mounting');
  await music.unlock();
  const title = backend.voices[0]; title.position = 19;
  music.setContext('title');
  assert.equal(title.starts, 1);
  music.setContext('ui'); await settled();
  assert.equal(music.snapshot().activeTracks.length, 2);
  t.mock.timers.tick(400);
  assert.equal(title.disposed, true);
  backend.voices[1].position = 7;
  music.setContext('title'); await settled(); t.mock.timers.tick(400);
  assert.equal(music.snapshot().position, 19);
  assert.equal(music.snapshot().positions.ui, 7);
  assert.equal(music.snapshot().activeTracks.length, 1);
});

test('rapid navigation cannot start stale loads and keeps at most two playback slots', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { music, backend } = fixture(t);
  music.setContext('title'); await music.unlock();
  const gate = deferred(); backend.gate = gate;
  music.setContext('mission');
  const cancelled = backend.voices[1];
  music.setContext('ui'); await settled();
  gate.resolve(); await settled();
  assert.equal(cancelled.disposed, true);
  assert.equal(cancelled.paused, true);
  music.setContext('mission'); await settled();
  assert.ok(backend.voices.filter(voice => !voice.disposed).length <= 2);
  t.mock.timers.tick(400);
  assert.deepEqual(music.snapshot().activeTracks, ['mission']);
});

test('mute, zero volume and backgrounding retain position and honor navigation while silent', async t => {
  const { music, backend, preferences } = fixture(t);
  music.setContext('mission'); await music.unlock();
  const voice = backend.voices[0]; voice.position = 12;
  preferences.setVolume('laser', 17);
  assert.equal(voice.starts, 1, 'effect settings must not restart music');
  music.setMuted(true);
  assert.equal(voice.paused, true);
  music.setMuted(false); await settled();
  assert.equal(music.snapshot().position, 12);
  music.setVolume(0);
  assert.equal(voice.paused, true);
  music.setVolume(37); await settled();
  music.setHidden(true);
  assert.equal(voice.paused, true);
  music.setContext('ui');
  assert.equal(backend.voices.length, 1);
  music.setHidden(false); await settled();
  assert.equal(music.snapshot().track, 'ui');
  assert.equal(music.snapshot().volume, 37);
});

test('late play resolution after backgrounding or disposal stays silent', async t => {
  const { music, backend } = fixture(t);
  const gate = deferred(); backend.gate = gate;
  music.setContext('title'); await music.unlock();
  music.setHidden(true);
  gate.resolve(); await settled();
  assert.equal(backend.voices[0].paused, true);
  music.setHidden(false); await settled();
  const next = deferred(); backend.gate = next;
  music.setContext('ui'); music.dispose(); next.resolve(); await settled();
  assert.equal(backend.closed, true);
  assert.ok(backend.voices.every(voice => voice.disposed && voice.paused));
});

test('load failure silences outgoing music and retries only on explicit request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { music, backend } = fixture(t);
  music.setContext('title'); await music.unlock();
  const gate = deferred(); backend.gate = gate;
  music.setContext('ui'); gate.reject(new Error('Missing file')); await settled();
  t.mock.timers.tick(400);
  assert.equal(music.state, 'unavailable');
  assert.deepEqual(music.snapshot().activeTracks, []);
  await music.unlock();
  assert.equal(backend.voices.length, 2, 'ordinary gestures do not repeatedly load a missing file');
  await music.unlock(true);
  assert.equal(music.snapshot().track, 'ui');
  backend.voices.at(-1)!.error(); t.mock.timers.tick(400);
  assert.equal(music.state, 'unavailable', 'errors during playback are handled too');
});

test('autoplay rejection and unavailable audio can be retried without leaking playback', async t => {
  const { music, backend } = fixture(t);
  const gate = deferred(); backend.gate = gate;
  music.setContext('title'); await music.unlock();
  gate.reject(Object.assign(new Error('Gesture required'), { name: 'NotAllowedError' })); await settled();
  assert.equal(music.state, 'locked');
  await music.unlock();
  assert.equal(music.snapshot().track, 'title');
  backend.unlockError = true;
  await music.unlock();
  assert.equal(music.state, 'unavailable');
  assert.deepEqual(music.snapshot().activeTracks, []);
});

test('suspended autoplay stays locked and a normal gesture starts the latest screen track', async t => {
  const { music, backend } = fixture(t);
  backend.state = 'suspended'; backend.resumeGate = deferred();
  music.setContext('title'); const startup = music.unlock(); await settled();
  assert.equal(music.state, 'locked');
  assert.deepEqual(music.snapshot().activeTracks, []);
  music.setContext('ui'); await settled();
  backend.state = 'running'; backend.resumeGate.resolve();
  await music.unlock(); await startup; await settled();
  assert.equal(music.snapshot().track, 'ui');
  assert.equal(music.state, 'playing');
  assert.equal(backend.voices.filter(voice => !voice.disposed).length, 1);
});

test('an autoplay attempt waiting on context resume stays retryable after its loading timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { music, backend } = fixture(t);
  backend.state = 'suspended'; backend.resumeGate = deferred(); backend.gate = deferred();
  music.setContext('title'); const startup = music.unlock(); await settled();
  t.mock.timers.tick(15000);
  assert.equal(music.state, 'locked');
  backend.state = 'running'; backend.resumeGate.resolve();
  await music.unlock(); await startup; await settled();
  assert.equal(music.snapshot().track, 'title');
  assert.equal(music.state, 'playing');
});

test('a stalled download times out and a late completion cannot restart it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { music, backend } = fixture(t);
  const gate = deferred(); backend.gate = gate;
  music.setContext('mission'); await music.unlock();
  t.mock.timers.tick(15000);
  assert.equal(music.state, 'unavailable');
  gate.resolve(); await settled();
  assert.deepEqual(music.snapshot().activeTracks, []);
});

test('overlapping fanfare handles restore the configured music level after cancellation', async t => {
  const { music, backend } = fixture(t);
  music.setContext('mission'); await music.unlock(); music.setVolume(50);
  const releaseFirst = music.duck(), releaseSecond = music.duck();
  assert.equal(backend.level, 0.1);
  releaseFirst(); releaseFirst();
  assert.equal(backend.level, 0.1);
  releaseSecond();
  assert.equal(backend.level, 0.5);
  assert.equal(music.snapshot().ducked, false);
});
