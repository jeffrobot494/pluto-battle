import { audioPreferences } from './audio-preferences.ts';
import { music } from './music.ts';
import './audio-controls.css';

let nextId = 0;

/** Can also be mounted inside a modal, whose top layer makes outside controls inert. */
export function mountAudioControls(host: HTMLElement, floating = false) {
  const controls = document.createElement('details');
  const id = `music-volume-${++nextId}`;
  controls.className = `game-audio${floating ? ' game-audio-floating' : ''}`;
  controls.innerHTML = `<summary aria-label="Audio settings" title="Audio settings">
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 8h3l4-4v12l-4-4H3zM13 7a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12"/></svg>
    <span class="game-audio-indicator" aria-hidden="true"></span></summary>
    <div class="game-audio-panel"><button type="button" data-audio-toggle></button>
      <label for="${id}">Music <output></output></label>
      <input id="${id}" aria-label="Music volume" type="range" min="0" max="100" step="1">
      <label for="${id}-effects">Sound effects <output></output></label>
      <input id="${id}-effects" aria-label="Sound effects volume" type="range" min="0" max="100" step="1">
      <p role="status"></p></div>`;
  const toggle = controls.querySelector<HTMLButtonElement>('button')!;
  const [slider, effectsSlider] = controls.querySelectorAll<HTMLInputElement>('input');
  const [level, effectsLevel] = controls.querySelectorAll('output');
  const status = controls.querySelector('p')!;
  const events = new AbortController();
  const render = () => {
    const muted = audioPreferences.muted, state = music.state;
    const volume = audioPreferences.getVolume('music');
    toggle.textContent = muted ? 'Unmute audio' : state === 'locked' || state === 'unavailable' ? 'Enable audio' : 'Mute audio';
    toggle.setAttribute('aria-pressed', String(muted));
    controls.dataset.muted = String(muted);
    controls.dataset.context = music.snapshot().context ?? 'title';
    slider.value = String(volume); level.textContent = `${volume}%`;
    const effects = audioPreferences.effectsVolume;
    effectsSlider.value = String(effects); effectsLevel.textContent = `${effects}%`;
    status.textContent = muted ? 'Audio muted.' : state === 'locked' ? 'Tap Enable audio to listen.'
      : state === 'unavailable' ? 'Music could not play. Tap Enable audio to retry.'
        : volume === 0 ? 'Music volume is off.' : state === 'loading' ? 'Loading music…' : 'Levels save automatically.';
  };
  toggle.addEventListener('click', () => {
    if (audioPreferences.muted) audioPreferences.setMuted(false);
    else if (music.state !== 'locked' && music.state !== 'unavailable') audioPreferences.setMuted(true);
    void music.unlock(true);
  }, { signal: events.signal });
  slider.addEventListener('input', () => {
    music.setVolume(Number(slider.value));
    void music.unlock(true);
  }, { signal: events.signal });
  effectsSlider.addEventListener('input', () => {
    audioPreferences.setEffectsVolume(Number(effectsSlider.value));
  }, { signal: events.signal });
  const unsubPreferences = audioPreferences.subscribe(render), unsubMusic = music.subscribe(render);
  host.append(controls); render();
  return () => { events.abort(); unsubPreferences(); unsubMusic(); controls.remove(); };
}
