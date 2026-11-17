import { ARMORY, acceptMission, abandonCampaign, armoryPrice, battleUnlocks, beginCampaign, campaignLevels,
  campaignStatus, currentMission, playerMission, setPlacement, unlockAbility, type CampaignSave } from './campaign.ts';
import { CampaignStore, isHostedRundotGame, memoryCampaignStorage } from './campaign-storage.ts';
import { credits, facts, reportView, safe, upgradeName, victoryView } from './campaign-views.ts';
import { DEFAULT_PLANET, enemyCount, makeId } from './content.ts';
import { CONTENT, GAME_SETTINGS, TUNING_DEFAULTS } from './content-library.ts';
import { CONTROL_STYLE_KEYS, isTouchControlStyle } from './game-settings.ts';
import { armoryCost } from './armory.ts';
import { detectPlatform } from './platform.ts';
import { readSetting, writeSetting } from './settings-store.ts';
import { ShipScene, type ShipStation, type ShipTarget } from './ship-scene.ts';
import './mission.css';
import './ship.css';
import { music } from './music.ts';
import { journey } from './analytics.ts';

const stations = [
  { id: 'campaign', label: 'Campaign', icon: '⊙' },
  { id: 'armory', label: 'Armory', icon: '▤' },
  { id: 'simulator', label: 'Simulator', icon: '◈' },
] as const;
const sitePositions = [{ x: 32, z: 48 }, { x: 63, z: 33 }, { x: 46, z: 72 }, { x: 72, z: 62 }];
const content = { library: CONTENT, settings: GAME_SETTINGS, tuning: TUNING_DEFAULTS };
// Temporary bypass: set true to restore the planet's focus-then-confirm interaction.
const CONFIRM_CAMPAIGN_SELECTION = false;

export type ShipDestination = typeof stations[number]['id'];

export async function mountShip(root: HTMLElement, destination: ShipDestination = 'campaign') {
  const hosted = isHostedRundotGame();
  root.toggleAttribute('data-rundot-hosted', hosted);
  if (hosted) {
    // The SDK supplies the host safe-area insets when it initializes.
    await import('@series-inc/rundot-game-sdk/api').catch(reason => console.warn('RUN host layout unavailable', reason));
  }
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  const planets = CONTENT.campaigns.filter(campaign => campaign.levels.length && campaign.published !== false);
  const ship = document.createElement('main');
  ship.className = 'ship-app';
  ship.innerHTML = `<header class="campaign-heading" data-heading></header><div class="ship-scene" data-scene></div>
    <div class="ship-panel" data-panel></div><p class="campaign-error ship-error" data-error role="alert" hidden></p>
    <nav class="ship-nav" aria-label="Ship stations">${stations.map(item => `<button type="button" data-station="${item.id}"><span aria-hidden="true">${item.icon}</span>${item.label}</button>`).join('')}</nav>
    <dialog aria-label="Abandon campaign" data-abandon></dialog>`;
  const session = document.createElement('div');
  session.hidden = true;
  root.replaceChildren(ship, session);
  music.setContext('ui');
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => ship.querySelector<T>(selector)!;
  const scene = new ShipScene(find('[data-scene]'));
  const panel = find('[data-panel]'), heading = find('[data-heading]'), error = find('[data-error]');
  const dialog = find<HTMLDialogElement>('[data-abandon]');
  const save = () => store.save;
  let station: ShipStation = destination === 'armory' ? 'armory' : 'campaign', focused = 0, tapped = -1;
  let busy = false, dispose: (() => void) | undefined;

  function fail(reason: unknown) {
    journey.event('navigation_error', { stage: 'ship_action' });
    error.hidden = false;
    error.textContent = errorText(reason);
  }
  async function work(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    ship.setAttribute('aria-busy', 'true');
    error.hidden = true;
    try { await action(); }
    catch (reason) { show(); fail(reason); }
    finally { busy = false; ship.removeAttribute('aria-busy'); }
  }
  function menuView(title: string, subtitle: string, aside = '') {
    heading.innerHTML = `<div><p>${safe(subtitle)}</p><h1>${safe(title)}</h1></div>${aside}`;
  }
  function selectedDetails() {
    const data = save(), run = data.run;
    if (!run) {
      const planet = planets[focused];
      if (!planet) { panel.innerHTML = '<p>No published campaigns are available.</p>'; return; }
      const status = campaignStatus(data, planet), reward = planet.rewards?.map(upgradeName).join(', ');
      panel.innerHTML = `<section class="campaign-block"><div class="campaign-between"><h2>${safe(planet.planet ?? planet.name)}</h2><span class="campaign-status">${status}</span></div>
        ${reward ? `<p>Equipment reward <strong>${safe(reward)}</strong></p>` : ''}
        <p class="campaign-muted">${planet.levels.length} missions · ${planet.army.count} minimum troops</p>
        <p class="campaign-hint" aria-live="polite">${status === 'Available' ? CONFIRM_CAMPAIGN_SELECTION ? tapped === focused ? 'Select this planet again to begin the campaign.' : 'Select a planet to focus its campaign.' : 'Select a planet to begin its campaign.' : 'This campaign is closed.'}</p></section>`;
      return;
    }
    const { campaign } = currentMission(data, content), level = campaignLevels(content, campaign)[focused];
    if (!level) return;
    const status = focused < run.index ? 'Completed' : focused === run.index ? 'Ready' : 'Locked';
    panel.innerHTML = `<section class="campaign-block"><div class="campaign-between"><h2>${safe(level.name)}</h2><span class="campaign-status">${status}</span></div>
      ${facts([['Level', `${focused + 1} / ${run.levelIds.length}`], ['Enemies', enemyCount(level)], ['Victory', credits(level.victoryPayout ?? 0)]])}
      <p class="campaign-hint" aria-live="polite">${status === 'Ready' ? tapped === focused ? 'Select this site again to open deployment.' : 'Select the ready site to prepare for battle.' : status === 'Locked' ? 'Complete earlier missions to reach this site.' : 'This mission has been accepted.'}</p></section>
      <button type="button" class="danger" data-action="abandon">Abandon campaign</button>`;
  }
  function show() {
    const run = save().run;
    for (const button of ship.querySelectorAll<HTMLButtonElement>('[data-station]')) button.setAttribute('aria-pressed', String(button.dataset.station === station));
    ship.dataset.stationView = station;
    if (station === 'armory') {
      menuView('Activated abilities', 'Ship · Armory', `<span class="campaign-money">${credits(save().army.credits)}</span>`);
      scene.show(station, [], undefined, () => {});
      panel.innerHTML = `<div class="armory-list">${ARMORY.map(offer => {
        const unlocked = save().abilities.includes(offer.id);
        const price = armoryCost(GAME_SETTINGS.armoryPrices, offer.id);
        return `<article class="campaign-block armory-offer"><div><h2>${upgradeName(offer.id)}</h2><p class="campaign-muted">${offer.description}</p></div>
          ${unlocked ? '<span class="campaign-status">Unlocked</span>' : `<button type="button" data-unlock="${offer.id}" aria-label="Unlock ${upgradeName(offer.id)} for ${credits(price)}" ${armoryPrice(save(), offer.id, GAME_SETTINGS.armoryPrices) !== null ? '' : 'disabled'}>${credits(price)}</button>`}</article>`;
      }).join('')}</div>${run?.index ? '' : '<p class="campaign-muted">Purchases open between missions.</p>'}`;
      journey.view('armory');
      return;
    }
    if (run) {
      const { campaign } = currentMission(save(), content);
      const levels = campaignLevels(content, campaign), color = (campaign.appearance ?? DEFAULT_PLANET).ground;
      menuView(campaign.planet ?? campaign.name, 'Ship · Mission sites');
      focused = Math.min(focused, levels.length - 1);
      scene.show(station, levels.map((level, index): ShipTarget => {
        const site = level.site ?? sitePositions[index] ?? { x: 23 + index * 23 % 55, z: 26 + index * 17 % 50 };
        return { x: site.x, y: site.z, label: level.name, color: index === run.index ? '#b1fff2' : color,
          status: index === run.index ? 'Ready' : index < run.index ? 'Completed' : 'Locked', selected: index === focused };
      }), color, select);
    } else {
      menuView('Choose a planet', 'Ship · Command bridge');
      focused = Math.max(0, Math.min(focused, planets.length - 1));
      scene.show(station, planets.map((planet, index) => ({ label: planet.planet ?? planet.name, status: campaignStatus(save(), planet),
        color: (planet.appearance ?? DEFAULT_PLANET).ground, x: planets.length === 1 ? 50 : 19 + index % 4 * (62 / (Math.min(4, planets.length) - 1)),
        y: 35 + Math.floor(index / 4) * 26 + (index % 2 ? 0 : 15), selected: index === focused })), undefined, select);
    }
    selectedDetails();
    if (run) journey.view('mission_select', { campaign_id: run.campaignId, mission_index: run.index + 1 });
    else {
      journey.view('planet_select');
      journey.checkpoint('campaign_screen_viewed');
    }
  }
  function select(index: number) {
    if (busy) return;
    const repeated = tapped === index;
    focused = tapped = index;
    scene.focus(index, !save().run);
    selectedDetails();
    const run = save().run;
    if (!repeated && (run || CONFIRM_CAMPAIGN_SELECTION)) return;
    if (run && index === run.index) void work(async () => {
      journey.checkpoint('mission_selected', { campaign_id: run.campaignId, mission_id: run.levelIds[index], mission_index: index + 1 });
      await scene.approach(index); await openMission();
    });
    else if (!run && campaignStatus(save(), planets[index]) === 'Available') void work(async () => {
      const planet = planets[index];
      journey.checkpoint('planet_selected', { campaign_id: planet.id });
      const runId = makeId();
      await store.commit(previous => beginCampaign(previous, content, planet, runId), runId);
      await scene.approach(index);
      focused = 0; tapped = -1; show();
      find<HTMLButtonElement>('.site-target[aria-pressed="true"]')?.focus({ preventScroll: true });
    });
  }
  function suspend() { scene.suspend(); ship.hidden = true; session.hidden = false; }
  function closeSession(next = station, reset = false) {
    dispose?.(); dispose = undefined; session.replaceChildren(); session.hidden = true;
    ship.hidden = false; scene.resume(); station = next;
    music.setContext('ui');
    if (reset) { focused = save().run?.index ?? 0; tapped = -1; }
    show();
  }
  async function openSimulator() {
    const { mountSandbox } = await import('./main.ts');
    suspend();
    try {
      dispose = await mountSandbox(session, { unlocks: battleUnlocks(save()), back: () => closeSession() });
      journey.view('simulator');
    }
    catch (reason) { closeSession(); throw reason; }
  }
  async function openMission(planOverride?: NonNullable<CampaignSave['run']>['plan']) {
    const [{ mountMissionBattle }, platform] = await Promise.all([import('./mission-battle.ts'), detectPlatform(), import('./rundot-storage.ts')]);
    const controlKey = CONTROL_STYLE_KEYS[platform], preference = readSetting(controlKey);
    const data = save(), { run, campaign, level, finale } = currentMission(data, content);
    const missionContext = { campaign_id: campaign.id, mission_id: level.id, mission_index: run.index + 1 };
    const levelHeading = `${campaign.planet ?? campaign.name} · Level ${run.index + 1} of ${run.levelIds.length}`;
    const plan = structuredClone(planOverride ?? run.plan);
    let checkpointRevision = data.revision;
    const checkCheckpoint = (previous: CampaignSave) => {
      if (previous.revision !== checkpointRevision) throw new Error('The mission checkpoint changed. Return to the Ship and reopen the mission.');
    };
    dispose?.(); dispose = undefined;
    suspend();
    try {
      dispose = mountMissionBattle(session, {
        level: playerMission(level, campaign), plan, army: data.army, settings: GAME_SETTINGS, tuning: TUNING_DEFAULTS, heading: levelHeading,
        controlStyle: isTouchControlStyle(preference) ? preference : GAME_SETTINGS.touchControlStyles[platform],
        onStarted: () => {
          journey.view('mission', missionContext);
          journey.checkpoint('mission_started', missionContext);
        },
        onStartFailed: () => journey.event('navigation_error', { ...missionContext, stage: 'deploy_army' }),
        onControlStyleChange: style => writeSetting(controlKey, style),
        rules: { finale, payout: level.victoryPayout ?? 0, nextTruck: data.nextTruck, unlocks: [...battleUnlocks(data)] },
        savePlan: async draft => {
          const current = save();
          checkCheckpoint(current);
          if (JSON.stringify(draft) === JSON.stringify(current.run?.plan)) return;
          const updated = await store.commit(previous => {
            checkCheckpoint(previous);
            return setPlacement(previous, run.id, run.index, draft);
          });
          checkpointRevision = updated.revision;
        },
        leave: () => closeSession('campaign', true),
        finish(result, _replay, overlay) {
          journey.view('mission_results', missionContext);
          journey.event('mission_finished', { ...missionContext, outcome: result.outcome });
          music.setContext('ui');
          const acceptanceId = makeId();
          overlay.innerHTML = reportView(result, levelHeading, finale);
          const note = overlay.querySelector<HTMLElement>('[data-report-error]')!;
          const actions = [...overlay.querySelectorAll<HTMLButtonElement>('[data-report-action]')];
          overlay.onclick = async event => {
            const button = (event.target as Element).closest<HTMLButtonElement>('[data-report-action]');
            if (!button || button.disabled) return;
            actions.forEach(action => { action.disabled = true; });
            note.hidden = true;
            try {
              if (button.dataset.reportAction === 'retry') { checkCheckpoint(save()); await openMission(plan); return; }
              const { victory } = acceptMission(data, content, run.id, run.index, result);
              await store.commit(previous => {
                checkCheckpoint(previous);
                return acceptMission(previous, content, run.id, run.index, result).next;
              }, acceptanceId);
              if (!victory) { closeSession('armory', true); return; }
              dispose?.(); dispose = undefined;
              session.innerHTML = victoryView(victory, save().army.soldiers.length, save().army.credits);
              journey.view('campaign_victory', { campaign_id: campaign.id });
              music.setContext('ui');
              session.querySelector<HTMLButtonElement>('[data-return]')!.onclick = () => closeSession('campaign', true);
            } catch (reason) {
              note.textContent = errorText(reason); note.hidden = false;
              actions.forEach(action => { action.disabled = false; });
            }
          };
          actions.find(button => button.classList.contains('primary'))?.focus({ preventScroll: true });
        },
      });
      journey.view('deployment', missionContext);
      journey.checkpoint('deployment_viewed', missionContext);
      session.querySelector<HTMLButtonElement>('[data-deploy]')?.focus({ preventScroll: true });
    } catch (reason) { closeSession('campaign', true); throw reason; }
  }
  ship.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || button.disabled || busy) return;
    const target = button.dataset.station;
    if (target === 'simulator') { void work(openSimulator); return; }
    if ((target === 'campaign' || target === 'armory') && target !== station) { station = target; tapped = -1; error.hidden = true; show(); }
    const offer = ARMORY.find(item => item.id === button.dataset.unlock);
    if (offer) void work(async () => {
      await store.commit(previous => unlockAbility(previous, offer.id, GAME_SETTINGS.armoryPrices));
      show();
      find<HTMLButtonElement>('[data-station="campaign"]').focus({ preventScroll: true });
    });
    if (button.dataset.action === 'abandon') {
      const { campaign, run } = currentMission(save(), content);
      dialog.innerHTML = `<h2>Abandon ${safe(campaign.planet ?? campaign.name)}?</h2><p>This ends the current run. You can start again from the first mission.</p>
        <button type="button" class="primary" data-keep autofocus>Keep campaign</button><button type="button" class="danger" data-confirm>Abandon campaign</button>`;
      dialog.querySelector<HTMLButtonElement>('[data-keep]')!.onclick = () => dialog.close();
      dialog.querySelector<HTMLButtonElement>('[data-confirm]')!.onclick = () => {
        dialog.close();
        void work(async () => {
          await store.commit(previous => {
            if (previous.run?.id !== run.id) throw new Error('This campaign has changed.');
            return abandonCampaign(previous);
          });
          focused = Math.max(0, planets.indexOf(campaign)); tapped = -1; show();
        });
      };
      dialog.showModal();
    }
  });
  window.addEventListener('pagehide', event => { if (!event.persisted) { dispose?.(); scene.dispose(); } }, { once: true });
  show();
  if (destination === 'simulator') void work(openSimulator);
  else find<HTMLButtonElement>('[aria-pressed="true"][data-station]')?.focus({ preventScroll: true });
}

function errorText(reason: unknown) { return reason instanceof Error ? reason.message : String(reason); }
