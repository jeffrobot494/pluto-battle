import { SquadHangarScene } from './squad-hangar-scene.ts';
import type { HangarArmy } from './squad-hangar-layout.ts';
import './squad-hangar.css';

/** Read the campaign roster directly; equipment lives only on those soldier records. */
export function mountSquadHangar(host: HTMLElement, army: HangarArmy, back: () => void) {
  const root = document.createElement('section');
  root.className = 'squad-hangar';
  root.innerHTML = `<div class="hangar-stage"><span class="hangar-status" role="status">Loading hangar…</span></div>
    <footer class="hangar-controls"><div class="hangar-heading"><strong>Squad Management</strong><small>Army</small></div>
    <div class="hangar-current" aria-live="polite"></div><nav><button data-back>Back</button><button data-view>Whole army</button></nav></footer>`;
  host.replaceChildren(root);
  const stage = root.querySelector<HTMLElement>('.hangar-stage')!;
  const status = root.querySelector<HTMLElement>('.hangar-status')!;
  const current = root.querySelector<HTMLElement>('.hangar-current')!;
  const view = root.querySelector<HTMLButtonElement>('[data-view]')!;
  const events = new AbortController();
  let scene: SquadHangarScene | undefined;
  view.disabled = true;
  function update() {
    if (!scene) return;
    const formation = scene.layout.formations[scene.focusedIndex];
    current.textContent = !army.soldiers.length ? 'No soldiers in army' : scene.viewMode === 'army' ? `${army.soldiers.length} soldiers · Whole army` : `${formation.name} · ${formation.slots.length} soldiers`;
    view.textContent = scene.viewMode === 'army' ? 'Squad view' : 'Whole army';
  }
  root.querySelector('[data-back]')!.addEventListener('click', back, { signal: events.signal });
  view.addEventListener('click', () => {
    if (scene?.viewMode === 'army') scene.focus(scene.focusedIndex);
    else scene?.wholeArmy();
  }, { signal: events.signal });
  void SquadHangarScene.open(stage, army, update, events.signal).then(loaded => {
    if (events.signal.aborted) { loaded.dispose(); return; }
    scene = loaded; status.remove(); view.disabled = false; update();
    if (import.meta.env.MODE === 'browser-test' || import.meta.env.DEV) Object.assign(window, { __hangar: scene });
  }).catch(reason => {
    if (events.signal.aborted) return;
    status.textContent = 'Hangar could not load. Please go back and try again.';
    console.error('Squad hangar failed to load', reason);
  });
  return () => {
    events.abort(); scene?.dispose(); root.remove();
    if ('__hangar' in window) delete (window as unknown as Record<string, unknown>).__hangar;
  };
}
