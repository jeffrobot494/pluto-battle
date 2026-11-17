import type { StartScene } from './start-scene.ts';
import type { ShipDestination } from './ship.ts';
import './start-screen.css';
import { music } from './music.ts';
import { journey } from './analytics.ts';

export function mountStart(root: HTMLElement) {
  music.setContext('title');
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
      <button type="button" data-destination="campaign">Campaign</button>
      <button type="button" data-destination="armory">Armory</button>
      <button type="button" data-destination="simulator">Simulator</button>
    </nav>
    <p class="start-error" role="alert" hidden></p>`;
  root.replaceChildren(element);
  journey.view('start_screen');
  journey.checkpoint('start_screen_viewed');
  const view = element.querySelector<HTMLElement>('.start-view')!;
  const buttons = [...element.querySelectorAll<HTMLButtonElement>('button')];
  const error = element.querySelector<HTMLElement>('.start-error')!;
  const events = new AbortController();
  let scene: StartScene | undefined;
  let leaving = false;

  function stop() {
    events.abort();
    scene?.dispose();
  }

  window.addEventListener('pagehide', event => {
    if (!event.persisted) stop();
  }, { signal: events.signal });

  for (const button of buttons) {
    button.addEventListener('click', async () => {
      if (leaving) return;
      leaving = true;
      error.hidden = true;
      const destination = button.dataset.destination as ShipDestination;
      journey.event('start_action', { destination });
      if (destination === 'campaign') journey.checkpoint('campaign_clicked');
      try {
        const { mountShip } = await import('./ship.ts');
        stop();
        await mountShip(root, destination);
      } catch {
        journey.event('navigation_error', { stage: 'open_ship', destination });
        leaving = false;
        if (element.isConnected) {
          error.textContent = 'Could not open the ship. Try again.';
          error.hidden = false;
        } else {
          mountStart(root);
        }
      }
    }, { signal: events.signal });
  }

  void import('./start-scene.ts').then(async ({ StartScene }) => {
    if (events.signal.aborted) return;
    const ready = await StartScene.open(view, buttons, events.signal);
    if (events.signal.aborted) ready.dispose();
    else scene = ready;
  }).catch(reason => {
    journey.event('navigation_error', { stage: 'start_scene' });
    if (!events.signal.aborted) console.warn('Start scene could not render', reason);
  });
}
