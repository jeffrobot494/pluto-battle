import type { StartScene } from './start-scene.ts';
import { FRONTEND_DESTINATIONS, type FrontendDestination } from './frontend-controller.ts';
import './start-screen.css';

export function mountStart(root: HTMLElement, navigate: (destination: FrontendDestination) => Promise<void>) {
  const element = document.createElement('main');
  element.className = 'start-screen';
  element.innerHTML = `
    <div class="start-view" aria-hidden="true"></div>
    <div class="start-safe-frame" aria-hidden="true"></div>
    <header class="start-brand">
      <div class="start-insignia" aria-hidden="true"></div>
      <h1>Plutonian <strong>Tactics</strong></h1>
    </header>
    <nav class="start-commands" aria-label="Start screen">
      ${FRONTEND_DESTINATIONS.map(item => `<button type="button" data-destination="${item.id}">${item.label}</button>`).join('')}
    </nav>
    <p class="start-error" role="alert" hidden></p>`;
  root.replaceChildren(element);
  const view = element.querySelector<HTMLElement>('.start-view')!;
  const buttons = [...element.querySelectorAll<HTMLButtonElement>('button')];
  const events = new AbortController();
  let scene: StartScene | undefined;

  function stop() {
    if (events.signal.aborted) return;
    events.abort();
    scene?.dispose();
    scene = undefined;
  }

  window.addEventListener('pagehide', event => {
    if (!event.persisted) stop();
  }, { signal: events.signal });

  for (const button of buttons) {
    button.addEventListener('click', () => { void navigate(button.dataset.destination as FrontendDestination); }, { signal: events.signal });
  }

  void import('./start-scene.ts').then(async ({ StartScene }) => {
    if (events.signal.aborted) return;
    const ready = await StartScene.open(view, buttons, events.signal);
    if (events.signal.aborted) ready.dispose();
    else scene = ready;
  }).catch(reason => {
    if (!events.signal.aborted) console.warn('Start scene could not render', reason);
  });
  return stop;
}
