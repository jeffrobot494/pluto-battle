import { ABILITY, abilityCost, castRadius, reinforcementCount } from './abilities.ts';
import type { GroundPoint } from './battle-input.ts';
import { CAMPAIGN_PRICES, ENEMY_REWARD } from './content.ts';
import { withVehicles, type OwnedVehicle } from './owned-vehicles.ts';
import { ARMY_ITEMS } from './equipment.ts';
import { WEAPONS } from './config.ts';
import { killCategory } from './kill-cause.ts';
import { JUST_TAP, justTapAbilityRadius, type JustTapAbilitySettings } from './just-tap.ts';
import type { deployArmy, MissionArmy, MissionResult, MissionSoldier } from './mission.ts';
import { specialtyOf } from './progression.ts';
import type { BattleSimulation } from './simulation.ts';
import { UPGRADES, type AbilityUpgrade, type Upgrade, type UpgradeId } from './upgrades.ts';
import { TRUCK_TYPE, VEHICLE_KEYS, VEHICLE_TYPES, vehicleKeyOf, vehicleTypeOf } from './vehicle-types.ts';

export interface AttemptRules { finale: boolean; payout: number; nextTruck: number; unlocks: UpgradeId[] }
export interface SoldierReport { id: number; name: string; status: 'Survived' | 'Fallen' | 'Evacuated' | 'In reserve' | 'Left behind'; kills: number }
/** `kills`: enemies this item killed (vehicles: their guns, ram and stomp); null for gear that cannot kill. */
type Gear = { item: string; bought: number; retained: number; consumed: number; lost: number; kills: number | null };
export interface AttemptReport {
  opening: number; enemyCredits: number; payout: number; charges: number; refunds: number; closing: number;
  field: number; living: number; evacuated: number; reserve: number;
  /** Soldiers lost: `deaths` (killed during the mission) plus `leftBehind` (still standing when the army retreated). */
  casualties: number; deaths: number; leftBehind: number;
  /**
   * Enemy deaths not credited to an equipment row. Together with the rows' kills they add up to the mission's
   * `defeated`: ability (plasma, drop pod), wreckKills (secondary blasts of vehicles our soldiers destroyed),
   * selfInflicted (killed by their own side) and unattributed (no recorded source or cause).
   */
  abilityKills: number; wreckKills: number; selfInflicted: number; unattributed: number;
  soldiers: SoldierReport[]; gear: Gear[];
}
type Receipt = { item: UpgradeId; cost: number; state: 'pending' | 'charged' | 'refunded' };
/** A command ability queued while the battle is paused (see `MissionAttempt.plan`): its cost is reserved, not charged. */
export interface PlannedOrder { readonly upgrade: AbilityUpgrade; readonly point: GroundPoint; readonly aim: number | 'just-tap'; readonly radius: number; readonly cost: number }

/** Ids of the (up to) `limit` Plutonians nearest `point` that pass `eligible`, nearest first (ties by id). */
export function nearestEligible(sim: BattleSimulation, point: GroundPoint, limit: number, eligible: (slot: number) => boolean) {
  const ids: number[] = [], distances: number[] = [];
  for (let slot = 0; slot < sim.used; slot++) {
    if (sim.team[slot] !== 0 || !eligible(slot)) continue;
    const id = sim.id[slot], distance = (sim.x[slot] - point.x) ** 2 + (sim.y[slot] - point.y) ** 2 + (sim.z[slot] - point.z) ** 2;
    let index = ids.length;
    while (index && (distance < distances[index - 1] || distance === distances[index - 1] && id < ids[index - 1])) index--;
    if (index >= limit) continue;
    for (let next = Math.min(ids.length, limit - 1); next > index; next--) {
      ids[next] = ids[next - 1];
      distances[next] = distances[next - 1];
    }
    ids[index] = id;
    distances[index] = distance;
  }
  return ids;
}

export class MissionAttempt {
  private receipts: Receipt[] = [];
  private casts = new Map<number, { receipt: Receipt; passengers: MissionSoldier[] }>();
  private consumedRockets = 0;
  private defeated = 0;
  private casualtyCursor = 0;
  private balance: number;
  private reservedTrucks = false;
  private completed?: MissionResult;
  private planned: PlannedOrder[] = [];
  private readonly battle: ReturnType<typeof deployArmy>;
  private readonly opening: MissionArmy;
  private readonly rules: AttemptRules;
  private readonly justTapAbilities?: JustTapAbilitySettings;
  readonly allowed: ReadonlySet<UpgradeId>;
  get sim() { return this.battle.sim; }
  get available() { return this.balance - (this.reservedTrucks ? this.sim.vehicles.pendingCrews * CAMPAIGN_PRICES.truck : 0) - this.reserved; }
  /** Credits held for the abilities queued while paused: not spendable, not charged. */
  get reserved() { return this.planned.reduce((sum, order) => sum + order.cost, 0); }
  /** Abilities queued while paused, in the order they will be cast. */
  get plans(): readonly PlannedOrder[] { return this.planned; }

  constructor(battle: ReturnType<typeof deployArmy>, opening: MissionArmy, rules: AttemptRules, justTapAbilities?: JustTapAbilitySettings) {
    this.battle = battle;
    this.opening = opening;
    this.rules = rules;
    this.justTapAbilities = justTapAbilities;
    this.balance = opening.credits;
    this.allowed = new Set(rules.unlocks);
    const { sim, soldiers } = battle;
    sim.enableCasualtyTracking();
    sim.rocketSpent = id => { if (soldiers.has(id)) this.consumedRockets++; };
    sim.upgraded = (id, weapon) => {
      const item = UPGRADES.find(item => (item.kind === 'weapon' || item.kind === 'gear') && item.weapon === weapon);
      if ((item?.kind === 'weapon' || item?.kind === 'gear') && soldiers.has(id)) this.charge(item.id, CAMPAIGN_PRICES[item.id]);
    };
    const mapTruck = sim.vehicles.onDeploy;
    sim.vehicles.onDeploy = (id, team, carriedId, type) => {
      mapTruck?.(id, team, carriedId, type);
      if (team === 0 && carriedId === undefined) { const key = vehicleKeyOf(type ?? TRUCK_TYPE); this.charge(key, CAMPAIGN_PRICES[key]); }
    };
    sim.abilityAccepted = (id, command) => {
      if (!(command.teams & 1)) return;
      const { reserve } = this.battle;
      const tags = new Set(command.drop?.map(drop => drop.tag));
      const passengers = reserve.soldiers.filter(soldier => tags.has(soldier.id));
      reserve.soldiers = reserve.soldiers.filter(soldier => !tags.has(soldier.id));
      this.casts.set(id, { receipt: this.charge(command.ability, abilityCost(sim.tuning, command.ability, command.radius), 'pending'), passengers });
    };
  }

  private charge(item: UpgradeId, cost: number, state: Receipt['state'] = 'charged') {
    const receipt = { item, cost, state };
    this.receipts.push(receipt);
    this.balance -= cost;
    return receipt;
  }

  status(upgrade: Upgrade, radius = .6) {
    if (!this.allowed.has(upgrade.id)) return 'Locked';
    if (upgrade.kind === 'ability') {
      if (this.planned.some(order => order.upgrade === upgrade)) return 'Queued';
      const left = this.cooldown(upgrade);
      if (left > 0) return `${Math.ceil(left)}s`;
      if (upgrade.ability === 'reinforce' && !this.battle.reserve.soldiers.length) return 'No reserves';
    }
    if (upgrade.kind === 'vehicle' && (upgrade.id === 'truck' && this.sim.vehicles.range === null || this.sim.vehicles.pendingCrews)) return 'Unavailable';
    if (this.quote(upgrade, radius) > this.available) return 'Need credits';
    return '';
  }

  private cooldown(upgrade: AbilityUpgrade) { return this.sim.abilities.readyTime(1, ABILITY[upgrade.ability]) - this.sim.time; }
  quote(upgrade: Upgrade, radius: number) {
    return upgrade.kind === 'ability' ? abilityCost(this.sim.tuning, upgrade.ability, radius) : CAMPAIGN_PRICES[upgrade.id];
  }
  dropSize(radius: number) {
    return Math.min(this.battle.reserve.soldiers.length, reinforcementCount(this.sim.tuning, radius));
  }

  /** Orders `upgrade` at `point`; false when nothing could be ordered there (the caller plays the denied sound). */
  issue(upgrade: Upgrade, point: GroundPoint, aim: number | 'just-tap'): boolean {
    this.settle();
    const { sim } = this;
    const justTap = aim === 'just-tap';
    const radius = justTap ? (upgrade.kind === 'ability' ? justTapAbilityRadius(upgrade.ability, this.justTapAbilities) : 0)
      : upgrade.kind === 'ability' ? castRadius(upgrade.ability, aim) : aim;
    if (sim.result !== 'running' || ((!justTap || upgrade.kind === 'ability') && (!Number.isFinite(radius) || radius <= 0))) return false;
    if (justTap && (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)
      || Math.abs(point.x) > sim.grid.halfWidth || Math.abs(point.z) > sim.grid.halfDepth)) return false;
    if (this.status(upgrade, justTap ? radius : undefined)) return false;
    const price = this.quote(upgrade, radius);
    if (price > this.available) return false;
    if (upgrade.kind === 'weapon' || upgrade.kind === 'gear') {
      const limit = Math.floor(this.available / price);
      const ids = justTap ? nearestEligible(sim, point, Math.min(limit, JUST_TAP.upgradeTargetCount), slot => sim.canUpgrade(slot, upgrade.weapon)) : [];
      if (!justTap) for (let slot = 0; slot < sim.used && ids.length < limit; slot++) {
        if (sim.team[slot] === 0 && sim.canUpgrade(slot, upgrade.weapon)
          && (sim.x[slot] - point.x) ** 2 + (sim.z[slot] - point.z) ** 2 <= radius ** 2) ids.push(sim.id[slot]);
      }
      if (!ids.length) return false;
      sim.queue({ type: 'upgrade', ids, weapon: upgrade.weapon });
      sim.flushCommands();
      return true;
    }
    if (upgrade.kind === 'vehicle' && upgrade.id === 'walker') {
      const ids = justTap ? nearestEligible(sim, point, 2, slot => sim.vehicles.canAssignWalker(slot)) : undefined;
      if (ids && ids.length !== 2) return false;
      this.reservedTrucks = true;
      sim.queue(ids ? { type: 'deployWalkerCrew', ids } : { type: 'deployWalkers', teams: 1, x: point.x, z: point.z, radius, limit: Math.floor(this.balance / price) });
      sim.flushCommands(); this.settle(); return true;
    }
    if (upgrade.kind === 'vehicle') {
      // Trucks and other ground vehicles; a kind other than the truck names its type id on the command.
      const type = vehicleTypeOf(upgrade.id), kind = type === TRUCK_TYPE ? {} : { vehicle: type };
      const ids = justTap ? nearestEligible(sim, point, Math.min(JUST_TAP.upgradeTargetCount, VEHICLE_TYPES[type].seats.length), slot => sim.vehicles.canAssignTruck(slot)) : undefined;
      if (ids && !ids.length) return false;
      this.reservedTrucks = true;
      sim.queue(ids ? { type: 'deployTruckCrew', ids, ...kind }
        : { type: 'deployTrucks', teams: 1, x: point.x, z: point.z, radius, limit: Math.floor(this.available / price), ...kind });
      sim.flushCommands();
      this.settle();
      return true;
    }
    const settings = justTap ? this.justTapAbilities : undefined;
    const drop = upgrade.ability === 'reinforce'
      ? this.battle.reserve.soldiers.slice(0, justTap ? settings?.reinforceCount ?? JUST_TAP.reinforcementCount : this.dropSize(radius))
        .map(soldier => ({ team: 0 as const, inventory: soldier.inventory, rank: soldier.level, specialty: specialtyOf(soldier), tag: soldier.id }))
      : undefined;
    const strength = upgrade.ability === 'plasma' ? settings?.plasmaDamage : upgrade.ability === 'smoke' ? settings?.smokeDuration : undefined;
    sim.queue({ type: 'ability', ability: upgrade.ability, teams: 1, x: point.x, z: point.z, radius, drop, strength });
    sim.flushCommands();
    return true;
  }

  /**
   * Pause planning: queues a command ability at `point` without touching the battle. It is checked as `issue` would check
   * it now (one pending order per ability, cooldown, reserve, credits) and its cost is reserved, so neither equipment
   * bought while paused nor another order can spend it. Nothing is charged or recorded until `commitPlans`.
   */
  plan(upgrade: Upgrade, point: GroundPoint, aim: number | 'just-tap'): PlannedOrder | undefined {
    if (upgrade.kind !== 'ability' || this.completed || this.sim.result !== 'running') return;
    const radius = aim === 'just-tap' ? justTapAbilityRadius(upgrade.ability, this.justTapAbilities) : castRadius(upgrade.ability, aim);
    if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)
      || Math.abs(point.x) > this.sim.grid.halfWidth || Math.abs(point.z) > this.sim.grid.halfDepth || this.status(upgrade, radius)) return;
    const order: PlannedOrder = { upgrade, point: { x: point.x, y: point.y, z: point.z }, aim, radius, cost: this.quote(upgrade, radius) };
    this.planned.push(order);
    return order;
  }
  /** Cancels a queued order, releasing its reservation. False if it was not pending (already cast or cancelled). */
  cancelPlan(order: PlannedOrder) {
    const before = this.planned.length;
    this.planned = this.planned.filter(o => o !== order);
    return this.planned.length < before;
  }
  /**
   * Resume: casts every queued order once, in the order queued, through `issue` (so it is validated, charged and recorded
   * like a tap at this moment, and its delay and cooldown start now). Each reservation is released just before its cast,
   * so a cast the battle refuses costs nothing. Returns the orders that were cast.
   */
  commitPlans() {
    const cast: PlannedOrder[] = [];
    while (this.planned.length) {
      const order = this.planned.shift()!, before = this.receipts.length;
      if (this.completed) continue;
      this.issue(order.upgrade, order.point, order.aim);
      if (this.receipts.length > before) cast.push(order);
    }
    return cast;
  }

  settle(onReinforcementsLanded?: () => void) {
    const { sim, soldiers, reserve } = this.battle;
    while (this.casualtyCursor < sim.casualties.length) if (sim.casualties[this.casualtyCursor++].team === 1) {
      this.defeated++;
      this.balance += ENEMY_REWARD;
    }
    if (!sim.vehicles.pendingCrews) this.reservedTrucks = false;
    for (const [id, { receipt, passengers }] of this.casts) {
      const outcome = sim.abilities.results.get(id);
      if (!outcome) continue;
      this.casts.delete(id);
      receipt.state = outcome.ok ? 'charged' : 'refunded';
      if (!outcome.ok) this.balance += receipt.cost;
      const landed = sim.abilities.landed.get(id);
      for (const soldier of passengers) {
        const arrival = landed?.find(drop => drop.tag === soldier.id)?.id;
        if (arrival) soldiers.set(arrival, soldier);
        else reserve.soldiers.push(soldier);
      }
      if (outcome.ok && landed) onReinforcementsLanded?.();
    }
  }

  finish(): MissionResult { return this.conclude(false); }
  /**
   * Leaving the battle before it is decided: a defeat in which every soldier and vehicle still on the field is lost.
   * Evacuated soldiers, the reserve and vehicles that never deployed come home.
   */
  retreat(): MissionResult { return this.conclude(true); }

  private conclude(retreat: boolean): MissionResult {
    if (this.completed) return this.completed;
    const { sim, soldiers: records, reserve, carried, trucks, truckIds } = this.battle;
    if (!retreat && sim.result === 'running') throw new Error('The battle is still running.');
    // Abilities still queued from a pause were never cast: their reservations lapse, nothing was charged.
    this.planned = [];
    sim.abilities.cancelPending();
    sim.vehicles.place();
    this.settle();
    const outcome = retreat || sim.result === 'running' ? 'sectoids' : sim.result === 'draw' ? this.rules.finale && sim.mutualWipe ? 'plutonians' : 'sectoids' : sim.result;
    const payout = outcome === 'plutonians' ? this.rules.payout : 0;
    const charges = this.receipts.reduce((sum, receipt) => sum + receipt.cost, 0);
    const refunds = this.receipts.reduce((sum, receipt) => sum + (receipt.state === 'refunded' ? receipt.cost : 0), 0);
    const friendlyDead = new Map(sim.casualties.filter(death => death.team === 0).map(death => [death.id, death.inventory]));
    const evacuees = new Map(sim.abilities.evacuated.map(soldier => [soldier.id, soldier.inventory]));
    const kills = new Map<number, number>(), weaponKills = new Map<number, number>();
    let abilityKills = 0, wreckKills = 0, selfInflicted = 0, unattributed = 0;
    const vehicleKills = new Map<string, number>();
    for (const death of sim.casualties) {
      if (death.team !== 1) continue;
      if (records.has(death.source)) {
        kills.set(death.source, (kills.get(death.source) ?? 0) + 1);
        // The weapon recorded with the killing damage, never the killer's current loadout.
        const category = killCategory(death.weapon);
        if (category === 'weapon') weaponKills.set(death.weapon, (weaponKills.get(death.weapon) ?? 0) + 1);
        else if (category === 'truck' || category === 'walker' || category === 'dozer') vehicleKills.set(category, (vehicleKills.get(category) ?? 0) + 1);
        else if (category === 'wreck') wreckKills++;
        else if (category === 'ability') abilityKills++;
        else unattributed++;
      } else if (death.source === -1) abilityKills++;
      else if (death.source > 0) selfInflicted++;
      else unattributed++;
    }
    const soldiers: MissionSoldier[] = [], soldierReport: SoldierReport[] = [];
    let leftBehind = 0;
    const gear = ARMY_ITEMS.map(({ id, name, slot }): Gear & { bit: number } => ({ item: name,
      bought: this.receipts.filter(r => r.item === id).length, retained: 0, consumed: id === 'rocket' ? this.consumedRockets : 0, lost: 0, bit: 1 << slot,
      kills: id === 'jumpjets' ? null : weaponKills.get(slot) ?? 0 }));
    // Guns with kills but no Armory item (the developer heavy laser) still get a row, so the kills reconcile.
    for (const [weapon, count] of weaponKills) if (!ARMY_ITEMS.some(item => item.slot === weapon))
      gear.push({ item: WEAPONS[weapon]?.name ?? 'Other weapon', bought: 0, retained: 0, consumed: 0, lost: 0, bit: 0, kills: count });
    for (const [id, record] of records) {
      const evacuated = evacuees.has(id), slot = sim.byId.get(id);
      const standing = !evacuated && slot !== undefined && sim.hp[slot] > 0, field = standing && !retreat, alive = field || evacuated;
      if (standing && retreat) leftBehind++;
      const inventory = standing ? sim.inventory[slot!] : evacuees.get(id) ?? friendlyDead.get(id) ?? record.inventory;
      if (alive) soldiers.push({ ...record, inventory });
      for (const item of gear) if (inventory & item.bit) item[alive ? 'retained' : 'lost']++;
      soldierReport.push({ id: record.id, name: record.name, status: field ? 'Survived' : evacuated ? 'Evacuated' : standing ? 'Left behind' : 'Fallen', kills: kills.get(id) ?? 0 });
    }
    for (const soldier of reserve.soldiers) {
      soldiers.push({ ...soldier });
      for (const item of gear) if (soldier.inventory & item.bit) item.retained++;
      soldierReport.push({ id: soldier.id, name: soldier.name, status: 'In reserve', kills: 0 });
    }
    const deployed = new Set(trucks.values()), surviving = new Set(soldiers.map(soldier => soldier.id));
    const inventory: OwnedVehicle[] = [];
    const riding = new Set<number>();
    for (const [battleId, id] of trucks) {
      const slot = sim.vehicles.byId.get(battleId);
      if (slot === undefined || retreat) continue;
      const crew: number[] = [];
      for (let seat = 0; seat < sim.vehicles.seatCount(slot); seat++) {
        const rider = sim.vehicles.seat(slot, seat), record = records.get(sim.id[rider]);
        if (record) { crew.push(record.id); riding.add(record.id); }
      }
      const squadId = carried.find(v => v.id === id)?.squadId;
      inventory.push({ id, crew, type: vehicleKeyOf(sim.vehicles.type[slot]), team: 0, ...(squadId === undefined ? {} : { squadId }) });
    }
    for (const truck of carried) if (!deployed.has(truck.id)) {
      const crew = truck.crew.filter(id => surviving.has(id) && !riding.has(id));
      inventory.push({ ...truck, crew: truck.type === 'walker' && crew.length !== 2 ? [] : crew });
    }
    // One report row per vehicle kind; a kind only appears once it has been carried, bought or retained.
    const vehicleRows = VEHICLE_KEYS.map(key => {
      const bought = this.receipts.filter(r => r.item === key).length, retained = inventory.filter(v => v.type === key).length;
      const name = UPGRADES.find(u => u.id === key)?.name ?? key;
      return { item: name, bought, retained, consumed: 0, lost: carried.filter(v => v.type === key).length + bought - retained, kills: vehicleKills.get(key) ?? 0 };
    }).filter((row, n) => n < 2 || row.bought || row.retained || row.lost || row.kills);
    const army = withVehicles({ soldiers: soldiers.sort((a, b) => a.id - b.id), crews: [], credits: this.balance + payout }, inventory.sort((a, b) => a.id - b.id));
    const report: AttemptReport = { opening: this.opening.credits, enemyCredits: this.defeated * ENEMY_REWARD, payout,
      charges, refunds, closing: army.credits, field: retreat ? 0 : sim.alive[0], living: soldiers.length, evacuated: evacuees.size,
      reserve: reserve.soldiers.length, casualties: friendlyDead.size + leftBehind, deaths: friendlyDead.size, leftBehind, abilityKills, wreckKills, selfInflicted, unattributed,
      soldiers: soldierReport.sort((a, b) => a.id - b.id), gear: [...gear.map(({ bit, ...row }) => row), ...vehicleRows] };
    return this.completed = { outcome, army, defeated: this.defeated, spent: charges - refunds, nextTruck: truckIds.next, report };
  }
}
