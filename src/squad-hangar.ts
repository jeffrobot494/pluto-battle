import { SquadHangarScene } from './squad-hangar-scene.ts';
import { makeId } from './content.ts';
import type { HangarArmy } from './squad-hangar-layout.ts';
import { SQUAD_ITEMS, type SquadCommand, type SquadManagement } from './squad-management.ts';
import type { ItemId } from './equipment.ts';
import { SquadScreenState, type SquadPage as Page, type SquadSessionContext } from './squad-screen-state.ts';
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
  const button = (action: string, label: string, disabled = false, style = '') => `<button type="button" data-action="${action}" ${disabled || state.pending ? 'disabled' : ''} class="${style}">${esc(label)}</button>`;
  function render() {
    if (!scene || restoring || events.signal.aborted) return;
    const focused = scene.formation;
    if (!state.assembly && focused.id !== state.activeId) { state.activeId = focused.id; state.page = 'home'; state.selected.clear(); scene.setSelection(state.selected); }
    const q = squad(), count = q?.members.length ?? 0;
    scene.selectionFormation = !state.pending && !state.message ? state.assembly && q ? 'unassigned' : equipping() && q ? q.id : undefined : undefined;
    backButton.disabled = state.pending;
    newButton.disabled = state.pending || !!state.assembly || !free().length;
    scene.setEquipmentPreview([], []);
    wallet.textContent = `${management.read().credits.toLocaleString()} cr`;
    let title = scene.viewMode === 'army' ? `${army.soldiers.length} soldiers · Whole army` : `${focused.name} · ${focused.slots.length} soldiers`;
    let middle = '', bottom = '';
    if (state.assembly) {
      title = q ? `${q.name} · ${count} soldiers` : 'Choose leader';
      middle = button('unassigned', 'Unassigned') + button('assembly', 'Squad');
      bottom = button('finish-add', 'Done', !q, 'primary');
    } else if (state.page === 'equip' && q) {
      title = `Equip · ${state.selected.size} selected`;
      middle = button('all', 'All') + button('clear', 'Clear', !state.selected.size);
      bottom = button('catalog', 'Choose equipment', false, 'primary') + button('home', 'Done');
    } else if (state.page === 'catalog' && q) {
      title = `Equipment · ${state.selected.size} selected`;
      middle = SQUAD_ITEMS.slice(state.catalogPage * 2, state.catalogPage * 2 + 2).map(item => button(`item-${item.id}`, item.name)).join('');
      bottom = button('catalog-more', 'More equipment') + button('home', 'Done');
    } else if (state.page === 'item' && q) {
      const preview = management.equipmentPreview(q.id, [...state.selected], state.itemId);
      title = `${preview.item.name} · ${preview.item.price} cr each`;
      middle = `<span class="hangar-equipment-summary">${preview.selected} selected · ${preview.owned} equipped<br>${preview.stock} in stock${preview.unfunded.length ? ` · <em>${preview.unfunded.length} unfunded</em>` : ''}</span>` + button('owners', 'Select owners', !preview.owners.length);
      bottom = button('give-equipment', `Give ${preview.offered.length} · ${preview.cost} cr`, !preview.offered.length, 'primary') + button('remove-equipment', `Remove ${preview.owned}`, !preview.owned);
      scene.setEquipmentPreview(preview.offered, preview.unfunded);
    } else if (state.page === 'members' && q) {
      middle = button('add', 'Add') + button('remove', 'Remove') + button('leader', 'Leader');
      bottom = button('home', 'Done', false, 'primary');
    } else if (state.page === 'remove' && q) {
      title = `${q.name} · ${state.selected.size} selected`;
      middle = button('all', 'All') + button('clear', 'Clear', !state.selected.size) + button('remove-selected', `Remove ${state.selected.size}`, !state.selected.size, 'danger');
      bottom = button('home', 'Done', false, 'primary');
    } else if (state.page === 'leader' && q) {
      title = 'Choose leader';
      middle = `<span>${esc(army.soldiers.find(s => s.id === q.leader)?.name ?? '')} · Leader</span>`;
      bottom = button('home', 'Done', false, 'primary');
    } else if (state.page === 'manage' && q) {
      middle = button('rename', 'Rename') + button('delete', 'Delete', false, 'danger');
      bottom = button('home', 'Done', false, 'primary');
    } else if (state.page === 'rename' && q) {
      title = 'Squad name';
      middle = `<input aria-label="Squad name" maxlength="40" value="${esc(q.name)}" ${state.pending ? 'disabled' : ''}>`;
      bottom = button('save-name', 'Save', false, 'primary');
    } else if (state.page === 'delete' && q) {
      title = `Delete ${q.name}?`;
      middle = `<span>${count} soldiers and their gear return to Unassigned.</span>`;
      bottom = button('confirm-delete', 'Delete squad', false, 'danger');
    } else if (state.page === 'duplicate' && q) {
      title = `Duplicate ${q.name}`;
      const preview = management.duplicatePreview(q.id);
      middle = `<span>${preview.missing ? `${preview.missing} more soldiers needed` : preview.affordable ? `${count} soldiers · ${preview.cost} cr` : `${count} soldiers · Size only, no extra equipment`}</span>`;
      bottom = button('confirm-duplicate', preview.affordable ? `Duplicate · ${preview.cost} cr` : 'Duplicate · Free', !!preview.missing, 'primary');
    } else {
      state.page = 'home';
      middle = q && scene.viewMode === 'squad' ? button('equip', 'Equip', false, 'primary') + button('members', 'Members') + button('duplicate', 'Duplicate', false, 'primary') + button('manage', 'Manage')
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
    if (q && formation === q.id && (state.page === 'remove' || equipping())) {
      if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
      scene?.setSelection(state.selected); render(); return true;
    }
    if (q && formation === q.id && state.page === 'leader') {
      void perform({ type: 'leader', id: q.id, soldier: id }, () => { state.page = 'members'; sync(q.id); }); return true;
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
    if (action?.startsWith('item-') && q) { state.itemId = action.slice(5) as ItemId; state.page = 'item'; render(); return; }
    if (action === 'catalog-more') { state.catalogPage = (state.catalogPage + 1) % Math.ceil(SQUAD_ITEMS.length / 2); render(); return; }
    if (action === 'owners' && q) { state.selected.clear(); management.equipmentPreview(q.id, [], state.itemId).owners.forEach(id => state.selected.add(id)); scene.setSelection(state.selected); render(); return; }
    if ((action === 'give-equipment' || action === 'remove-equipment') && q) {
      void perform({ type: action, id: q.id, item: state.itemId, soldiers: [...state.selected] }, () => sync(q.id)); return;
    }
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
      void perform({ type: 'rename', id: q.id, name }, () => { state.page = 'manage'; sync(q.id); }); return;
    }
    if (action === 'confirm-delete' && q) {
      void perform({ type: 'delete', id: q.id }, () => { state.page = 'home'; sync('unassigned'); scene?.focusId('unassigned'); }); return;
    }
    if (action === 'confirm-duplicate' && q) {
      const newId = makeId();
      void perform({ type: 'duplicate', id: q.id, newId }, () => { state.page = 'home'; sync(newId); scene?.focusId(newId); }); return;
    }
    if (['home', 'members', 'remove', 'leader', 'manage', 'rename', 'delete', 'duplicate', 'equip', 'catalog'].includes(action ?? '')) go(action as Page);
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
    scene.onRectangle = ids => {
      if (state.pending || state.message) return;
      const q = squad();
      if (state.assembly && q) {
        const available = new Set(free().map(s => s.id)), recruits = ids.filter(id => available.has(id));
        if (recruits.length) void perform({ type: 'add', id: q.id, soldiers: recruits }, () => sync('unassigned'));
      } else if (equipping()) { ids.forEach(id => state.selected.add(id)); scene?.setSelection(state.selected); render(); }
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
