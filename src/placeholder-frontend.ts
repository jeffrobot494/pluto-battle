import { ARMORY } from './campaign.ts';
import { credits, safe } from './campaign-views.ts';
import { FRONTEND_DESTINATIONS, isMenuScreen, type FrontendPresenter } from './frontend-controller.ts';
import { LOOP_PRESENTATION } from './pluto-loop.ts';
import { armoryMenu, incomeMenu, incomeNotice, campaignMenu, type FrontendView } from './frontend-menu.ts';
import './placeholder-frontend.css';

/** Deliberately plain: adding a destination does not require placing it in a 3D scene. */
export function mountPlaceholder(host: HTMLElement, controller: FrontendPresenter): FrontendView {
  // Keep the squad session reachable for its existing local browser fixtures during the submission.
  const showSquads = (import.meta.env.DEV || import.meta.env.MODE === 'browser-test') && new URLSearchParams(location.search).has('squads');
  const destinations = showSquads ? [...FRONTEND_DESTINATIONS, { id: 'squads', label: 'Squads' } as const] : FRONTEND_DESTINATIONS;
  const element = document.createElement('main');
  element.className = 'placeholder-app';
  host.replaceChildren(element);
  const events = new AbortController();
  let renderedGeneration = -1;
  element.addEventListener('scroll', () => {
    if (controller.state.navigation.generation === renderedGeneration) controller.remember({ scrollTop: element.scrollTop });
  }, { signal: events.signal });
  element.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || button.disabled || controller.state.busy) return;
    controller.remember({ scrollTop: element.scrollTop,
      selectedId: button.dataset.campaign || button.dataset.mission || controller.state.navigation.current.view.selectedId });
    if (button.hasAttribute('data-dismiss-income')) { controller.dismissIncome(); return; }
    const destination = destinations.find(item => item.id === button.dataset.destination);
    if (destination) void controller.navigate(destination.id);
    else if (button.hasAttribute('data-home')) void controller.navigate('home');
    else if (button.hasAttribute('data-back')) void controller.back();
    else if (button.dataset.mission && button.dataset.planet) void controller.openMission(button.dataset.mode === 'live' ? 'live' : 'simulate',
      { campaignId: button.dataset.planet, levelId: button.dataset.mission });
    else if (button.dataset.campaign) void controller.open({ id: 'planet', planetId: button.dataset.campaign });
    else if (button.dataset.recruit) void controller.recruit(Number(button.dataset.recruit));
    else if (button.dataset.buyCredits) void controller.buyCredits(button.dataset.buyCredits);
    else if (button.dataset.buyVehicle) void controller.buyVehicle(button.dataset.buyVehicle);
    else {
      if (button.hasAttribute('data-assign-walker')) {
        const scope = button.parentElement!, driver = Number(scope.querySelector<HTMLSelectElement>('[data-walker-driver]')!.value), gunner = Number(scope.querySelector<HTMLSelectElement>('[data-walker-gunner]')!.value), chassis = scope.querySelector<HTMLSelectElement>('[data-walker-chassis]')!.value;
        void controller.assignWalker([driver, gunner], chassis ? Number(chassis) : undefined); return;
      }
      if (button.dataset.releaseWalker) { void controller.assignWalker([], Number(button.dataset.releaseWalker)); return; }
      const offer = ARMORY.find(item => item.id === button.dataset.unlock);
      if (offer) void controller.unlock(offer.id);
    }
  }, { signal: events.signal });
  return {
    render(state) {
      if (!isMenuScreen(state.screen)) return;
      renderedGeneration = state.navigation.generation;
      // Keep the focused control when an asynchronous action only changes busy/error state.
      const active = element.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset : undefined;
      const focusKey = active ? Object.entries(active).find(([key]) => ['destination', 'home', 'back', 'campaign', 'mission', 'unlock', 'recruit', 'buyCredits'].includes(key)) : undefined;
      let title = 'Plutonian Tactics', body = '<p>Choose a screen.</p>';
      if (state.screen === 'campaign') {
        const menu = campaignMenu(controller, state);
        title = menu.title;
        // A mission has one live Deploy button (Simulate only while LOOP_PRESENTATION.simulate is on). Live keeps the plain
        // "<mission>, Ready" name the older smoke scripts select.
        const modes = LOOP_PRESENTATION.simulate ? ['simulate', 'live'] : ['live'];
        body = `<div class="placeholder-list">${menu.entries.map(entry => `<section class="campaign-block">
          ${menu.kind === 'missions' ? modes.map(mode => `<button type="button" data-mission="${safe(entry.id)}" data-planet="${safe(menu.campaignId)}" data-mode="${mode}"
            aria-label="${safe(entry.label)}, ${entry.status}${mode === 'live' ? '' : ', Simulate'}" ${entry.status === 'Ready' ? '' : 'disabled'}>${safe(entry.label)} · ${mode === 'live' ? (LOOP_PRESENTATION.simulate ? 'Live' : 'Deploy · losses are permanent') : 'Simulate'}</button>`).join('')
            : `<button type="button" data-campaign="${safe(entry.id)}" aria-label="${safe(entry.label)}, ${entry.status}" ${entry.status === 'Locked' ? 'disabled' : ''}>${safe(entry.label)} · ${entry.status}</button>`}
          ${entry.details}</section>`).join('') || '<p>No published campaigns are available.</p>'}</div>`;
      } else if (state.screen === 'armory') { title = 'Armory'; body = armoryMenu(controller, state); }
      else if (state.screen === 'income') { title = 'Income'; body = incomeMenu(controller, state); }
      element.innerHTML = `<header class="campaign-heading"><div><p>Main menu</p><h1>${safe(title)}</h1></div>
        ${state.screen === 'home' ? '' : `<span class="campaign-money">${credits(state.save.army.credits)}</span>`}</header>
        <nav class="placeholder-nav" aria-label="${state.screen === 'home' ? 'Start screen' : 'Screens'}">
          ${state.screen === 'home' ? '' : state.screen === 'income' ? '<button type="button" data-back>Back</button>' : '<button type="button" data-home>Main menu</button>'}
          ${destinations.map(item => `<button type="button" data-destination="${item.id}" aria-pressed="${item.id === state.screen}">${item.label}</button>`).join('')}
        </nav><p class="campaign-error" role="alert" ${state.error ? '' : 'hidden'}>${safe(state.error ?? '')}</p>
        <div class="placeholder-content">${state.screen === 'income' ? '' : incomeNotice(state)}${body}</div>`;
      element.setAttribute('aria-busy', String(state.busy));
      if (state.busy) for (const button of element.querySelectorAll('button')) button.disabled = true;
      if (focusKey) {
        const [key, value] = focusKey;
        const name = key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
        [...element.querySelectorAll<HTMLButtonElement>(`button[data-${name}]`)].find(button => button.dataset[key] === value)?.focus({ preventScroll: true });
      }
      element.scrollTop = state.navigation.current.view.scrollTop;
    },
    dispose() { events.abort(); element.remove(); },
  };
}
