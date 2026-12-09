import type { GroundPoint } from './battle-input.ts';
import { CAMPAIGN_PRICES } from './content.ts';
import { JUST_TAP } from './just-tap.ts';
import { nearestEligible } from './mission-attempt.ts';
import type { ArmyPreview, MissionArmy, MissionSoldier } from './mission.ts';
import type { BattleSimulation } from './simulation.ts';
import { UPGRADES, type InfantryUpgrade, type Upgrade, type UpgradeId } from './upgrades.ts';

/** One soldier's equipment bought on the deploy screen. */
interface Purchase { soldier: number; upgrade: InfantryUpgrade; cost: number }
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
 * - vehicles stay battle-only.
 */
export class DeployOrders {
  private purchases: Purchase[] = [];

  constructor(private readonly preview: ArmyPreview, private readonly army: MissionArmy, private readonly allowed: ReadonlySet<UpgradeId>) {}

  private get sim() { return this.preview.mission.sim; }
  /** Credits committed on the deploy screen. */
  get spent() { return this.purchases.reduce((sum, p) => sum + p.cost, 0); }
  /** What the player can still spend: the army's credits less everything committed here. */
  get available() { return this.army.credits - this.spent; }

  quote(upgrade: Upgrade, _radius: number) { return upgrade.kind === 'ability' ? 0 : CAMPAIGN_PRICES[upgrade.id]; }
  /** Why `upgrade` cannot be used now ('' = it can), as the battle's MissionAttempt.status. */
  status(upgrade: Upgrade, radius = .6) {
    if (!this.allowed.has(upgrade.id)) return 'Locked';
    if (upgrade.kind !== 'weapon' && upgrade.kind !== 'gear') return 'In battle';
    if (this.quote(upgrade, radius) > this.available) return 'Need credits';
    return '';
  }
  dropSize(_radius: number) { return 0; }

  /** Buys `upgrade` for placed soldiers, picked as in battle (nearest few for Just Tap, else everyone in the zone). */
  issue(upgrade: Upgrade, point: GroundPoint, aim: number | 'just-tap'): Spend[] {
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

  /**
   * Keeps purchases in step with the preview, which rebuilds its soldiers on every placement change: re-equips buyers
   * still placed and drops (refunds) the purchases of soldiers who are not. Returns the credits refunded.
   */
  reconcile() {
    if (!this.purchases.length) return 0;
    const { sim } = this, slots = new Map<number, number>();
    for (const [id, record] of this.preview.records) { const slot = sim.byId.get(id); if (slot !== undefined) slots.set(record.id, slot); }
    let refunded = 0;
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
  launch(sim: BattleSimulation, soldiers: ReadonlyMap<number, MissionSoldier>) {
    const battleIds = new Map([...soldiers].map(([id, record]) => [record.id, id]));
    let queued = false;
    for (const upgrade of UPGRADES) {
      if (upgrade.kind !== 'weapon' && upgrade.kind !== 'gear') continue;
      const ids = this.purchases.filter(p => p.upgrade === upgrade).map(p => battleIds.get(p.soldier)).filter((id): id is number => id !== undefined);
      if (ids.length) { sim.queue({ type: 'upgrade', ids, weapon: upgrade.weapon }); queued = true; }
    }
    if (queued) sim.flushCommands();
    this.purchases = [];
  }
}
