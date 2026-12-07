import type { ItemId } from './equipment.ts';
import type { HangarArmy } from './squad-hangar-layout.ts';
import type { VehicleKind } from './squad-vehicles.ts';

/** What the Equip bar can hold: a piece of soldier equipment or a vehicle. */
export type HeldItem = ItemId | VehicleKind;

export type SquadPage = 'home' | 'manage' | 'add' | 'remove' | 'leader' | 'rename' | 'delete' | 'duplicate' | 'equip';
const PAGES: readonly SquadPage[] = ['home', 'manage', 'add', 'remove', 'leader', 'rename', 'delete', 'duplicate', 'equip'];
export interface SquadViewContext {
  readonly focusedId: string;
  readonly viewMode: 'army' | 'squad';
  readonly page: SquadPage;
  readonly selectedSoldiers: readonly number[];
  /** The equipment held down on the Equip bar, if any: tapping or boxing soldiers then equips them with it. */
  readonly itemId?: HeldItem;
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
  itemId?: HeldItem;
  /** Soldiers tapped into the seats of a vehicle that is not formed (or paid for) yet. Never saved: leaving drops it. */
  readonly crew: number[] = [];
  viewMode: 'army' | 'squad' = 'squad';

  constructor(army: HangarArmy, context?: SquadViewContext) {
    if (context) {
      this.activeId = context.focusedId; this.page = PAGES.includes(context.page) ? context.page : 'home'; this.viewMode = context.viewMode;
      this.itemId = context.itemId;
      context.selectedSoldiers.forEach(id => this.selected.add(id));
    } else this.activeId = [...army.squads].sort((a, b) => b.members.length - a.members.length || a.id.localeCompare(b.id))[0]?.id ?? 'unassigned';
    this.reconcile(army);
  }
  equipping() { return this.page === 'equip'; }
  reconcile(army: HangarArmy) {
    const squad = army.squads.find(q => q.id === this.activeId);
    if (!squad) {
      this.activeId = 'unassigned'; this.page = 'home'; this.selected.clear(); this.crew.length = 0;
    } else {
      const members = new Set(squad.members);
      for (const id of this.selected) if (!members.has(id)) this.selected.delete(id);
      if (this.crew.some(id => !members.has(id))) this.crew.length = 0;
    }
  }
  go(page: SquadPage) {
    if (page !== 'equip') this.itemId = undefined;
    this.page = page; this.selected.clear(); this.message = ''; this.crew.length = 0;
  }
  /** Picks up (or puts down) an Equip bar item. A half-filled crew is cancelled, without charge. */
  hold(item: HeldItem | undefined) { this.itemId = item; this.crew.length = 0; }
  backAction(): 'blocked' | 'dismiss' | 'cancel-add' | 'exit' | SquadPage {
    if (this.pending) return 'blocked';
    if (this.message) return 'dismiss';
    if (this.assembly) return 'cancel-add';
    switch (this.page) {
      case 'remove': case 'leader': case 'delete': case 'duplicate': return 'manage';
      case 'home': return 'exit';
      default: return 'home';
    }
  }
  context(): SquadViewContext {
    return snapshotSquadView({ focusedId: this.activeId, viewMode: this.viewMode,
      page: this.assembly ? 'home' : this.page, selectedSoldiers: [...this.selected], itemId: this.itemId });
  }
}
