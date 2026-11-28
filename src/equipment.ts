import { WEAPON_ID } from './config.ts';
import { readSetting, writeSetting } from './settings-store.ts';

export const JUMPJET_SLOT = 6;
/** Inventory/training slots include gear without adding fake guns to WEAPONS. */
export const INFANTRY_ITEM_ID = { ...WEAPON_ID, jumpjets: JUMPJET_SLOT } as const;
export const JUMPJET_BIT = 1 << JUMPJET_SLOT;
export const JUMPJET_RANGE = 10;
export const JUMPJET_COOLDOWN = 30;

// Slots index the infantry inventory bitmask. Weapon slots match WEAPON_ID.
export const ARMY_ITEMS = [
  { id: 'rifle', name: 'Laser rifle', slot: WEAPON_ID.rifle, defaultPercent: 100 },
  { id: 'sniper', name: 'Sniper rifle', slot: WEAPON_ID.sniper, defaultPercent: 0 },
  { id: 'shotgun', name: 'Shotgun', slot: WEAPON_ID.shotgun, defaultPercent: 0 },
  { id: 'rocket', name: 'Rocket launcher', slot: WEAPON_ID.rocket, defaultPercent: 0 },
  { id: 'jumpjets', name: 'Jumpjets', slot: JUMPJET_SLOT, defaultPercent: 0 },
] as const;
export type ItemId = typeof ARMY_ITEMS[number]['id'];
export type ArmyEquipment = Record<Exclude<ItemId, 'jumpjets'>, number> & { jumpjets?: number };
export type EquipmentSettings = [ArmyEquipment, ArmyEquipment];

export function defaultEquipment(): EquipmentSettings {
  const army = () => Object.fromEntries(ARMY_ITEMS.filter(item => item.id !== 'jumpjets').map(item => [item.id, item.defaultPercent])) as ArmyEquipment;
  return [army(), army()];
}
export function copyEquipment(values: EquipmentSettings): EquipmentSettings { return [{ ...values[0] }, { ...values[1] }]; }
export function validPercentage(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
}
export function validateEquipment(values: unknown): values is EquipmentSettings {
  return Array.isArray(values) && values.length === 2 && values.every(validArmyEquipment);
}
export function validArmyEquipment(value: unknown): value is ArmyEquipment {
  if (!value || typeof value !== 'object') return false;
  const army = value as Partial<ArmyEquipment>;
  return ARMY_ITEMS.every(item => validPercentage(army[item.id]) || (item.id === 'jumpjets' && army.jumpjets === undefined));
}
export function equipmentPercent(army: ArmyEquipment, id: ItemId) { return army[id] ?? 0; }
export function sameEquipment(a: EquipmentSettings, b: EquipmentSettings) {
  return ARMY_ITEMS.every(({ id }) => equipmentPercent(a[0], id) === equipmentPercent(b[0], id)
    && equipmentPercent(a[1], id) === equipmentPercent(b[1], id));
}
export function recipientCount(count: number, percent: number) { return Math.round(count * percent / 100); }

const storageKey = 'pluto-battle-equipment-v1';
export function loadEquipment(): EquipmentSettings {
  const values = defaultEquipment();
  try {
    const saved = JSON.parse(readSetting(storageKey) ?? 'null');
    for (const team of [0, 1] as const) for (const item of ARMY_ITEMS) {
      if (validPercentage(saved?.[team]?.[item.id])) values[team][item.id] = saved[team][item.id];
    }
  } catch { /* Defaults also work when browser storage is unavailable. */ }
  return values;
}
export function saveEquipment(values: EquipmentSettings) {
  if (!validateEquipment(values)) return;
  try { writeSetting(storageKey, JSON.stringify(values)); } catch { /* Session-only settings. */ }
}
