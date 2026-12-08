import { ARMORY } from './campaign.ts';
import { credits, safe } from './campaign-views.ts';
import { FRONTEND_DESTINATIONS, type FrontendPresenter } from './frontend-controller.ts';
import { armoryMenu, campaignMenu, confirmAbandon, type FrontendView } from './frontend-menu.ts';
import './placeholder-frontend.css';

/** Deliberately plain: adding a destination does not require placing it in a 3D scene. */
export function mountPlaceholder(host: HTMLElement, controller: FrontendPresenter): FrontendView {
  const element = document.createElement('main');
  element.className = 'placeholder-app ship-app';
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
    const destination = FRONTEND_DESTINATIONS.find(item => item.id === button.dataset.destination);
    if (destination) void controller.navigate(destination.id);
    else if (button.hasAttribute('data-home')) void controller.navigate('home');
    else if (button.dataset.campaign) void controller.selectCampaign(button.dataset.campaign);
    else if (button.hasAttribute('data-mission')) void controller.openMission(button.dataset.mode === 'live' ? 'live' : 'simulate', Number(button.dataset.index));
    else if (button.hasAttribute('data-abandon')) confirmAbandon(element.querySelector('dialog')!, controller);
    else if (button.dataset.recruit) void controller.recruit(Number(button.dataset.recruit));
    else if (button.dataset.buyCredits) void controller.buyCredits(button.dataset.buyCredits);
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
      if (!['home', 'campaign', 'armory'].includes(state.screen)) return;
      renderedGeneration = state.navigation.generation;
      // Keep the focused control when an asynchronous action only changes busy/error state.
      const active = element.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset : undefined;
      const focusKey = active ? Object.entries(active).find(([key]) => ['destination', 'home', 'campaign', 'mission', 'unlock'].includes(key)) : undefined;
      let title = 'Plutonian Tactics', body = '<p>Choose a screen.</p>';
      if (state.screen === 'campaign') {
        const menu = campaignMenu(controller, state);
        title = menu.title;
        const open = (status: string) => ['Available', 'Ready'].includes(status) ? '' : 'disabled';
        // A mission has a Simulate and a Live button. Live keeps the plain "<mission>, Ready" name the older smoke scripts select.
        body = `<div class="placeholder-list">${menu.entries.map(entry => `<section class="campaign-block">
          ${state.save.run ? ['simulate', 'live'].map(mode => `<button type="button" data-mission="${safe(entry.id)}" data-index="${entry.index}" data-mode="${mode}"
            aria-label="${safe(entry.label)}, ${entry.status}${mode === 'live' ? '' : ', Simulate'}" ${open(entry.status)}>${safe(entry.label)} · ${mode === 'live' ? 'Live' : 'Simulate'}</button>`).join('')
            : `<button type="button" data-campaign="${safe(entry.id)}" aria-label="${safe(entry.label)}, ${entry.status}" ${open(entry.status)}>${safe(entry.label)} · ${entry.status}</button>`}
          ${entry.details}</section>`).join('') || '<p>No published campaigns are available.</p>'}</div>
          ${state.save.run ? '<button type="button" class="danger" data-abandon>Abandon campaign</button>' : ''}`;
      } else if (state.screen === 'armory') { title = 'Armory'; body = armoryMenu(controller, state); }
      element.innerHTML = `<header class="campaign-heading"><div><p>Main menu</p><h1>${safe(title)}</h1></div>
        ${state.screen === 'home' ? '' : `<span class="campaign-money">${credits(state.save.army.credits)}</span>`}</header>
        <nav class="placeholder-nav" aria-label="${state.screen === 'home' ? 'Start screen' : 'Screens'}">
          ${state.screen === 'home' ? '' : '<button type="button" data-home>Main menu</button>'}
          ${FRONTEND_DESTINATIONS.map(item => `<button type="button" data-destination="${item.id}" aria-pressed="${item.id === state.screen}">${item.label}</button>`).join('')}
        </nav><p class="campaign-error" role="alert" ${state.error ? '' : 'hidden'}>${safe(state.error ?? '')}</p>
        <div class="placeholder-content">${body}</div><dialog aria-label="Abandon campaign"></dialog>`;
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
