import { crewSizeOk } from './vehicle-crew.ts';
import { ABILITY, abilityCost, castRadius, reinforcementCount } from './abilities.ts';
import type { GroundPoint } from './battle-input.ts';
import { CAMPAIGN_PRICES, ENEMY_REWARD } from './content.ts';
import { withVehicles, type OwnedVehicle } from './owned-vehicles.ts';
import { ARMY_ITEMS } from './equipment.ts';
import { WEAPON_ID, WEAPONS } from './config.ts';
import { killCategory } from './kill-cause.ts';
import { JUST_TAP, justTapAbilityRadius, type JustTapAbilitySettings } from './just-tap.ts';
import type { deployArmy, MissionArmy, MissionResult, MissionSoldier } from './mission.ts';
import { specialtyOf } from './progression.ts';
import type { BattleSimulation } from './simulation.ts';
import { UPGRADES, type AbilityUpgrade, type Upgrade, type UpgradeId } from './upgrades.ts';
import { DEPLOY_CATEGORIES, deployCategoryOf } from './deploy-categories.ts';
import { purchasableVehicle, TRUCK_TYPE, VEHICLE_KEYS, VEHICLE_TYPES, vehicleKeyOf, vehicleTypeOf } from './vehicle-types.ts';
import { chassisPrice } from './squad-vehicles.ts';
import { isCapture, TRANSFERABLE_WEAPONS, type TransferableWeapon } from './battle-assets.ts';
import type { VehicleKey } from './vehicle-types.ts';

export interface AttemptRules { finale: boolean; payout: number; nextTruck: number; unlocks: UpgradeId[] }
export type AcquiredAssets = Partial<Record<TransferableWeapon | VehicleKey, number>>;
type StockRecovery = Partial<Record<TransferableWeapon, number>>;
type Returnee = { battleId: number; soldier: MissionSoldier };

/** Settlement only reads battle state. The accepted result can be retried as a single immutable transaction. */
export function settleBattleAssets(sim: BattleSimulation, returnees: readonly Returnee[], reserves: readonly MissionSoldier[],
  carried: readonly OwnedVehicle[], deployed: ReadonlyMap<number, number>, nextId: number, won: boolean, retreat: boolean) {
  const stock: StockRecovery = {}, acquired: AcquiredAssets = {}, assets = sim.battleAssets;
  const addAcquisition = (kind: keyof AcquiredAssets, count: number) => { acquired[kind] = (acquired[kind] ?? 0) + count; };
  const soldiers = returnees.map(({ battleId, soldier }) => {
    let inventory = soldier.inventory;
    for (const kind of TRANSFERABLE_WEAPONS) {
      const bit = 1 << WEAPON_ID[kind], token = assets?.carried(battleId, kind);
      if (!(inventory & bit) || !token || !isCapture(token)) continue;
      if (won) addAcquisition(kind, 1);
      else inventory &= ~bit;
    }
    return { ...soldier, inventory };
  }).concat(reserves.map(soldier => ({ ...soldier })));
  if (won && assets) for (const item of assets.groundStock()) {
    stock[item.kind] = (stock[item.kind] ?? 0) + item.count;
    if (item.captured) addAcquisition(item.kind, item.count);
  }

  const fleet = sim.vehicles, originals = new Map(carried.map(vehicle => [vehicle.id, vehicle]));
  const placed = new Set(deployed.values()), living = new Set(soldiers.map(soldier => soldier.id));
  const vehicles: OwnedVehicle[] = [];
  for (const vehicle of carried) if (!placed.has(vehicle.id)) vehicles.push(vehicle);
  if (!retreat) for (const [battleId, id] of deployed) {
    const slot = fleet.byId.get(battleId);
    if (slot === undefined || fleet.team[slot] === 1) continue;
    const original = originals.get(id);
    vehicles.push(original ?? { id, type: vehicleKeyOf(fleet.type[slot]), team: 0, crew: [] });
  }
  let next = carried.reduce((next, vehicle) => Math.max(next, vehicle.id + 1), nextId);
  for (const id of deployed.values()) next = Math.max(next, id + 1);
  if (won) {
    const available = [...fleet.byId.entries()].filter(([id, slot]) =>
      !deployed.has(id) && fleet.team[slot] !== 1 && fleet.origin[slot] !== 'owned' && fleet.origin[slot] !== 'bought');
    available.sort(([a], [b]) => a - b);
    for (const [, slot] of available) {
      const type = vehicleKeyOf(fleet.type[slot]);
      vehicles.push({ id: next++, type, team: 0, crew: [] });
      addAcquisition(type, 1);
    }
  }
  return {
    soldiers, stock, acquired, nextId: next,
    vehicles: vehicles.sort((a, b) => a.id - b.id).map(vehicle => {
      const crew = vehicle.crew.filter(id => living.has(id));
      return { ...vehicle, crew: crewSizeOk(vehicleTypeOf(vehicle.type), crew.length) ? crew : [] };
    }),
  };
}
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
/** The weapons a hatch jump can be made with (the deploy screen's soldier types), by inventory slot. */
export const HATCH_WEAPONS: readonly number[] = DEPLOY_CATEGORIES.map(category => category.weapon);
/** Who the next hatch jump with a weapon would send, and what it costs; or why nobody can go. */
export type HatchCandidate = { soldier: MissionSoldier; price: number; bought?: number } | { reason: string };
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

/** The weapon upgrade that adds inventory slot `weapon`, if any. */
const weaponUpgrade = (weapon: number) => UPGRADES.find((item): item is Extract<Upgrade, { kind: 'weapon' }> => item.kind === 'weapon' && item.weapon === weapon);

export class MissionAttempt {
  private receipts: Receipt[] = [];
  private casts = new Map<number, { receipt: Receipt; passengers: MissionSoldier[] }>();
  private consumedRockets = 0;
  private defeated = 0;
  private casualtyCursor = 0;
  private balance: number;
  private completed?: MissionResult;
  private planned: PlannedOrder[] = [];
  /** Hatch jumps in the air: jump id → the soldier (with what they jumped with). They left the reserve on jumping. */
  private readonly jumping = new Map<number, MissionSoldier>();
  private readonly battle: ReturnType<typeof deployArmy>;
  private readonly opening: MissionArmy;
  private readonly rules: AttemptRules;
  private readonly justTapAbilities?: JustTapAbilitySettings;
  readonly allowed: ReadonlySet<UpgradeId>;
  get sim() { return this.battle.sim; }
  get available() { return this.balance - this.sim.vehicles.pendingPurchases.reduce((sum, type) => sum + (chassisPrice(vehicleKeyOf(type)) ?? 0), 0) - this.reserved; }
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
      const key = vehicleKeyOf(type ?? TRUCK_TYPE);
      if (team === 0 && carriedId === undefined && purchasableVehicle(key)) this.charge(key, CAMPAIGN_PRICES[key]);
    };
    // A hatch jump commits its soldier and any weapon bought for it together, the moment the battle accepts it.
    sim.jumpAccepted = jump => {
      if (jump.drop.team !== 0) return;
      const { reserve } = this.battle, index = reserve.soldiers.findIndex(soldier => soldier.id === jump.drop.tag);
      if (index < 0) return;
      const [soldier] = reserve.soldiers.splice(index, 1);
      this.jumping.set(jump.id, { ...soldier, inventory: jump.drop.inventory ?? soldier.inventory });
      const item = jump.bought === undefined ? undefined : weaponUpgrade(jump.bought);
      if (item) this.charge(item.id, CAMPAIGN_PRICES[item.id]);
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
    if (upgrade.kind === 'vehicle') {
      if (this.sim.vehicles.pendingCrews) return 'Deploying';
    }
    if (this.quote(upgrade, radius) > this.available) return 'Need credits';
    return '';
  }

  /** The zone radius a quick tap casts `upgrade` with (the player's just-tap ability settings). */
  tapRadius(upgrade: AbilityUpgrade) { return justTapAbilityRadius(upgrade.ability, this.justTapAbilities); }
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
    if (upgrade.kind === 'vehicle') {
      const vehicle = vehicleTypeOf(upgrade.id), kind = VEHICLE_TYPES[vehicle], full = kind.crew.full;
      const ids = justTap ? nearestEligible(sim, point, full ? kind.seats.length : Math.min(JUST_TAP.upgradeTargetCount, kind.seats.length),
        slot => sim.vehicles.canAssignVehicle(slot, vehicle)) : undefined;
      if (ids && (!ids.length || full && ids.length !== kind.seats.length)) return false;
      sim.queue(ids ? { type: 'deployVehicleCrew', vehicle, ids }
        : { type: 'deployVehicles', vehicle, teams: 1, x: point.x, z: point.z, radius, limit: Math.floor(this.available / price) });
      sim.flushCommands(); this.settle(); return true;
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

  /** The weapons of the arms the cockpit shows (hatchCategories); canJump and the battle's `hatch` flag use them. */
  hatchWeapons: readonly number[] = HATCH_WEAPONS;
  /** Soldiers in the air from the hatch, in jump order. */
  get airborne(): readonly MissionSoldier[] { return [...this.jumping.values()]; }
  /** The reserve: soldiers who have not left the ship (shared by hatch jumps and the drop pod ability). */
  get reserve(): readonly MissionSoldier[] { return this.battle.reserve.soldiers; }

  /**
   * Who the next hatch jump with `weapon` (inventory slot) sends: first a reserve soldier who already carries it (one whose
   * type it is, then anyone with it), then one who can be given it now at its campaign price, plain riflemen first. The
   * selected weapon's own headcount never caps this: with credits and an eligible soldier, anyone can be equipped.
   */
  hatchCandidate(weapon: number): HatchCandidate {
    if (this.completed || this.sim.result !== 'running') return { reason: 'The battle is over.' };
    const reserve = this.battle.reserve.soldiers;
    if (!reserve.length) return { reason: 'No soldiers left aboard.' };
    const carries = (soldier: MissionSoldier) => !!(soldier.inventory & (1 << weapon));
    const own = reserve.find(soldier => deployCategoryOf(soldier.inventory).weapon === weapon && carries(soldier)) ?? reserve.find(carries);
    if (own) return { soldier: own, price: 0 };
    const item = weaponUpgrade(weapon);
    if (!item) return { reason: 'Nobody aboard carries that weapon.' };
    if (!this.allowed.has(item.id)) return { reason: `${item.name} is locked.` };
    const price = CAMPAIGN_PRICES[item.id];
    if (price > this.available) return { reason: `Need ${price} cr to buy a ${item.name.toLowerCase()}.` };
    const plain = reserve.find(soldier => deployCategoryOf(soldier.inventory).weapon === WEAPON_ID.rifle) ?? reserve[0];
    return { soldier: plain, price, bought: weapon };
  }
  /**
   * Whether any hatch jump is possible now with some weapon (landing ground aside). Pass the weapons of the arms the
   * cockpit shows (hatchCategories) so this agrees with what the player can choose.
   */
  canJump(weapons: readonly number[] = this.hatchWeapons) { return weapons.some(weapon => 'soldier' in this.hatchCandidate(weapon)); }

  /**
   * Sends one soldier out of the hatch with `weapon`, landing at x/z after `flight` seconds. The soldier, any weapon bought
   * for the jump and its price are committed together when the battle accepts the jump (jumpAccepted). Returns the jump id,
   * soldier and price, or undefined if nothing happened (nothing is spent, and the soldier stays aboard).
   */
  jump(weapon: number, x: number, z: number, flight: number) {
    this.settle();
    const candidate = this.hatchCandidate(weapon);
    if (!('soldier' in candidate)) return;
    const { soldier, price, bought } = candidate, { sim } = this, before = sim.jumps.nextId;
    sim.queue({ type: 'jump', x, z, flight, ...(bought === undefined ? {} : { bought }),
      drop: { team: 0, inventory: soldier.inventory | (1 << weapon), rank: soldier.level, specialty: specialtyOf(soldier), tag: soldier.id } });
    sim.flushCommands();
    const id = before < sim.jumps.nextId ? sim.jumps.nextId - 1 : 0;
    const jumped = this.jumping.get(id);
    if (!jumped) return;
    this.syncHatch();
    return { id, soldier: jumped, price };
  }
  /** Tells the battle whether the player can still send someone, so an empty field is or is not yet a defeat. */
  syncHatch() {
    const { sim } = this, open = this.canJump();
    if (sim.result !== 'running' || this.completed || sim.jumps.open === open) return;
    sim.queue({ type: 'hatch', open });
    sim.flushCommands();
  }

  settle(onReinforcementsLanded?: () => void) {
    const { sim, soldiers, reserve } = this.battle;
    let arrived = false;
    for (const [jumpId, soldier] of this.jumping) {
      const id = sim.jumps.landed.get(jumpId);
      if (id === undefined) continue;
      this.jumping.delete(jumpId);
      // No room anywhere near: they stay aboard, keeping what they bought.
      if (id) { soldiers.set(id, soldier); arrived = true; } else reserve.soldiers.push(soldier);
    }
    if (arrived) onReinforcementsLanded?.();
    while (this.casualtyCursor < sim.casualties.length) if (sim.casualties[this.casualtyCursor++].team === 1) {
      this.defeated++;
      this.balance += ENEMY_REWARD;
    }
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
        else if (VEHICLE_KEYS.includes(category as typeof VEHICLE_KEYS[number])) vehicleKills.set(category, (vehicleKills.get(category) ?? 0) + 1);
        else if (category === 'wreck') wreckKills++;
        else if (category === 'ability') abilityKills++;
        else unattributed++;
      } else if (death.source === -1) abilityKills++;
      else if (death.source > 0) selfInflicted++;
      else unattributed++;
    }
    const returnees: Returnee[] = [], soldierReport: SoldierReport[] = [];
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
      if (alive) returnees.push({ battleId: id, soldier: { ...record, inventory, lifetimeKills: (record.lifetimeKills ?? 0) + (kills.get(id) ?? 0) } });
      for (const item of gear) if (inventory & item.bit) item[alive ? 'retained' : 'lost']++;
      soldierReport.push({ id: record.id, name: record.name, status: field ? 'Survived' : evacuated ? 'Evacuated' : standing ? 'Left behind' : 'Fallen', kills: kills.get(id) ?? 0 });
    }
    for (const soldier of reserve.soldiers) {
      for (const item of gear) if (soldier.inventory & item.bit) item.retained++;
      soldierReport.push({ id: soldier.id, name: soldier.name, status: 'In reserve', kills: 0 });
    }
    // Still in the air when the army left: they jumped, so they are lost with the field.
    for (const soldier of this.jumping.values()) {
      leftBehind++;
      for (const item of gear) if (soldier.inventory & item.bit) item.lost++;
      soldierReport.push({ id: soldier.id, name: soldier.name, status: 'Left behind', kills: 0 });
    }
    const recovered = settleBattleAssets(sim, returnees, reserve.soldiers, carried, trucks, truckIds.next, outcome === 'plutonians', retreat);
    const { soldiers, vehicles: inventory } = recovered;
    for (const kind of TRANSFERABLE_WEAPONS) {
      const bit = 1 << WEAPON_ID[kind], item = gear.find(row => row.bit === bit)!;
      item.retained = soldiers.filter(soldier => soldier.inventory & bit).length + (recovered.stock[kind] ?? 0);
      const consumedOwned = kind === 'rocket' ? sim.battleAssets?.spent.filter(token => !isCapture(token)).length ?? item.consumed : 0;
      if (kind === 'rocket') item.consumed = consumedOwned + (sim.battleAssets?.spentByPlayer.filter(isCapture).length ?? 0);
      const starting = this.opening.soldiers.filter(soldier => soldier.inventory & bit).length;
      item.lost = Math.max(0, starting + item.bought + (recovered.acquired[kind] ?? 0) - item.retained - consumedOwned);
    }
    // One report row per vehicle kind; a kind only appears once it has been carried, bought or retained.
    const vehicleRows = VEHICLE_KEYS.map(key => {
      const bought = this.receipts.filter(r => r.item === key).length, retained = inventory.filter(v => v.type === key).length;
      const name = UPGRADES.find(u => u.id === key)?.name ?? VEHICLE_TYPES[vehicleTypeOf(key)].name;
      return { item: name, bought, retained, consumed: 0, lost: Math.max(0, carried.filter(v => v.type === key).length + bought + (recovered.acquired[key] ?? 0) - retained), kills: vehicleKills.get(key) ?? 0 };
    }).filter((row, n) => n < 2 || row.bought || row.retained || row.lost || row.kills);
    const army = withVehicles({ soldiers: soldiers.sort((a, b) => a.id - b.id), crews: [], credits: this.balance + payout }, inventory.sort((a, b) => a.id - b.id));
    const report: AttemptReport = { opening: this.opening.credits, enemyCredits: this.defeated * ENEMY_REWARD, payout,
      charges, refunds, closing: army.credits, field: retreat ? 0 : sim.alive[0], living: soldiers.length, evacuated: evacuees.size,
      reserve: reserve.soldiers.length, casualties: friendlyDead.size + leftBehind, deaths: friendlyDead.size, leftBehind, abilityKills, wreckKills, selfInflicted, unattributed,
      soldiers: soldierReport.sort((a, b) => a.id - b.id), gear: [...gear.map(({ bit, ...row }) => row), ...vehicleRows] };
    return this.completed = { outcome, army, defeated: this.defeated, spent: charges - refunds, nextTruck: recovered.nextId, report,
      stockRecovery: recovered.stock, acquired: recovered.acquired };
  }
}
