import { WEAPON_ID } from './config.ts';
import { RIFLEMAN_ICON, ROCKETEER_ICON, SNIPER_SCOUT_ICON } from './ui-icons.ts';
import type { UpgradeId } from './upgrades.ts';

/**
 * Deploy-screen soldier types: the army split by the weapon each soldier carries, so the player can choose who a tap
 * deploys. A filter over the existing army, never an inventory of its own: a soldier's type is worked out from their
 * inventory bitmask every time.
 *
 * To add a type, add an entry: `weapon` is the inventory slot that makes a soldier this type, `priority` decides between
 * types when a soldier carries several weapons (highest wins), `unlock` is the equipment reward that shows the button
 * (none: always shown). The list's order is the button order, top to bottom.
 */
export interface DeployCategory {
  readonly id: string; readonly name: string; readonly weapon: number; readonly priority: number;
  readonly icon: string; readonly unlock?: UpgradeId;
}
export const DEPLOY_CATEGORIES = [
  { id: 'rifle', name: 'Laser Rifle Infantry', weapon: WEAPON_ID.rifle, priority: 1, icon: RIFLEMAN_ICON },
  { id: 'sniper', name: 'Sniper Infantry', weapon: WEAPON_ID.sniper, priority: 2, icon: SNIPER_SCOUT_ICON, unlock: 'sniper' },
  { id: 'rocket', name: 'Rocket Launcher Infantry', weapon: WEAPON_ID.rocket, priority: 3, icon: ROCKETEER_ICON, unlock: 'rocket' },
] as const satisfies readonly DeployCategory[];
export type DeployCategoryId = typeof DEPLOY_CATEGORIES[number]['id'];

/** The types whose buttons show: those with no unlock, and those whose equipment the player has unlocked. */
export function unlockedDeployCategories(unlocked: (id: UpgradeId) => boolean): DeployCategory[] {
  return DEPLOY_CATEGORIES.filter(category => !('unlock' in category) || unlocked(category.unlock));
}

/**
 * The one type a soldier deploys as: their highest-priority weapon among `categories`. A soldier carrying none of those
 * weapons (say a shotgun alone, or a rocket launcher before its button unlocks) falls back to the lowest-priority type,
 * so everyone stays deployable through exactly one button.
 */
export function deployCategoryOf(inventory: number, categories: readonly DeployCategory[] = DEPLOY_CATEGORIES): DeployCategory {
  let best: DeployCategory | undefined, lowest = categories[0];
  for (const category of categories) {
    if (category.priority < lowest.priority) lowest = category;
    if (inventory & (1 << category.weapon) && (!best || category.priority > best.priority)) best = category;
  }
  return best ?? lowest;
}

/** Each type's soldiers, in army order, out of `soldiers` (callers pass those not yet deployed). Every type has an entry. */
export function soldiersByCategory<T extends { inventory: number }>(soldiers: readonly T[], categories: readonly DeployCategory[]) {
  const groups = new Map<string, T[]>(categories.map(category => [category.id, []]));
  for (const soldier of soldiers) groups.get(deployCategoryOf(soldier.inventory, categories).id)!.push(soldier);
  return groups;
}

/**
 * The type selected on entering the deploy screen: laser rifles when any are left, otherwise the first type with
 * soldiers in button order. With none left anywhere, the first type, so a soldier taken back off the field can be placed
 * again straight away.
 */
export function defaultDeployCategory(categories: readonly DeployCategory[], counts: ReadonlyMap<string, number>) {
  const rifle = categories.find(category => category.id === 'rifle');
  if (rifle && counts.get(rifle.id)) return rifle.id;
  return (categories.find(category => counts.get(category.id)) ?? categories[0])?.id;
}

/**
 * The soldier types the cockpit shows an arm for (hatch deployment): those unlocked, plus any type a soldier aboard
 * already carries the weapon of (a pre-equipped carrier stays deployable; this grants no unlock). In list order.
 */
export function hatchCategories(unlocked: (id: UpgradeId) => boolean, reserve: readonly { inventory: number }[], categories: readonly DeployCategory[] = DEPLOY_CATEGORIES): DeployCategory[] {
  return categories.filter(category => !category.unlock || unlocked(category.unlock) || reserve.some(soldier => soldier.inventory & (1 << category.weapon)));
}
