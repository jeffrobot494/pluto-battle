import { abilityCost, reinforcementCount } from './abilities.ts';
import type { GroundPoint } from './battle-input.ts';
import { CAMPAIGN_PRICES } from './content.ts';
import { JUST_TAP, justTapAbilityRadius, type JustTapAbilitySettings } from './just-tap.ts';
import { nearestEligible, type MissionAttempt } from './mission-attempt.ts';
import type { ArmyPreview, MissionArmy, MissionSoldier } from './mission.ts';
import type { GroundRing } from './renderer.ts';
import type { BattleSimulation } from './simulation.ts';
import { iconSvg } from './ui-icons.ts';
import { ownedVehicles } from './owned-vehicles.ts';
import { VEHICLE_TYPES, vehicleTypeOf } from './vehicle-types.ts';
import { UPGRADES, type AbilityUpgrade, type InfantryUpgrade, type Upgrade, type UpgradeId } from './upgrades.ts';

/** One soldier's equipment bought on the deploy screen. */
interface Purchase { soldier: number; upgrade: InfantryUpgrade; cost: number }
/** An ability or crew order targeted before battle. Vehicle crews contain persistent roster IDs. */
interface Queued { upgrade: AbilityUpgrade | Extract<Upgrade, { kind: 'vehicle' }>; point: GroundPoint; aim: number | 'just-tap'; radius: number; cost: number; marker: HTMLElement; crews?: number[][] }
/** A charge to show: its cost and where (the soldier it equipped). */
export interface Spend { cost: number; at: GroundPoint }

/**
 * Purchases made on the deploy screen, before the battle exists.
 *
 * Equipment goes onto soldiers in the deploy preview and its cost leaves the shown total at once, but nothing is
 * charged to the army yet: the purchases live here until `launch`, which hands them to the new battle as ordinary
 * tick-0 commands, so MissionAttempt charges them the usual way and replays record them. Rules:
 * - a purchase belongs to one soldier (by army record id) and is refunded if that soldier stops being placed
 *   (their group is removed, Clear All), see `reconcile`;
 * - leaving the deploy screen discards everything, so nothing is spent;
 * - vehicle orders reserve specific crews and credits until mission start; removing their soldiers refunds the order.
 *
 * Command abilities can be targeted too, and are queued for mission start:
 * - one queued order per ability (the battle's cooldown would refuse a second cast at the start anyway); its tile reads
 *   "Queued" until the order is cancelled;
 * - the order's price (by zone size, as in battle) leaves the shown total at once; tapping its marker cancels it and
 *   returns the credits; Clear All cancels every order the same way;
 * - on Deploy, after the equipment, each order is issued to the battle in the order it was queued, through the same
 *   MissionAttempt.issue as a battle tap, before the first tick: it is charged, recorded and validated exactly like a
 *   cast at 0:00, and its delay and cooldown run from mission start. An order the battle refuses (say, a drop pod with
 *   no soldiers left in reserve) is not charged.
 */
export class DeployOrders {
  private purchases: Purchase[] = [];
  private queued: Queued[] = [];
  private readonly layer: HTMLElement;
  /** An order was cancelled from its marker: `refund` credits came back. */
  onCancel?: (refund: number) => void;

  constructor(private readonly preview: ArmyPreview, private readonly army: MissionArmy, private readonly allowed: ReadonlySet<UpgradeId>,
    host: HTMLElement, private readonly justTapAbilities?: JustTapAbilitySettings) {
    this.layer = document.createElement('div');
    this.layer.className = 'deploy-orders';
    host.append(this.layer);
  }

  private get sim() { return this.preview.mission.sim; }
  /** Credits committed on the deploy screen. */
  get spent() { return this.purchases.reduce((sum, p) => sum + p.cost, 0) + this.queued.reduce((sum, q) => sum + q.cost, 0); }
  /** What the player can still spend: the army's credits less everything committed here. */
  get available() { return this.army.credits - this.spent; }

  /** Soldiers left unplaced: the reserve a drop pod would carry. */
  private get reserve() { return this.army.soldiers.length - this.preview.records.size; }

  quote(upgrade: Upgrade, radius: number) { return upgrade.kind === 'ability' ? abilityCost(this.sim.tuning, upgrade.ability, radius) : CAMPAIGN_PRICES[upgrade.id]; }
  /** Why `upgrade` cannot be used now ('' = it can), as the battle's MissionAttempt.status. */
  status(upgrade: Upgrade, radius = .6) {
    if (!this.allowed.has(upgrade.id)) return 'Locked';
    if (upgrade.kind === 'vehicle') {
      if (VEHICLE_TYPES[vehicleTypeOf(upgrade.id)].turret?.range === 'turret' && this.sim.vehicles.range === null) return 'Unavailable';
    }
    if (upgrade.kind === 'ability') {
      if (this.queued.some(q => q.upgrade === upgrade)) return 'Queued';
      if (upgrade.ability === 'reinforce' && !this.reserve) return 'No reserves';
    }
    if (this.quote(upgrade, radius) > this.available) return 'Need credits';
    return '';
  }
  dropSize(radius: number) { return Math.min(this.reserve, reinforcementCount(this.sim.tuning, radius)); }

  /** Buys `upgrade` for placed soldiers, picked as in battle (nearest few for Just Tap, else everyone in the zone). */
  issue(upgrade: Upgrade, point: GroundPoint, aim: number | 'just-tap'): Spend[] {
    if (upgrade.kind === 'ability' || upgrade.kind === 'vehicle') { this.queue(upgrade, point, aim); return []; }
    if (upgrade.kind !== 'weapon' && upgrade.kind !== 'gear' || this.status(upgrade)) return [];
    const { sim, preview } = this, price = this.quote(upgrade, 0), limit = Math.floor(this.available / price);
    const eligible = (slot: number) => preview.records.has(sim.id[slot]) && sim.canUpgrade(slot, upgrade.weapon);
    let ids: number[];
    if (aim === 'just-tap') ids = nearestEligible(sim, point, Math.min(limit, JUST_TAP.upgradeTargetCount), eligible);
    else {
      if (!(aim > 0)) return [];
      ids = [];
      for (let slot = 0; slot < sim.used && ids.length < limit; slot++) {
        if (sim.team[slot] === 0 && eligible(slot) && (sim.x[slot] - point.x) ** 2 + (sim.z[slot] - point.z) ** 2 <= aim ** 2) ids.push(sim.id[slot]);
      }
    }
    const spends: Spend[] = [];
    for (const id of ids) {
      const slot = sim.byId.get(id)!, record = preview.records.get(id)!;
      this.purchases.push({ soldier: record.id, upgrade, cost: price });
      this.equip(slot, upgrade, true);
      spends.push({ cost: price, at: { x: sim.x[slot], y: sim.y[slot], z: sim.z[slot] } });
    }
    return spends;
  }

  /** Queues `upgrade` at `point`, checked as the battle would check a cast there. */
  private queue(upgrade: Queued['upgrade'], point: GroundPoint, aim: number | 'just-tap') {
    const { sim } = this, radius = aim === 'just-tap' ? (upgrade.kind === 'ability' ? justTapAbilityRadius(upgrade.ability, this.justTapAbilities) : .6) : aim;
    if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(point.x) || !Number.isFinite(point.z)
      || Math.abs(point.x) > sim.grid.halfWidth || Math.abs(point.z) > sim.grid.halfDepth || this.status(upgrade, radius)) return;
    let crews: number[][] | undefined;
    if (upgrade.kind === 'vehicle') {
      const type = vehicleTypeOf(upgrade.id), kind = VEHICLE_TYPES[type], size = kind.seats.length;
      const reserved = new Set([...ownedVehicles(this.army).flatMap(v => v.crew), ...this.queued.flatMap(q => q.crews?.flat() ?? [])]);
      const eligible = (slot: number) => {
        const record = this.preview.records.get(sim.id[slot]);
        return !!record && !reserved.has(record.id) && sim.vehicles.canAssignVehicle(slot, type);
      };
      const limit = Math.floor(this.available / this.quote(upgrade, radius));
      const ids = nearestEligible(sim, point, aim === 'just-tap' ? size : limit * size,
        slot => eligible(slot) && (aim === 'just-tap' || (sim.x[slot] - point.x) ** 2 + (sim.z[slot] - point.z) ** 2 <= radius ** 2));
      crews = [];
      for (let n = 0; n < ids.length && crews.length < limit; n += size) {
        const crew = ids.slice(n, n + size);
        if (kind.crew.full && crew.length !== size) break;
        crews.push(crew.map(id => this.preview.records.get(id)!.id));
      }
      if (!crews.length) return;
    }
    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = 'deploy-order';
    marker.style.setProperty('--upgrade', upgrade.color);
    marker.setAttribute('aria-label', `Cancel queued ${upgrade.name}`);
    marker.title = `${upgrade.name} at mission start · tap to cancel`;
    marker.innerHTML = `${iconSvg(upgrade.icon)}<span aria-hidden="true">×</span>`;
    const order: Queued = { upgrade, point: { ...point }, aim, radius, cost: this.quote(upgrade, radius) * (crews?.length ?? 1), marker, crews };
    marker.addEventListener('click', () => this.cancel(order));
    this.layer.append(marker);
    this.queued.push(order);
  }
  private cancel(order: Queued) {
    if (!this.queued.includes(order)) return;
    this.queued = this.queued.filter(q => q !== order);
    order.marker.remove();
    this.onCancel?.(order.cost);
  }
  /** Clear All: cancels every queued order, returning their credits. */
  cancelAll() { for (const order of [...this.queued]) this.cancel(order); }
  /** Ground rings for the queued orders, in their abilities' colours. */
  rings(): GroundRing[] {
    return this.queued.map(({ point, radius, upgrade }) => ({ x: point.x, z: point.z, radius, color: upgrade.color, fill: .45 }));
  }
  /** Keeps each order's cancel marker over its zone's centre. */
  frame(project: (x: number, y: number, z: number) => { x: number; y: number } | null) {
    for (const { marker, point } of this.queued) {
      const screen = project(point.x, point.y, point.z);
      marker.hidden = !screen;
      if (screen) marker.style.transform = `translate(${screen.x}px, ${screen.y}px) translate(-50%, -50%)`;
    }
  }

  /**
   * Keeps purchases in step with the preview, which rebuilds its soldiers on every placement change: re-equips buyers
   * still placed and drops (refunds) the purchases of soldiers who are not. Returns the credits refunded.
   */
  reconcile() {
    if (!this.purchases.length && !this.queued.some(order => order.crews)) return 0;
    const { sim } = this, slots = new Map<number, number>();
    for (const [id, record] of this.preview.records) { const slot = sim.byId.get(id); if (slot !== undefined) slots.set(record.id, slot); }
    let refunded = 0;
    for (const order of [...this.queued]) if (order.crews?.some(crew => crew.some(id => !slots.has(id)))) {
      refunded += order.cost;
      this.queued = this.queued.filter(q => q !== order);
      order.marker.remove();
    }
    this.purchases = this.purchases.filter(purchase => {
      const slot = slots.get(purchase.soldier);
      if (slot === undefined) { refunded += purchase.cost; return false; }
      if (!(sim.inventory[slot] & 1 << purchase.upgrade.weapon)) this.equip(slot, purchase.upgrade, false);
      return true;
    });
    return refunded;
  }

  /** Shows the item on a preview soldier (the preview is never simulated); `pulse` plays the upgrade flash. */
  private equip(slot: number, upgrade: InfantryUpgrade, pulse: boolean) {
    const { sim } = this;
    sim.inventory[slot] |= 1 << upgrade.weapon;
    if (upgrade.kind === 'weapon') sim.weapon[slot] = upgrade.weapon;
    if (pulse) { sim.upgradeWeapon[slot] = upgrade.weapon; sim.upgrades[slot] = (sim.upgrades[slot] + 1) & 0xffff; }
  }

  /**
   * Mission start: equips the same soldiers in the new battle with ordinary upgrade commands before its first tick, so
   * the battle's MissionAttempt charges them and a replay records them at tick 0. `soldiers` maps battle id → record.
   */
  launch(sim: BattleSimulation, soldiers: ReadonlyMap<number, MissionSoldier>, attempt?: MissionAttempt) {
    const battleIds = new Map([...soldiers].map(([id, record]) => [record.id, id]));
    let queued = false;
    for (const upgrade of UPGRADES) {
      if (upgrade.kind !== 'weapon' && upgrade.kind !== 'gear') continue;
      const ids = this.purchases.filter(p => p.upgrade === upgrade).map(p => battleIds.get(p.soldier)).filter((id): id is number => id !== undefined);
      if (ids.length) { sim.queue({ type: 'upgrade', ids, weapon: upgrade.weapon }); queued = true; }
    }
    if (queued) sim.flushCommands();
    this.purchases = [];
    // Vehicle crews use roster IDs while planning; remap them into this freshly built battle.
    for (const { upgrade, crews } of this.queued) if (upgrade.kind === 'vehicle' && crews) {
      for (const crew of crews) {
        const ids = crew.map(id => battleIds.get(id));
        if (ids.some(id => id === undefined)) continue;
        sim.queue({ type: 'deployVehicleCrew', vehicle: vehicleTypeOf(upgrade.id), ids: ids as number[] });
        sim.flushCommands();
      }
    }
    for (const { upgrade, point, aim } of this.queued) if (upgrade.kind === 'ability') attempt?.issue(upgrade, point, aim);
    this.dispose();
  }
  dispose() { this.queued = []; this.layer.remove(); }
}
