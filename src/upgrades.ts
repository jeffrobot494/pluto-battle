import { WEAPON_ID } from './config.ts';
import { JUMPJET_SLOT } from './equipment.ts';
import type { Team } from './simulation.ts';

/**
 * Battlefield upgrades the player can hand out mid-battle. Weapons and vehicle
 * deployments share the rail and painted zone.
 * `cost` is reserved for the resource system; nothing charges it yet.
 */
export const UPGRADES = [
  { id: 'sniper', kind: 'weapon', name: 'Sniper rifle', label: 'Sniper', weapon: WEAPON_ID.sniper, color: '#7fd6ff', key: '1', cost: 0,
    icon: '<circle cx="10" cy="10" r="5.5"/><path d="M10 1.5v5M10 13.5v5M1.5 10h5M13.5 10h5"/>' },
  { id: 'shotgun', kind: 'weapon', name: 'Shotgun', label: 'Shotgun', weapon: WEAPON_ID.shotgun, color: '#ffb35a', key: '2', cost: 0,
    icon: '<path d="M2 10h6M8 10l9-5.5M8 10h9.5M8 10l9 5.5"/>' },
  { id: 'rocket', kind: 'weapon', name: 'Rocket launcher', label: 'Rocket', weapon: WEAPON_ID.rocket, color: '#ff6b3d', key: '3', cost: 0,
    icon: '<path d="M3 17l3-3M5 12l3 3M8 15l7.5-7.5c1.5-1.5 2-4 2-5.5-1.5 0-4 .5-5.5 2L4.5 11.5z"/><circle cx="13" cy="7" r="1.2"/>' },
  { id: 'truck', kind: 'vehicle', name: 'Armored truck', label: 'Truck', color: '#f4d985', key: '4', cost: 0,
    icon: '<path d="M2 13V7h9v2h4l3 3v3h-2m-4 0H8m-4 0H2v-2m10-4v3h6M5 7V5h5"/><circle cx="6" cy="15" r="2"/><circle cx="14" cy="15" r="2"/>' },
  // Active abilities: cast on a painted zone, priced per square unit (Abilities tuning tab), then cool down.
  { id: 'plasma', kind: 'ability', ability: 'plasma', name: 'Plasma bombardment', label: 'Plasma', color: '#8dff6a', key: '5', cost: 0,
    icon: '<circle cx="5" cy="5" r="1.6"/><circle cx="14" cy="3.5" r="1.6"/><circle cx="9.5" cy="9" r="1.8"/><path d="M5 7.5v3M14 6v3M9.5 11.5v2M3 17.5h14"/>' },
  { id: 'smoke', kind: 'ability', ability: 'smoke', name: 'Smokescreen', label: 'Smoke', color: '#b9b4c4', key: '6', cost: 0,
    icon: '<path d="M4 14.5a3 3 0 0 1 .5-6 4.5 4.5 0 0 1 8.5-1.5 3.5 3.5 0 0 1 2.5 7.5z"/><path d="M3 17.5h14"/>' },
  { id: 'teleport', kind: 'ability', ability: 'teleport', name: 'Teleportation beam', label: 'Beam', color: '#7af0ff', key: '7', cost: 0,
    icon: '<path d="M6 2v13M14 2v13M10 3.5v6M7.5 7 10 9.5 12.5 7"/><ellipse cx="10" cy="16" rx="6" ry="2"/>' },
  { id: 'reinforce', kind: 'ability', ability: 'reinforce', name: 'Reinforcements', label: 'Drop pod', color: '#c9ccd6', key: '8', cost: 0,
    icon: '<path d="M10 1.5c2.5 1.5 3.5 4 3.5 6.5v4h-7V8c0-2.5 1-5 3.5-6.5zM6.5 12l-2 3M13.5 12l2 3M8 15v2M12 15v2M10 15v3"/>' },
  { id: 'jumpjets', kind: 'gear', name: 'Jumpjets', label: 'Jumpjets', weapon: JUMPJET_SLOT, color: '#ffbb83', key: '9', cost: 0,
    icon: '<rect x="7" y="3" width="6" height="10" rx="1"/><path d="M7 6H4v8h3m6-8h3v8h-3M5 16v2m10-2v2"/>' },
  { id: 'walker', kind: 'vehicle', name: 'Assault walker', label: 'Walker', color: '#b8d58b', key: '0', cost: 0,
    icon: '<path d="M5 3h10v7H5zM7 10l-2 5H2v3h5l2-6m4-2 2 5h3v3h-5l-2-6M9 7h8"/>' },
  // Vehicle upgrade ids are the vehicle kinds' keys (src/vehicle-types.ts).
  { id: 'dozer', kind: 'vehicle', name: 'Armored dozer', label: 'Dozer', color: '#f0a640', key: '-', cost: 0,
    icon: '<path d="M2.5 8.5v8M2.5 12.5H5"/><rect x="5" y="8" width="11" height="5"/><path d="M9 8V3.5h5V8"/><rect x="5" y="13" width="12" height="4" rx="2"/>' },
] as const;
/** The upgrade a keyboard code picks: its key on the main row, or on the number pad for digits. */
export function upgradeForKey(code: string, numpad = true) {
  return UPGRADES.find(u => code === (u.key === '-' ? 'Minus' : `Digit${u.key}`) || numpad && code === `Numpad${u.key}`);
}
export type Upgrade = typeof UPGRADES[number];
export type UpgradeId = Upgrade['id'];
export type AbilityUpgrade = Extract<Upgrade, { kind: 'ability' }>;
export type InfantryUpgrade = Extract<Upgrade, { kind: 'weapon' | 'gear' }>;
/** Upgrades bought at a fixed campaign price (abilities are priced by zone area instead). */
export type PricedUpgradeId = Exclude<Upgrade, AbilityUpgrade>['id'];

/**
 * Which army a held zone upgrades. The sandbox gives equal control over both sides;
 * a tap always upgrades the soldier tapped, whatever the target.
 */
export const UPGRADE_TARGETS = [
  { id: 'plutonians', label: 'PLU', name: 'Plutonians', teams: [0] as readonly Team[], color: 'var(--green)' },
  { id: 'sectoids', label: 'SEC', name: 'Sectoids', teams: [1] as readonly Team[], color: 'var(--red)' },
  { id: 'both', label: 'BOTH', name: 'both armies', teams: [0, 1] as readonly Team[], color: '#ece6f0' },
] as const;
export type UpgradeTarget = typeof UPGRADE_TARGETS[number];
export type UpgradeTargetId = UpgradeTarget['id'];
/** Key that cycles the upgrade target. */
export const TARGET_KEY = 'S';
/** Ability-zone colour when no action is armed. */
export const NEUTRAL_ZONE_COLOR = '#ece6f0';

/** Milliseconds a still press must last before it becomes a hold. */
export const HOLD_DELAY_MS = 220;
/** Accelerating growth: small zones are easy to aim, and a long hold can cover the whole map. */
/** `speed` scales how fast the hold's time runs (the Controls tab's zone growth speed). */
export function zoneRadius(seconds: number, maxRadius = Infinity, speed = 1) {
  const t = Math.max(0, seconds) * speed;
  return Math.min(maxRadius, 0.6 + 4 * t + 3 * t * t);
}
