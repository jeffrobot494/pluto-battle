import { audioPreferences } from './audio-preferences.ts';
import { mountAudioControls } from './audio-controls.ts';
import { music } from './music.ts';
import { audioBus } from './audio-bus.ts';

/** App lifetime, independent of any screen's abort/dispose lifecycle. */
export function initializeAudio() {
  audioPreferences.load();
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  const unlock = (event: Event) => {
    if (event.target instanceof Element && event.target.closest('[data-audio-toggle]')) return;
    if (!document.hidden) void music.unlock();
  };
  document.addEventListener('pointerdown', unlock, options);
  document.addEventListener('keydown', unlock, options);
  document.addEventListener('visibilitychange', () => music.setHidden(document.hidden), { signal: events.signal });
  music.setHidden(document.hidden);
  const removeControls = mountAudioControls(document.body, true);
  const closeControls = (event: Event) => {
    const controls = document.querySelector<HTMLDetailsElement>('.game-audio-floating');
    if (controls && event.target instanceof Node && !controls.contains(event.target)) controls.open = false;
  };
  document.addEventListener('pointerdown', closeControls, options);
  const dispose = () => { events.abort(); removeControls(); music.dispose(); };
  window.addEventListener('pagehide', event => {
    if (event.persisted) music.setHidden(true); else dispose();
  }, { signal: events.signal });
  window.addEventListener('pageshow', () => music.setHidden(document.hidden), { signal: events.signal });
  if (import.meta.env.DEV || import.meta.env.MODE === 'browser-test') {
    Reflect.set(window, '__music', music);
    Reflect.set(window, '__audioPreferences', audioPreferences);
    Reflect.set(window, '__audioBus', audioBus);
  }
  if (import.meta.hot) import.meta.hot.dispose(dispose);
  return dispose;
}
