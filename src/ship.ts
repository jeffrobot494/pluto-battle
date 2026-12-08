import { ARMORY } from './campaign.ts';
import { credits, safe } from './campaign-views.ts';
import { FRONTEND_DESTINATIONS, type FrontendPresenter, type FrontendState } from './frontend-controller.ts';
import { armoryMenu, campaignMenu, confirmAbandon, type FrontendView } from './frontend-menu.ts';
import { ShipScene } from './ship-scene.ts';
import { mountStart } from './start-screen.ts';
import './ship.css';

/** The retained 3D presentation. Campaign and session actions belong to the controller. */
export function mountShip(host: HTMLElement, controller: FrontendPresenter): FrontendView {
  let ship: HTMLElement | undefined, scene: ShipScene | undefined, stopStart: (() => void) | undefined;
  let previousKey = '', focused = 0, disposed = false;
  const events = new AbortController();
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => ship!.querySelector<T>(selector)!;

  function details(state: FrontendState) {
    const menu = campaignMenu(controller, state), entry = menu.entries[focused];
    find('[data-panel]').innerHTML = entry ? `<section class="campaign-block"><div class="campaign-between"><h2>${safe(entry.label)}</h2><span class="campaign-status">${entry.status}</span></div>
      ${entry.details}<p class="campaign-hint" aria-live="polite">${state.save.run
        ? entry.status === 'Ready' ? 'Simulate it with no consequences, or fight it live.' : 'This mission has been accepted.'
        : entry.status === 'Available' ? 'Select a planet to begin its campaign.' : 'This campaign is closed.'}</p>
      ${state.save.run && entry.status === 'Ready' ? `<div class="campaign-actions"><button type="button" data-launch="simulate" data-index="${entry.index}">Simulate</button>
        <button type="button" class="primary" data-launch="live" data-index="${entry.index}">Live</button></div>` : ''}</section>
      ${state.save.run ? '<button type="button" class="danger" data-abandon>Abandon campaign</button>' : ''}` : '<p>No published campaigns are available.</p>';
  }
  function select(index: number) {
    const state = controller.state;
    if (state.busy || state.screen !== 'campaign') return;
    focused = index;
    scene!.focus(index, !state.save.run); details(state);
    const entry = campaignMenu(controller, state).entries[index];
    if (!entry) return;
    controller.remember({ selectedId: entry.id });
    // Focusing a site is a presentation choice, independent of application actions.
    if (!state.save.run && entry.status === 'Available') void controller.selectCampaign(entry.id);
  }
  function openShip() {
    stopStart?.(); stopStart = undefined;
    ship = document.createElement('main'); ship.className = 'ship-app';
    ship.innerHTML = `<header class="campaign-heading" data-heading></header><div class="ship-scene" data-scene></div>
      <div class="ship-panel" data-panel></div><p class="campaign-error ship-error" data-error role="alert" hidden></p>
      <nav class="ship-nav" aria-label="Ship stations">${FRONTEND_DESTINATIONS.map(item => `<button type="button" data-station="${item.id}">${item.label}</button>`).join('')}</nav>
      <dialog aria-label="Abandon campaign"></dialog>`;
    host.replaceChildren(ship); scene = new ShipScene(find('[data-scene]'));
    ship.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button');
      if (!button || button.disabled || controller.state.busy) return;
      const destination = FRONTEND_DESTINATIONS.find(item => item.id === button.dataset.station);
      if (destination) { void controller.navigate(destination.id); return; }
      if (button.hasAttribute('data-assign-walker')) {
        const scope = button.parentElement!, driver = Number(scope.querySelector<HTMLSelectElement>('[data-walker-driver]')!.value), gunner = Number(scope.querySelector<HTMLSelectElement>('[data-walker-gunner]')!.value), chassis = scope.querySelector<HTMLSelectElement>('[data-walker-chassis]')!.value;
        void controller.assignWalker([driver, gunner], chassis ? Number(chassis) : undefined); return;
      }
      if (button.dataset.releaseWalker) { void controller.assignWalker([], Number(button.dataset.releaseWalker)); return; }
      const offer = ARMORY.find(item => item.id === button.dataset.unlock);
      if (offer) void controller.unlock(offer.id);
      if (button.dataset.recruit) void controller.recruit(Number(button.dataset.recruit));
      if (button.dataset.buyCredits) void controller.buyCredits(button.dataset.buyCredits);
      if (button.hasAttribute('data-abandon')) confirmAbandon(find('dialog'), controller);
      if (button.dataset.launch === 'simulate' || button.dataset.launch === 'live') void controller.openMission(button.dataset.launch, Number(button.dataset.index));
    }, { signal: events.signal });
  }
  return {
    render(state) {
      if (disposed) return;
      if (state.screen === 'home') {
        scene?.dispose(); scene = undefined; ship = undefined; previousKey = '';
        if (!stopStart) stopStart = mountStart(host, destination => controller.navigate(destination));
        const error = host.querySelector<HTMLElement>('.start-error')!;
        error.hidden = !state.error; error.textContent = state.error ?? '';
        for (const button of host.querySelectorAll('button')) button.disabled = state.busy;
        return;
      }
      stopStart?.(); stopStart = undefined;
      if (state.screen !== 'campaign' && state.screen !== 'armory') { previousKey = ''; scene?.suspend(); return; }
      if (!ship) openShip();
      scene!.resume();
      const key = `${state.navigation.generation}:${state.screen}:${state.save.run?.id}:${state.save.run?.index}`;
      const changed = key !== previousKey;
      if (changed) {
        // Keep a remembered selection unless it has since been completed; otherwise open on the first uncompleted entry.
        const entries = campaignMenu(controller, state).entries;
        const selected = entries.findIndex(item => item.id === state.navigation.current.view.selectedId && item.status !== 'Completed');
        const open = entries.findIndex(item => item.status !== 'Completed');
        focused = selected >= 0 ? selected : open >= 0 ? open : 0;
        previousKey = key;
      }
      ship!.dataset.stationView = state.screen;
      ship!.setAttribute('aria-busy', String(state.busy));
      const error = find('[data-error]'); error.hidden = !state.error; error.textContent = state.error ?? '';
      for (const button of ship!.querySelectorAll<HTMLButtonElement>('[data-station]')) {
        button.setAttribute('aria-pressed', String(button.dataset.station === state.screen)); button.disabled = state.busy;
      }
      if (state.screen === 'armory') {
        find('[data-heading]').innerHTML = `<div><p>Ship · Armory</p><h1>Armory</h1></div><span class="campaign-money">${credits(state.save.army.credits)}</span>`;
        if (changed) scene!.show('armory', [], undefined, () => {});
        find('[data-panel]').innerHTML = armoryMenu(controller, state);
      } else {
        const menu = campaignMenu(controller, state);
        find('[data-heading]').innerHTML = `<div><p>Ship · ${state.save.run ? 'Mission sites' : 'Command bridge'}</p><h1>${safe(menu.title)}</h1></div>`;
        if (changed) scene!.show('campaign', menu.entries.map((entry, index) => ({ ...entry, selected: index === focused })), menu.planet, select);
        details(state);
      }
      for (const button of ship!.querySelectorAll<HTMLButtonElement>('.ship-target')) button.disabled = state.busy;
      if (state.busy) for (const button of find('[data-panel]').querySelectorAll('button')) button.disabled = true;
    },
    dispose() { disposed = true; events.abort(); stopStart?.(); scene?.dispose(); host.replaceChildren(); },
  };
}
