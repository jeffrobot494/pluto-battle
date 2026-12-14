import { CAMPAIGN_PRICES } from './content.ts';
import { ARMY_ITEMS, type ItemId } from './equipment.ts';
import { WEAPON_ID } from './config.ts';
import { changeSquadRoster, type SquadChange } from './squads.ts';
import type { CampaignSave } from './campaign.ts';
import type { HangarArmy } from './squad-hangar-layout.ts';
import { ownedVehicles, withVehicles, type OwnedVehicle } from './owned-vehicles.ts';
import { VEHICLE_KINDS, unlockedChassisPrice, idleVehicles, type VehicleCommand, type VehicleKind, type VehiclePreview } from './squad-vehicles.ts';

const items = ARMY_ITEMS.filter(item => item.id !== 'rifle');
export const SQUAD_ITEMS = items.map(item => ({ ...item, price: CAMPAIGN_PRICES[item.id as keyof typeof CAMPAIGN_PRICES] }));
export type EquipmentStock = Partial<Record<ItemId, number>>;
export type EquipmentCommand = { type: 'give-equipment' | 'remove-equipment'; id: string; item: ItemId; soldiers: number[] };
export type SquadCommand = SquadChange | { type: 'duplicate'; id: string; newId: string } | EquipmentCommand | VehicleCommand;
export interface EquipmentPreview {
  item: typeof SQUAD_ITEMS[number]; selected: number; owned: number; owners: number[];
  offered: number[]; unfunded: number[]; fromStock: number; bought: number; cost: number; stock: number;
}
/** `unlocked`: the squad equipment the campaign has unlocked, and `vehicles` the vehicle kinds; the Equip bar offers both. */
export interface SquadSnapshot { readonly army: HangarArmy; readonly credits: number; readonly unlocked: readonly ItemId[]; readonly vehicles: readonly VehicleKind[] }
export interface DuplicatePreview { members: number[]; missing: number; equipmentCost: number; affordable: boolean; cost: number }
export interface SquadManagement {
  read(): SquadSnapshot;
  duplicatePreview(id: string): DuplicatePreview;
  equipmentPreview(id: string, selected: number[], item: ItemId): EquipmentPreview;
  vehiclePreview(id: string, kind: VehicleKind): VehiclePreview;
  change(command: SquadCommand): Promise<SquadSnapshot>;
}

export function squadEquipmentPreview(save: CampaignSave, id: string, selected: number[], itemId: ItemId): EquipmentPreview {
  const squad = save.squads.find(q => q.id === id), item = SQUAD_ITEMS.find(item => item.id === itemId);
  if (!squad) throw new Error('This squad no longer exists.');
  if (!item) throw new Error('This equipment is unavailable.');
  const members = new Set(squad.members), selection = new Set(selected), byId = new Map(save.army.soldiers.map(s => [s.id, s]));
  if (selection.size !== selected.length || selected.some(id => !members.has(id))) throw new Error('Select soldiers from this squad only.');
  const bit = 1 << item.slot;
  const owners = squad.members.filter(id => !!(byId.get(id)!.inventory & bit));
  const missing = squad.members.filter(id => selection.has(id) && !(byId.get(id)!.inventory & bit));
  const stock = save.equipmentStock?.[item.id] ?? 0, fromStock = Math.min(stock, missing.length);
  const bought = Math.min(missing.length - fromStock, Math.floor(save.army.credits / item.price));
  return { item, selected: selected.length, owned: selected.length - missing.length, owners, stock, fromStock, bought,
    offered: missing.slice(0, fromStock + bought), unfunded: missing.slice(fromStock + bought), cost: bought * item.price };
}
export function assignSquadEquipment(save: CampaignSave, command: EquipmentCommand): CampaignSave {
  const preview = squadEquipmentPreview(save, command.id, command.soldiers, command.item);
  if (!command.soldiers.length) throw new Error('Select soldiers first.');
  const giving = command.type === 'give-equipment', bit = 1 << preview.item.slot;
  const recipients = new Set(giving ? preview.offered : command.soldiers.filter(id => preview.owners.includes(id)));
  const cost = giving ? preview.cost : 0;
  return { ...save, equipmentStock: { ...save.equipmentStock,
    [command.item]: preview.stock + (giving ? -preview.fromStock : recipients.size) },
    army: { ...save.army, credits: save.army.credits - cost, soldiers: save.army.soldiers.map(s =>
      recipients.has(s.id) ? { ...s, inventory: giving ? s.inventory | bit : s.inventory & ~bit } : s) } };
}

export function validEquipmentStock(stock: unknown): stock is EquipmentStock {
  return !!stock && typeof stock === 'object' && !Array.isArray(stock) && Object.entries(stock).every(([id, count]) =>
    items.some(item => item.id === id) && Number.isSafeInteger(count) && (count as number) >= 0);
}
export function duplicateSquadPreview(save: CampaignSave, id: string): DuplicatePreview {
  const source = save.squads.find(q => q.id === id);
  if (!source) throw new Error('This squad no longer exists.');
  const assigned = new Set(save.squads.flatMap(q => q.members)), byId = new Map(save.army.soldiers.map(s => [s.id, s]));
  const members = save.army.soldiers.filter(s => !assigned.has(s.id)).sort((a, b) => b.level - a.level || a.id - b.id).slice(0, source.members.length).map(s => s.id);
  let equipmentCost = 0;
  for (const item of items) {
    const bit = 1 << item.slot;
    // Return unneeded gear to shared stock before counting missing equipment.
    const returned = members.filter((target, i) => (byId.get(target)!.inventory & bit) && !(byId.get(source.members[i])!.inventory & bit)).length;
    const needed = members.filter((target, i) => !(byId.get(target)!.inventory & bit) && (byId.get(source.members[i])!.inventory & bit)).length;
    equipmentCost += Math.max(0, needed - returned - (save.equipmentStock?.[item.id] ?? 0)) * CAMPAIGN_PRICES[item.id as keyof typeof CAMPAIGN_PRICES];
  }
  // The copy gets the same vehicles, on idle chassis first.
  const vehicles = ownedVehicles(save.army), copied = vehicles.filter(v => v.squadId === id && v.crew.length);
  let stockAvailable = true;
  for (const kind of VEHICLE_KINDS) {
    const missing = Math.max(0, copied.filter(v => v.type === kind).length - idleVehicles(vehicles, kind).length);
    if (!missing) continue;
    const price = unlockedChassisPrice(save, kind);
    if (price === undefined) stockAvailable = false;
    else equipmentCost += missing * price;
  }
  const affordable = stockAvailable && equipmentCost <= save.army.credits;
  return { members, missing: source.members.length - members.length, equipmentCost, affordable, cost: affordable ? equipmentCost : 0 };
}
export function duplicateSquad(save: CampaignSave, id: string, newId: string): CampaignSave {
  const source = save.squads.find(q => q.id === id), preview = duplicateSquadPreview(save, id);
  if (!source || preview.missing) throw new Error('Not enough unassigned soldiers to duplicate this squad.');
  const base = source.name.replace(/ copy \d+$/, '').slice(0, 29);
  let suffix = 1;
  while (save.squads.some(q => q.name === `${base} copy ${suffix}`)) suffix++;
  const leader = preview.members[source.members.indexOf(source.leader)];
  let squads = changeSquadRoster({ ...save.army, squads: save.squads }, { type: 'create', id: newId, name: `${base} copy ${suffix}`, leader });
  squads = changeSquadRoster({ ...save.army, squads }, { type: 'add', id: newId, soldiers: preview.members.filter(s => s !== leader) });
  // Restore source ordering so overlapping equipment remains on the same recipients.
  squads.find(q => q.id === newId)!.members = [...preview.members];
  const byId = new Map(save.army.soldiers.map(s => [s.id, s])), targetIndex = new Map(preview.members.map((target, i) => [target, i]));
  const stock = { ...save.equipmentStock };
  for (const item of items) {
    const bit = 1 << item.slot;
    let returned = 0, needed = 0;
    for (const [target, i] of targetIndex) {
      const has = !!(byId.get(target)!.inventory & bit), want = preview.affordable && !!(byId.get(source.members[i])!.inventory & bit);
      if (has && !want) returned++;
      if (!has && want) needed++;
    }
    stock[item.id] = Math.max(0, (stock[item.id] ?? 0) + returned - needed);
  }
  const extraMask = items.reduce((mask, item) => mask | (1 << item.slot), 0);
  const soldiers = save.army.soldiers.map(s => {
    const i = targetIndex.get(s.id);
    if (i === undefined) return s;
    const equipment = preview.affordable ? byId.get(source.members[i])!.inventory & extraMask : 0;
    return { ...s, inventory: (s.inventory & ~extraMask) | equipment | (1 << WEAPON_ID.rifle) };
  });
  let army = { ...save.army, soldiers, credits: save.army.credits - preview.cost }, nextTruck = save.nextTruck;
  if (preview.affordable) {
    // Each copied vehicle seats the copies of its crew, in the same seats.
    const vehicles = ownedVehicles(save.army), crewFor = (id: number) => preview.members[source.members.indexOf(id)];
    nextTruck = Math.max(nextTruck, ...vehicles.map(v => v.id + 1));
    const copies: OwnedVehicle[] = vehicles.filter(v => v.squadId === id && v.crew.length).map(v => ({ ...v, crew: v.crew.map(crewFor), squadId: newId }));
    for (const copy of copies) {
      const chassis = idleVehicles(vehicles, copy.type)[0];
      if (chassis) Object.assign(chassis, { crew: copy.crew, squadId: newId });
      else if (unlockedChassisPrice(save, copy.type) !== undefined) vehicles.push({ ...copy, id: nextTruck++, active: undefined });
    }
    army = { ...withVehicles(army, vehicles), soldiers, credits: army.credits };
  }
  return { ...save, nextTruck, squads, equipmentStock: stock, army };
}
