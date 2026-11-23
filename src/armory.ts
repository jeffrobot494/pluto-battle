import type { AbilityId } from './abilities.ts';

/** One-time ability unlock prices; battlefield casting costs are tuned separately. */
export const ARMORY = [
  { id: 'plasma', price: 160, description: 'Damage enemies in the target area.' },
  { id: 'smoke', price: 100, description: 'Block shots into, out of, and through the area.' },
  { id: 'teleport', price: 140, description: 'Evacuate friendly soldiers.' },
  { id: 'reinforce', price: 120, description: 'Bring reserves onto the field.' },
] as const;

export type ArmoryPrices = Partial<Record<AbilityId, number>>;
export const MAX_ARMORY_PRICE = 99999;
export const validArmoryPrice = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_ARMORY_PRICE;
export const armoryCost = (prices: ArmoryPrices | undefined, id: AbilityId) =>
  prices?.[id] ?? ARMORY.find(offer => offer.id === id)!.price;

/** Credits per soldier recruited in the Armory; GameSettings.recruitPrice overrides it. */
export const RECRUIT_PRICE = 10;
/** How many soldiers each Armory recruitment button buys. */
export const RECRUIT_BATCHES = [1, 10] as const;
export const recruitCost = (settings: { recruitPrice?: number } | undefined) => settings?.recruitPrice ?? RECRUIT_PRICE;
