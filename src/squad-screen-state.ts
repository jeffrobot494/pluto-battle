import type { ItemId } from './equipment.ts';
import type { HangarArmy } from './squad-hangar-layout.ts';

export type SquadPage = 'home' | 'members' | 'add' | 'remove' | 'leader' | 'manage' | 'rename' | 'delete' | 'duplicate' | 'equip' | 'catalog' | 'item';
export interface SquadViewContext {
  readonly focusedId: string;
  readonly viewMode: 'army' | 'squad';
  readonly page: SquadPage;
  readonly selectedSoldiers: readonly number[];
  readonly itemId: ItemId;
  readonly catalogPage: number;
}
export interface SquadSessionContext {
  readonly initial?: SquadViewContext;
  remember(context: SquadViewContext): void;
}
export const snapshotSquadView = (view: SquadViewContext): SquadViewContext =>
  Object.freeze({ ...view, selectedSoldiers: Object.freeze([...view.selectedSoldiers]) });

/** Presentation state and Back policy shared by DOM controls, scene input and app navigation. */
export class SquadScreenState {
  page: SquadPage = 'home';
  activeId = '';
  pending = false;
  message = '';
  assembly?: { id: string; name: string; fresh: boolean };
  readonly selected = new Set<number>();
  itemId: ItemId = 'sniper';
  catalogPage = 0;
  viewMode: 'army' | 'squad' = 'squad';

  constructor(army: HangarArmy, context?: SquadViewContext) {
    if (context) {
      this.activeId = context.focusedId; this.page = context.page; this.viewMode = context.viewMode;
      this.itemId = context.itemId; this.catalogPage = context.catalogPage;
      context.selectedSoldiers.forEach(id => this.selected.add(id));
    } else this.activeId = [...army.squads].sort((a, b) => b.members.length - a.members.length || a.id.localeCompare(b.id))[0]?.id ?? 'unassigned';
    this.reconcile(army);
  }
  equipping() { return ['equip', 'catalog', 'item'].includes(this.page); }
  reconcile(army: HangarArmy) {
    const squad = army.squads.find(q => q.id === this.activeId);
    if (!squad) {
      this.activeId = 'unassigned'; this.page = 'home'; this.selected.clear();
    } else {
      const members = new Set(squad.members);
      for (const id of this.selected) if (!members.has(id)) this.selected.delete(id);
    }
  }
  go(page: SquadPage) {
    const keep = this.equipping() && ['equip', 'catalog', 'item'].includes(page);
    this.page = page; if (!keep) this.selected.clear(); this.message = '';
  }
  backAction(): 'blocked' | 'dismiss' | 'cancel-add' | 'exit' | SquadPage {
    if (this.pending) return 'blocked';
    if (this.message) return 'dismiss';
    if (this.assembly) return 'cancel-add';
    switch (this.page) {
      case 'item': return 'catalog';
      case 'catalog': return 'equip';
      case 'remove': case 'leader': return 'members';
      case 'rename': case 'delete': return 'manage';
      case 'home': return 'exit';
      default: return 'home';
    }
  }
  context(): SquadViewContext {
    return snapshotSquadView({ focusedId: this.activeId, viewMode: this.viewMode,
      page: this.assembly ? 'home' : this.page, selectedSoldiers: [...this.selected],
      itemId: this.itemId, catalogPage: this.catalogPage });
  }
}
