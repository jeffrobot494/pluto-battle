import { SquadHangarScene } from './squad-hangar-scene.ts';
import { makeId } from './content.ts';
import type { HangarArmy } from './squad-hangar-layout.ts';
import { SQUAD_ITEMS, type SquadCommand, type SquadManagement } from './squad-management.ts';
import type { ItemId } from './equipment.ts';
import { UPGRADES } from './upgrades.ts';
import { playDeniedSound, playPurchaseSound } from './ui-sounds.ts';
import { SquadScreenState, type HeldItem, type SquadPage as Page, type SquadSessionContext } from './squad-screen-state.ts';
import { VEHICLE_NAMES, isVehicleKind, type VehicleKind, type VehiclePreview } from './squad-vehicles.ts';
import { creditAmountHtml, TANK_ICON, withCreditSymbols } from './ui-icons.ts';
import './holo-theme.css';
import './squad-hangar.css';

const esc = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function mountSquadHangar(host: HTMLElement, initial: HangarArmy, back: () => void, management: SquadManagement, context: SquadSessionContext = { remember() {} }) {
  const root = document.createElement('section'); root.className = 'squad-hangar';
  root.innerHTML = `<div class="hangar-stage"><span class="hangar-status" role="status">Loading hangar…</span>
    <button type="button" class="hangar-corner hangar-new" data-action="create" aria-label="New squad" disabled><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M19 5h10v14h14v10H29v14H19V29H5V19h14z"/></svg></button></div>
    <button type="button" class="hangar-corner hangar-back" data-action="back">Back</button>
    <footer class="hangar-controls"><div class="hangar-heading"><strong class="hangar-current">Squad Management</strong><small data-wallet></small></div>
    <div class="hangar-body"></div><nav class="hangar-actions"></nav></footer>`;
  host.replaceChildren(root);
  const stage = root.querySelector<HTMLElement>('.hangar-stage')!, status = root.querySelector<HTMLElement>('.hangar-status')!;
  const heading = root.querySelector<HTMLElement>('.hangar-current')!, wallet = root.querySelector<HTMLElement>('[data-wallet]')!;
  const body = root.querySelector<HTMLElement>('.hangar-body')!, actions = root.querySelector<HTMLElement>('.hangar-actions')!;
  const backButton = root.querySelector<HTMLButtonElement>('.hangar-back')!, newButton = root.querySelector<HTMLButtonElement>('.hangar-new')!;
  const events = new AbortController();
  let army = initial, scene: SquadHangarScene | undefined;
  let restoring = true;
  const state = new SquadScreenState(initial, context.initial);
  const equipping = () => state.equipping();
  const squad = () => army.squads.find(q => q.id === (state.assembly?.id ?? state.activeId));
  const free = () => {
    const assigned = new Set(army.squads.flatMap(q => q.members));
    return army.soldiers.filter(s => !assigned.has(s.id)).sort((a, b) => b.level - a.level || a.id - b.id);
  };
  function shownArmy(): HangarArmy {
    return state.assembly?.fresh && !squad() ? { ...army, squads: [...army.squads, { id: state.assembly.id, name: state.assembly.name, members: [] }] } : army;
  }
  const button = (action: string, label: string, disabled = false, style = '') => `<button type="button" data-action="${action}" ${disabled || state.pending ? 'disabled' : ''} class="${style}">${withCreditSymbols(label)}</button>`;
  /** The bar's own Back to the squad's Equip/Manage choice; named apart from the corner Back, which leaves the screen. */
  const barBack = () => `<button type="button" class="hangar-bar-back" data-action="home" aria-label="Back to squad" ${state.pending ? 'disabled' : ''}>Back</button>`;
  /** An Equip bar item, drawn like the mission's equipment buttons; pressed while it is the held item. */
  function itemTile(squadId: string, id: ItemId, count: number) {
    const item = SQUAD_ITEMS.find(item => item.id === id)!, look = UPGRADES.find(u => u.id === id)!;
    const preview = management.equipmentPreview(squadId, [], id);
    const cost = preview.stock ? `${preview.stock} in stock` : `${item.price} cr`;
    return `<button type="button" class="hangar-item" data-action="item-${id}" aria-pressed="${state.itemId === id}" style="--upgrade: ${look.color}"
      aria-label="${esc(item.name)}, ${item.price} credits each, ${preview.owners.length} of ${count} equipped" ${state.pending ? 'disabled' : ''}>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${look.icon}</svg>
      <span>${esc(look.label)}</span><small>${withCreditSymbols(cost)}</small></button>`;
  }
  /** A vehicle on the Equip bar: held, tapped soldiers fill its seats and it is formed (and paid for) once they are full. */
  function vehicleTile(squadId: string, kind: VehicleKind) {
    const preview = management.vehiclePreview(squadId, kind), look = UPGRADES.find(u => u.id === kind);
    const name = look?.name ?? VEHICLE_NAMES[kind];
    const cost = preview.stock ? `${preview.stock} in stock` : preview.price ? `${preview.price} cr` : 'No spare hull';
    return `<button type="button" class="hangar-item" data-action="item-${kind}" aria-pressed="${state.itemId === kind}" style="--upgrade: ${look?.color ?? 'var(--holo)'}"
      aria-label="${esc(name)}, ${preview.seats} crew, ${cost}, ${preview.vehicles.length} in this squad" ${state.pending ? 'disabled' : ''}>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${look?.icon ?? TANK_ICON}</svg>
      <span>${esc(look?.label ?? name)}</span><small>${withCreditSymbols(cost)}</small></button>`;
  }
  /** Purchase feedback on the credits readout: it pops (or shakes red when nothing was affordable) and the spend floats up from it. */
  function walletEffect(kind: 'spend' | 'denied', text: string) {
    wallet.removeAttribute('data-effect'); void wallet.offsetWidth; wallet.dataset.effect = kind;
    wallet.addEventListener('animationend', () => wallet.removeAttribute('data-effect'), { once: true });
    const float = document.createElement('span'); float.className = 'hangar-wallet-float'; float.dataset.effect = kind;
    float.innerHTML = withCreditSymbols(text); float.setAttribute('aria-hidden', 'true');
    wallet.parentElement!.append(float); float.addEventListener('animationend', () => float.remove(), { once: true });
  }
  /** Equips the held item: soldiers without it get it (cha-ching); a tap on a soldier who already has it takes it off into stock. */
  function equipSoldiers(ids: number[], tap: boolean) {
    const q = squad(), item = state.itemId;
    if (!q || !item || isVehicleKind(item) || !ids.length) return;
    const preview = management.equipmentPreview(q.id, ids, item), owned = new Set(preview.owners);
    if (ids.every(id => owned.has(id))) {
      if (tap) void perform({ type: 'remove-equipment', id: q.id, item, soldiers: ids }, () => sync(q.id));
      return;
    }
    if (!preview.offered.length) { playDeniedSound(); walletEffect('denied', 'Not enough credits'); return; }
    // The sound plays inside the tap so mobile browsers allow it; the store write that follows is local and quick.
    playPurchaseSound();
    void perform({ type: 'give-equipment', id: q.id, item, soldiers: ids }, () => {
      sync(q.id);
      const short = preview.unfunded.length ? ` · ${preview.unfunded.length} short` : '';
      walletEffect('spend', (preview.cost ? `−${preview.cost.toLocaleString()} cr` : 'From stock') + short);
    });
  }
  /** Seats the soldiers: empty seats in the squad's damaged vehicles first, then as many full crews as stock and credits allow.
   * Fewer soldiers than a full crew wait in `state.crew`; nothing is charged until a crew is complete. */
  function seatSoldiers(ids: number[]) {
    const q = squad(), kind = state.itemId;
    if (!q || !isVehicleKind(kind)) return;
    const preview = management.vehiclePreview(q.id, kind), riders = new Set(preview.riders);
    const pool = [...state.crew, ...ids.filter(id => !riders.has(id) && !state.crew.includes(id))];
    const board: { vehicle: number; soldiers: number[] }[] = [];
    for (const open of preview.open) if (pool.length) board.push({ vehicle: open.vehicle, soldiers: pool.splice(0, open.seats) });
    const full = Math.floor(pool.length / preview.seats), formed = Math.min(full, preview.affordable);
    const crews = Array.from({ length: formed }, () => pool.splice(0, preview.seats));
    state.crew.length = 0;
    if (full > formed) pool.splice(0, (full - formed) * preview.seats);
    state.crew.push(...pool.slice(0, preview.seats - 1));
    if (!board.length && !crews.length) {
      if (full) { playDeniedSound(); walletEffect('denied', preview.price ? 'Not enough credits' : 'No spare hull'); }
      scene?.setSelection(state.crew); render(); return;
    }
    const fromStock = Math.min(preview.stock, crews.length), cost = (crews.length - fromStock) * preview.price;
    if (crews.length) playPurchaseSound();
    void perform({ type: 'form-vehicles', id: q.id, vehicle: kind, crews, board }, () => {
      sync(q.id);
      if (crews.length) walletEffect('spend', (cost ? `−${cost.toLocaleString()} cr` : 'From stock') + (full > formed ? ` · ${full - formed} short` : ''));
    });
  }
  /** A tap adds the soldier to the waiting crew, or takes them back out of it. */
  function seatTap(id: number) {
    const at = state.crew.indexOf(id);
    if (at < 0) { seatSoldiers([id]); return; }
    state.crew.splice(at, 1); scene?.setSelection(state.crew); render();
  }
  function crewTitle(preview: VehiclePreview) {
    const name = VEHICLE_NAMES[preview.kind];
    if (state.crew.length) return `${name} · ${state.crew.length} of ${preview.seats} seats`;
    const empty = preview.open.reduce((sum, open) => sum + open.seats, 0);
    return empty ? `${name} · ${empty} empty seat${empty === 1 ? '' : 's'} · tap soldiers` : `${name} · tap or box ${preview.seats} soldiers`;
  }
  function render() {
    if (!scene || restoring || events.signal.aborted) return;
    const focused = scene.formation, heldItem = state.itemId;
    if (!state.assembly && focused.id !== state.activeId) {
      // Moving to another squad keeps the Equip bar (and the held item) so the player can carry on equipping there.
      state.activeId = focused.id; state.go(state.page === 'equip' && focused.id !== 'unassigned' ? 'equip' : 'home');
      if (state.page === 'equip') state.itemId = heldItem; scene.setSelection(state.selected);
    }
    const q = squad(), count = q?.members.length ?? 0;
    scene.selectionFormation = !state.pending && !state.message ? state.assembly && q ? 'unassigned' : equipping() && q && state.itemId ? q.id : undefined : undefined;
    backButton.disabled = state.pending;
    newButton.disabled = state.pending || !!state.assembly || !free().length;
    scene.setEquipmentPreview([], []);
    wallet.innerHTML = creditAmountHtml(management.read().credits.toLocaleString());
    let title = scene.viewMode === 'army' ? `${army.soldiers.length} soldiers · Whole army` : `${focused.name} · ${focused.members} soldiers`;
    let middle = '', bottom = '';
    if (state.assembly) {
      title = q ? `${q.name} · ${count} soldiers` : 'Choose leader';
      middle = button('unassigned', 'Unassigned') + button('assembly', 'Squad');
      bottom = button('finish-add', 'Done', !q, 'primary');
    } else if (state.page === 'equip' && q) {
      const { unlocked, vehicles } = management.read(), offered: HeldItem[] = [...unlocked, ...vehicles];
      if (state.itemId && !offered.includes(state.itemId)) state.hold(undefined);
      const kind = isVehicleKind(state.itemId) ? state.itemId : undefined, held = SQUAD_ITEMS.find(item => item.id === state.itemId);
      title = !offered.length ? 'Equip · no equipment unlocked yet' : kind ? crewTitle(management.vehiclePreview(q.id, kind))
        : held ? `${held.name} · tap or box soldiers` : 'Equip · choose equipment';
      middle = barBack() + (offered.length ? unlocked.map(id => itemTile(q.id, id, count)).join('') + vehicles.map(id => vehicleTile(q.id, id)).join('')
        : '<span>Win missions to unlock equipment.</span>');
      // The held item's owners are ringed, so each tap visibly adds (or removes) one; a vehicle rings its waiting crew.
      state.selected.clear();
      if (kind) state.crew.forEach(id => state.selected.add(id));
      else if (held) management.equipmentPreview(q.id, [], held.id).owners.forEach(id => state.selected.add(id));
      scene.setSelection(state.selected);
    } else if (state.page === 'manage' && q) {
      title = `${q.name} · ${count} soldiers`;
      middle = button('add', 'Add') + button('remove', 'Remove') + button('leader', 'Leader');
      bottom = barBack() + button('duplicate', 'Duplicate') + button('delete', 'Delete', false, 'danger');
    } else if (state.page === 'remove' && q) {
      title = `${q.name} · ${state.selected.size} selected`;
      middle = button('all', 'All') + button('clear', 'Clear', !state.selected.size) + button('remove-selected', `Remove ${state.selected.size}`, !state.selected.size, 'danger');
      bottom = button('manage', 'Done', false, 'primary');
    } else if (state.page === 'leader' && q) {
      title = 'Choose leader';
      middle = `<span>${esc(army.soldiers.find(s => s.id === q.leader)?.name ?? '')} · Leader</span>`;
      bottom = button('manage', 'Done', false, 'primary');
    } else if (state.page === 'rename' && q) {
      title = 'Squad name';
      middle = `<input aria-label="Squad name" maxlength="40" value="${esc(q.name)}" ${state.pending ? 'disabled' : ''}>`;
      bottom = button('home', 'Cancel') + button('save-name', 'Save', false, 'primary');
    } else if (state.page === 'delete' && q) {
      title = `Delete ${q.name}?`;
      middle = `<span>${count} soldiers and their gear return to Unassigned.</span>`;
      bottom = button('manage', 'Cancel') + button('confirm-delete', 'Delete squad', false, 'danger');
    } else if (state.page === 'duplicate' && q) {
      title = `Duplicate ${q.name}`;
      const preview = management.duplicatePreview(q.id);
      middle = `<span>${preview.missing ? `${preview.missing} more soldiers needed` : preview.affordable ? `${count} soldiers · ${creditAmountHtml(String(preview.cost))}` : `${count} soldiers · Size only, no extra equipment`}</span>`;
      bottom = button('manage', 'Cancel') + button('confirm-duplicate', preview.affordable ? `Duplicate · ${preview.cost} cr` : 'Duplicate · Free', !!preview.missing, 'primary');
    } else {
      state.page = 'home';
      middle = q && scene.viewMode === 'squad' ? button('equip', 'Equip', false, 'primary') + button('manage', 'Manage')
        : `<span>${army.soldiers.length ? `${free().length} unassigned` : 'No soldiers in army'}</span>`;
      bottom = '';
    }
    heading.textContent = title;
    body.innerHTML = state.message ? `<span class="hangar-error" role="alert">${esc(state.message)}</span>${button('dismiss', 'OK')}` : middle;
    actions.innerHTML = bottom;
    root.setAttribute('aria-busy', String(state.pending));
    state.viewMode = scene.viewMode;
    context.remember(state.context());
  }
  function sync(focus = scene?.formation.id ?? 'unassigned') { scene?.setArmy(shownArmy(), focus); }
  async function perform(command: SquadCommand, after: () => void) {
    if (state.pending || events.signal.aborted) return;
    state.pending = true; state.message = ''; render();
    try {
      const next = await management.change(command);
      if (events.signal.aborted) return;
      army = next.army; after();
    } catch (reason) {
      if (events.signal.aborted) return;
      army = management.read().army; sync();
      state.message = reason instanceof Error ? reason.message : String(reason);
    } finally { state.pending = false; render(); }
  }
  function go(next: Page) { state.go(next); scene?.setSelection(state.selected); render(); }
  function requestBack() {
    if (events.signal.aborted || !scene) return false;
    const action = state.backAction();
    if (action === 'exit') return false;
    if (action === 'blocked') return true;
    if (action === 'dismiss') { state.message = ''; render(); return true; }
    if (action === 'cancel-add') {
      const draft = state.assembly!, q = squad();
      const finish = () => {
        state.assembly = undefined; state.go('home');
        const focus = !draft.fresh && q ? q.id : 'unassigned';
        sync(focus); scene?.focusId(focus);
      };
      if (draft.fresh && q) void perform({ type: 'delete', id: draft.id }, finish);
      else finish();
      return true;
    }
    go(action); return true;
  }
  function tapSoldier(id: number, formation: string) {
    if (state.pending || state.message) return true;
    const q = squad();
    if (state.assembly) {
      if (formation !== 'unassigned') return true;
      if (!q) void perform({ type: 'create', id: state.assembly.id, name: state.assembly.name, leader: id }, () => { state.page = 'add'; sync('unassigned'); });
      else void perform({ type: 'add', id: q.id, soldiers: [id] }, () => sync('unassigned'));
      return true;
    }
    if (equipping()) {
      if (q && formation === q.id && isVehicleKind(state.itemId)) seatTap(id);
      else if (q && formation === q.id && state.itemId) equipSoldiers([id], true);
      return true;
    }
    if (q && formation === q.id && state.page === 'remove') {
      if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
      scene?.setSelection(state.selected); render(); return true;
    }
    if (q && formation === q.id && state.page === 'leader') {
      void perform({ type: 'leader', id: q.id, soldier: id }, () => { state.page = 'manage'; sync(q.id); }); return true;
    }
    return false;
  }
  root.addEventListener('click', event => {
    const target = (event.target as Element).closest<HTMLButtonElement>('[data-action]');
    if (!target || target.disabled || state.pending) return;
    const action = target.dataset.action, q = squad();
    if (action === 'exit' || action === 'back') { if (!requestBack()) back(); return; }
    if (!scene) return;
    if (action === 'dismiss') { state.message = ''; render(); return; }
    if (action?.startsWith('item-') && q) { const id = action.slice(5) as HeldItem; state.hold(state.itemId === id ? undefined : id); render(); return; }
    if (action === 'create') {
      const used = new Set(army.squads.map(s => s.name)); let number = 1;
      while (used.has(`Squad ${number}`)) number++;
      state.assembly = { id: makeId(), name: `Squad ${number}`, fresh: true };
      state.go('leader'); scene.setSelection(state.selected); sync('unassigned'); scene.focusId('unassigned'); return;
    }
    if (action === 'unassigned') { scene.focusId('unassigned'); return; }
    if (action === 'assembly' && state.assembly) { scene.focusId(state.assembly.id); return; }
    if (action === 'add' && q) { state.assembly = { id: q.id, name: q.name, fresh: false }; state.page = 'add'; scene.focusId('unassigned'); return; }
    if (action === 'finish-add' && q) { const id = q.id; state.assembly = undefined; state.page = 'home'; sync(id); scene.focusId(id); return; }
    if (action === 'all' && q) { q.members.forEach(id => state.selected.add(id)); scene.setSelection(state.selected); render(); return; }
    if (action === 'clear') { state.selected.clear(); scene.setSelection(state.selected); render(); return; }
    if (action === 'remove-selected' && q) {
      void perform({ type: 'remove', id: q.id, soldiers: [...state.selected] }, () => { state.selected.clear(); scene?.setSelection(state.selected); if (!squad()) state.page = 'home'; sync(squad() ? q.id : 'unassigned'); }); return;
    }
    if (action === 'save-name' && q) {
      const name = body.querySelector<HTMLInputElement>('input')!.value;
      void perform({ type: 'rename', id: q.id, name }, () => { state.page = 'home'; sync(q.id); }); return;
    }
    if (action === 'confirm-delete' && q) {
      void perform({ type: 'delete', id: q.id }, () => { state.page = 'home'; sync('unassigned'); scene?.focusId('unassigned'); }); return;
    }
    if (action === 'confirm-duplicate' && q) {
      const newId = makeId();
      void perform({ type: 'duplicate', id: q.id, newId }, () => { state.page = 'home'; sync(newId); scene?.focusId(newId); }); return;
    }
    if (['home', 'remove', 'leader', 'manage', 'rename', 'delete', 'duplicate', 'equip'].includes(action ?? '')) go(action as Page);
  }, { signal: events.signal });
  root.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.target as Element).matches('input')) root.querySelector<HTMLButtonElement>('[data-action="save-name"]')?.click();
  }, { signal: events.signal });
  // On desktop the stage fills the window and the controls band sits over its bottom (src/ui-frame.css); on phones the band
  // sits below the stage, so this is 0. The camera frames the squads above the band, and the New squad button clears it.
  const footer = root.querySelector<HTMLElement>('.hangar-controls')!;
  const coveredByBand = () => Math.max(0, stage.getBoundingClientRect().bottom - footer.getBoundingClientRect().top);
  function fitBand() { const band = coveredByBand(); root.style.setProperty('--hangar-band', `${band}px`); scene?.setBottomInset(band); }
  const bandObserver = new ResizeObserver(fitBand);
  bandObserver.observe(stage); bandObserver.observe(footer);
  events.signal.addEventListener('abort', () => bandObserver.disconnect());
  void SquadHangarScene.open(stage, army, render, events.signal).then(loaded => {
    if (events.signal.aborted) { loaded.dispose(); return; }
    scene = loaded; scene.onSoldierTap = tapSoldier; fitBand();
    // Tapping a squad's name label (or its pencil) renames that squad; the label tap has already focused it.
    scene.onLabelTap = id => {
      if (state.pending || state.message || state.assembly || !army.squads.some(q => q.id === id)) return;
      go('rename');
      const input = body.querySelector<HTMLInputElement>('input'); input?.focus(); input?.select();
    };
    scene.onRectangle = ids => {
      if (state.pending || state.message) return;
      const q = squad();
      if (state.assembly && q) {
        const available = new Set(free().map(s => s.id)), recruits = ids.filter(id => available.has(id));
        if (recruits.length) void perform({ type: 'add', id: q.id, soldiers: recruits }, () => sync('unassigned'));
      } else if (equipping() && isVehicleKind(state.itemId)) seatSoldiers(ids);
      else if (equipping()) equipSoldiers(ids, false);
    };
    // With a vehicle held, tapping one of the squad's vehicles of that kind returns it to stock; its crew step out.
    scene.onVehicleTap = (vehicle, formation) => {
      const q = squad(), parked = scene?.formation.vehicles.find(v => v.id === vehicle);
      if (state.pending || state.message || !equipping() || !q || formation !== q.id || !parked || parked.type !== state.itemId) return false;
      state.crew.length = 0;
      void perform({ type: 'disband-vehicle', id: q.id, vehicle }, () => sync(q.id));
      return true;
    };
    scene.focusId(state.activeId);
    if (state.viewMode === 'army') scene.wholeArmy();
    scene.setSelection(state.selected);
    restoring = false; status.remove(); render();
    if (import.meta.env.MODE === 'browser-test' || import.meta.env.DEV) Object.assign(window, { __hangar: scene });
  }).catch(reason => {
    if (events.signal.aborted) return;
    status.textContent = 'Hangar could not load. Please go back and try again.';
    console.error('Squad hangar failed to load', reason);
  });
  return Object.assign(() => {
    events.abort(); scene?.dispose(); root.remove();
    if ('__hangar' in window) delete (window as unknown as Record<string, unknown>).__hangar;
  }, { back: requestBack });
}
