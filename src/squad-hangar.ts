import { SquadHangarScene } from './squad-hangar-scene.ts';
import { makeId } from './content.ts';
import type { HangarArmy } from './squad-hangar-layout.ts';
import { SQUAD_ITEMS, type SquadCommand, type SquadManagement } from './squad-management.ts';
import type { ItemId } from './equipment.ts';
import './squad-hangar.css';

type Page = 'home' | 'members' | 'add' | 'remove' | 'leader' | 'manage' | 'rename' | 'delete' | 'duplicate' | 'equip' | 'catalog' | 'item';
const esc = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function mountSquadHangar(host: HTMLElement, initial: HangarArmy, back: () => void, management: SquadManagement) {
  const root = document.createElement('section'); root.className = 'squad-hangar';
  root.innerHTML = `<div class="hangar-stage"><span class="hangar-status" role="status">Loading hangar…</span></div>
    <footer class="hangar-controls"><div class="hangar-heading"><strong class="hangar-current">Squad Management</strong><small data-wallet></small></div>
    <div class="hangar-body"></div><nav class="hangar-actions"><button data-action="exit">Back</button></nav></footer>`;
  host.replaceChildren(root);
  const stage = root.querySelector<HTMLElement>('.hangar-stage')!, status = root.querySelector<HTMLElement>('.hangar-status')!;
  const heading = root.querySelector<HTMLElement>('.hangar-current')!, wallet = root.querySelector<HTMLElement>('[data-wallet]')!;
  const body = root.querySelector<HTMLElement>('.hangar-body')!, actions = root.querySelector<HTMLElement>('.hangar-actions')!;
  const events = new AbortController();
  let army = initial, scene: SquadHangarScene | undefined, page: Page = 'home', activeId = '', pending = false, message = '';
  let assembly: { id: string; name: string; fresh: boolean } | undefined;
  const selected = new Set<number>();
  let itemId: ItemId = 'sniper', catalogPage = 0;
  const equipping = () => ['equip', 'catalog', 'item'].includes(page);
  const squad = () => army.squads.find(q => q.id === (assembly?.id ?? activeId));
  const free = () => {
    const assigned = new Set(army.squads.flatMap(q => q.members));
    return army.soldiers.filter(s => !assigned.has(s.id)).sort((a, b) => b.level - a.level || a.id - b.id);
  };
  function shownArmy(): HangarArmy {
    return assembly?.fresh && !squad() ? { ...army, squads: [...army.squads, { id: assembly.id, name: assembly.name, members: [] }] } : army;
  }
  const button = (action: string, label: string, disabled = false, style = '') => `<button type="button" data-action="${action}" ${disabled || pending ? 'disabled' : ''} class="${style}">${esc(label)}</button>`;
  function render() {
    if (!scene || events.signal.aborted) return;
    const focused = scene.formation;
    if (!assembly && focused.id !== activeId) { activeId = focused.id; page = 'home'; selected.clear(); scene.setSelection(selected); }
    const q = squad(), count = q?.members.length ?? 0;
    scene.selectionFormation = equipping() && q && !pending && !message ? q.id : undefined;
    scene.setEquipmentPreview([], []);
    wallet.textContent = `${management.read().credits.toLocaleString()} cr`;
    let title = scene.viewMode === 'army' ? `${army.soldiers.length} soldiers · Whole army` : `${focused.name} · ${focused.slots.length} soldiers`;
    let middle = '', bottom = '';
    if (assembly) {
      title = q ? `${q.name} · ${count} soldiers` : 'Choose leader';
      middle = (q ? button('add5', 'Add 5', !free().length, 'primary') : '') + button('unassigned', 'Unassigned') + button('assembly', 'Squad');
      bottom = button('cancel-add', assembly.fresh ? 'Cancel' : 'Back') + button('finish-add', 'Done', !q, 'primary');
    } else if (page === 'equip' && q) {
      title = `Equip · ${selected.size} selected`;
      middle = button('all', 'All') + button('clear', 'Clear', !selected.size);
      bottom = button('catalog', 'Choose equipment', false, 'primary') + button('home', 'Done');
    } else if (page === 'catalog' && q) {
      title = `Equipment · ${selected.size} selected`;
      middle = SQUAD_ITEMS.slice(catalogPage * 2, catalogPage * 2 + 2).map(item => button(`item-${item.id}`, item.name)).join('');
      bottom = button('equip-back', 'Back') + button('catalog-more', 'More equipment') + button('home', 'Done');
    } else if (page === 'item' && q) {
      const preview = management.equipmentPreview(q.id, [...selected], itemId);
      title = `${preview.item.name} · ${preview.item.price} cr each`;
      middle = `<span class="hangar-equipment-summary">${preview.selected} selected · ${preview.owned} equipped<br>${preview.stock} in stock${preview.unfunded.length ? ` · <em>${preview.unfunded.length} unfunded</em>` : ''}</span>` + button('owners', 'Select owners', !preview.owners.length);
      bottom = button('catalog', 'Back') + button('give-equipment', `Give ${preview.offered.length} · ${preview.cost} cr`, !preview.offered.length, 'primary') + button('remove-equipment', `Remove ${preview.owned}`, !preview.owned);
      scene.setEquipmentPreview(preview.offered, preview.unfunded);
    } else if (page === 'members' && q) {
      middle = button('add', 'Add') + button('remove', 'Remove') + button('leader', 'Leader');
      bottom = button('home', 'Back') + button('home', 'Done', false, 'primary');
    } else if (page === 'remove' && q) {
      title = `${q.name} · ${selected.size} selected`;
      middle = button('all', 'All') + button('clear', 'Clear', !selected.size) + button('remove-selected', `Remove ${selected.size}`, !selected.size, 'danger');
      bottom = button('members', 'Back') + button('home', 'Done', false, 'primary');
    } else if (page === 'leader' && q) {
      title = 'Choose leader';
      middle = `<span>${esc(army.soldiers.find(s => s.id === q.leader)?.name ?? '')} · Leader</span>`;
      bottom = button('members', 'Back') + button('home', 'Done', false, 'primary');
    } else if (page === 'manage' && q) {
      middle = button('rename', 'Rename') + button('delete', 'Delete', false, 'danger');
      bottom = button('home', 'Back') + button('home', 'Done', false, 'primary');
    } else if (page === 'rename' && q) {
      title = 'Squad name';
      middle = `<input aria-label="Squad name" maxlength="40" value="${esc(q.name)}" ${pending ? 'disabled' : ''}>`;
      bottom = button('manage', 'Cancel') + button('save-name', 'Save', false, 'primary');
    } else if (page === 'delete' && q) {
      title = `Delete ${q.name}?`;
      middle = `<span>${count} soldiers and their gear return to Unassigned.</span>`;
      bottom = button('manage', 'Cancel') + button('confirm-delete', 'Delete squad', false, 'danger');
    } else if (page === 'duplicate' && q) {
      title = `Duplicate ${q.name}`;
      const preview = management.duplicatePreview(q.id);
      middle = `<span>${preview.missing ? `${preview.missing} more soldiers needed` : preview.affordable ? `${count} soldiers · ${preview.cost} cr` : `${count} soldiers · Size only, no extra equipment`}</span>`;
      bottom = button('home', 'Cancel') + button('confirm-duplicate', preview.affordable ? `Duplicate · ${preview.cost} cr` : 'Duplicate · Free', !!preview.missing, 'primary');
    } else {
      page = 'home';
      middle = q && scene.viewMode === 'squad' ? button('equip', 'Equip', false, 'primary') + button('members', 'Members') + button('duplicate', 'Duplicate', false, 'primary') + button('manage', 'Manage')
        : `<span>${army.soldiers.length ? `${free().length} unassigned` : 'No soldiers in army'}</span>`;
      bottom = button('exit', 'Back') + button('create', 'New squad', !free().length, 'primary') + button('view', scene.viewMode === 'army' ? 'Squad view' : 'Whole army');
    }
    heading.textContent = title;
    body.innerHTML = message ? `<span class="hangar-error" role="alert">${esc(message)}</span>${button('dismiss', 'OK')}` : middle;
    actions.innerHTML = bottom;
    root.setAttribute('aria-busy', String(pending));
  }
  function sync(focus = scene?.formation.id ?? 'unassigned') { scene?.setArmy(shownArmy(), focus); }
  async function perform(command: SquadCommand, after: () => void) {
    if (pending || events.signal.aborted) return;
    pending = true; message = ''; render();
    try {
      const next = await management.change(command);
      if (events.signal.aborted) return;
      army = next.army; after();
    } catch (reason) {
      if (events.signal.aborted) return;
      army = management.read().army; sync();
      message = reason instanceof Error ? reason.message : String(reason);
    } finally { pending = false; render(); }
  }
  function go(next: Page) { const keep = equipping() && ['equip', 'catalog', 'item'].includes(next); page = next; if (!keep) selected.clear(); scene?.setSelection(selected); message = ''; render(); }
  function tapSoldier(id: number, formation: string) {
    if (pending || message) return true;
    const q = squad();
    if (assembly) {
      if (formation !== 'unassigned') return true;
      if (!q) void perform({ type: 'create', id: assembly.id, name: assembly.name, leader: id }, () => { page = 'add'; sync('unassigned'); });
      else void perform({ type: 'add', id: q.id, soldiers: [id] }, () => sync('unassigned'));
      return true;
    }
    if (q && formation === q.id && (page === 'remove' || equipping())) {
      if (selected.has(id)) selected.delete(id); else selected.add(id);
      scene?.setSelection(selected); render(); return true;
    }
    if (q && formation === q.id && page === 'leader') {
      void perform({ type: 'leader', id: q.id, soldier: id }, () => { page = 'members'; sync(q.id); }); return true;
    }
    return false;
  }
  root.addEventListener('click', event => {
    const target = (event.target as Element).closest<HTMLButtonElement>('[data-action]');
    if (!target || target.disabled || pending) return;
    const action = target.dataset.action, q = squad();
    if (action === 'exit') { back(); return; }
    if (!scene) return;
    if (action === 'dismiss') { message = ''; render(); return; }
    if (action?.startsWith('item-') && q) { itemId = action.slice(5) as ItemId; page = 'item'; render(); return; }
    if (action === 'catalog-more') { catalogPage = (catalogPage + 1) % Math.ceil(SQUAD_ITEMS.length / 2); render(); return; }
    if (action === 'equip-back') { go('equip'); return; }
    if (action === 'owners' && q) { selected.clear(); management.equipmentPreview(q.id, [], itemId).owners.forEach(id => selected.add(id)); scene.setSelection(selected); render(); return; }
    if ((action === 'give-equipment' || action === 'remove-equipment') && q) {
      void perform({ type: action, id: q.id, item: itemId, soldiers: [...selected] }, () => sync(q.id)); return;
    }
    if (action === 'view') { if (scene.viewMode === 'army') scene.focus(scene.focusedIndex); else scene.wholeArmy(); return; }
    if (action === 'create') {
      const used = new Set(army.squads.map(s => s.name)); let number = 1;
      while (used.has(`Squad ${number}`)) number++;
      assembly = { id: makeId(), name: `Squad ${number}`, fresh: true };
      page = 'leader'; sync('unassigned'); scene.focusId('unassigned'); return;
    }
    if (action === 'unassigned') { scene.focusId('unassigned'); return; }
    if (action === 'assembly' && assembly) { scene.focusId(assembly.id); return; }
    if (action === 'add' && q) { assembly = { id: q.id, name: q.name, fresh: false }; page = 'add'; scene.focusId('unassigned'); return; }
    if (action === 'add5' && q) { void perform({ type: 'add', id: q.id, soldiers: free().slice(0, 5).map(s => s.id) }, () => sync('unassigned')); return; }
    if (action === 'finish-add' && q) { const id = q.id; assembly = undefined; page = 'home'; sync(id); scene.focusId(id); return; }
    if (action === 'cancel-add' && assembly) {
      const id = assembly.id, fresh = assembly.fresh;
      if (fresh && q) void perform({ type: 'delete', id }, () => { assembly = undefined; page = 'home'; sync('unassigned'); scene?.focusId('unassigned'); });
      else { assembly = undefined; page = 'home'; sync(q ? id : 'unassigned'); scene.focusId(q ? id : 'unassigned'); }
      return;
    }
    if (action === 'all' && q) { q.members.forEach(id => selected.add(id)); scene.setSelection(selected); render(); return; }
    if (action === 'clear') { selected.clear(); scene.setSelection(selected); render(); return; }
    if (action === 'remove-selected' && q) {
      void perform({ type: 'remove', id: q.id, soldiers: [...selected] }, () => { selected.clear(); scene?.setSelection(selected); if (!squad()) page = 'home'; sync(squad() ? q.id : 'unassigned'); }); return;
    }
    if (action === 'save-name' && q) {
      const name = body.querySelector<HTMLInputElement>('input')!.value;
      void perform({ type: 'rename', id: q.id, name }, () => { page = 'manage'; sync(q.id); }); return;
    }
    if (action === 'confirm-delete' && q) {
      void perform({ type: 'delete', id: q.id }, () => { page = 'home'; sync('unassigned'); scene?.focusId('unassigned'); }); return;
    }
    if (action === 'confirm-duplicate' && q) {
      const newId = makeId();
      void perform({ type: 'duplicate', id: q.id, newId }, () => { page = 'home'; sync(newId); scene?.focusId(newId); }); return;
    }
    if (['home', 'members', 'remove', 'leader', 'manage', 'rename', 'delete', 'duplicate', 'equip', 'catalog'].includes(action ?? '')) go(action as Page);
  }, { signal: events.signal });
  root.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.target as Element).matches('input')) root.querySelector<HTMLButtonElement>('[data-action="save-name"]')?.click();
  }, { signal: events.signal });
  void SquadHangarScene.open(stage, army, render, events.signal).then(loaded => {
    if (events.signal.aborted) { loaded.dispose(); return; }
    scene = loaded; scene.onSoldierTap = tapSoldier;
    scene.onRectangle = ids => { if (pending || !equipping()) return; ids.forEach(id => selected.add(id)); scene?.setSelection(selected); render(); };
    activeId = scene.formation.id; status.remove(); render();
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
