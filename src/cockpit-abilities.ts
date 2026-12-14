import { ABILITY, ABILITY_TUNING } from './abilities.ts';
import type { GroundPoint } from './battle-input.ts';
import type { MissionAttempt } from './mission-attempt.ts';
import { UPGRADES, type AbilityUpgrade } from './upgrades.ts';

/**
 * The command ability keys on the cockpit console (hatch deployment): Plasma, Smoke and Beam, to the right of LAUNCH.
 * A tap on a key selects its ability (again to deselect); while one is selected a tap on the ground through the glazing
 * casts it there through the battle's own purchase path (MissionAttempt.issue with a quick-tap aim: the ability's
 * just-tap radius, plasma's fixed circle, cost by area from tuning, cooldowns), then the cockpit goes back to soldier
 * targeting. Drop pod is not in the cockpit.
 *
 * This module is the state and rules, without three.js or the DOM: hatch-deploy.ts drives it and hatch-scene.ts draws it.
 */

/** The ability keys, left to right on the console as the pilot sees them (also the model's node names). */
export const COCKPIT_ABILITY_IDS = ['plasma', 'smoke', 'teleport'] as const;
export type CockpitAbilityId = typeof COCKPIT_ABILITY_IDS[number];
export const COCKPIT_ABILITIES: readonly AbilityUpgrade[] = COCKPIT_ABILITY_IDS.map(id => {
  const upgrade = UPGRADES.find(item => item.id === id);
  if (upgrade?.kind !== 'ability') throw new Error(`No ability ${id}`);
  return upgrade;
});
export const isCockpitAbility = (id: string): id is CockpitAbilityId => (COCKPIT_ABILITY_IDS as readonly string[]).includes(id);
export const cockpitAbility = (id: CockpitAbilityId) => COCKPIT_ABILITIES[COCKPIT_ABILITY_IDS.indexOf(id)];

/** How a shown key is drawn: lit and pressable, dark (cooling down, unaffordable), or selected (sunk, purple). Locked keys are hidden. */
export type KeyLook = 'available' | 'unavailable' | 'selected';

/** What an ability key shows now. */
export interface AbilityKeyState {
  id: CockpitAbilityId;
  /** It can be selected and cast now. */
  ok: boolean;
  locked: boolean;
  /** Credits one quick-tap cast costs. */
  price: number;
  /** Cooldown refill, 0 just cast to 1 ready. */
  charge: number;
  /** The attempt's short status ('' when ok; 'Locked', 'Need credits', '12s'…). */
  status: string;
  /** Why it cannot be used, as a sentence ('' when ok). */
  reason: string;
}

/** The state of ability key `upgrade` for `attempt` now. */
export function abilityKeyState(attempt: MissionAttempt, upgrade: AbilityUpgrade): AbilityKeyState {
  const id = upgrade.id as CockpitAbilityId, sim = attempt.sim, radius = attempt.tapRadius(upgrade);
  const status = attempt.status(upgrade, radius), price = attempt.quote(upgrade, radius);
  const kind = ABILITY[upgrade.ability], total = sim.tuning[ABILITY_TUNING[kind].cooldown];
  const left = sim.abilities.readyTime(1, kind) - sim.time;
  const charge = left > 0 && total > 0 ? Math.max(0, Math.min(1, 1 - left / total)) : 1;
  return { id, ok: !status, locked: status === 'Locked', price, charge, status, reason: keyReason(upgrade, status, price) };
}

function keyReason(upgrade: AbilityUpgrade, status: string, price: number) {
  if (!status) return '';
  if (status === 'Locked') return `${upgrade.label} is not unlocked yet.`;
  if (status === 'Need credits') return `${upgrade.label} costs ${price} cr. Not enough credits.`;
  if (status === 'Queued') return `${upgrade.label} is already ordered.`;
  if (/^\d+s$/.test(status)) return `${upgrade.label} is recharging: ${status}.`;
  return `${upgrade.label}: ${status}.`;
}

/** The look of a key given its state and the selection. */
export const keyLook = (state: AbilityKeyState, selected: CockpitAbilityId | null): KeyLook =>
  state.id === selected ? 'selected' : state.ok ? 'available' : 'unavailable';

/** A key's box on the canvas (CSS pixels): its centre and size as drawn. */
export interface KeySpot { id: CockpitAbilityId; x: number; y: number; width: number; height: number }
/** Smallest tap area (CSS px) over a key, however small it is drawn. */
export const KEY_MIN_TAP = 48;

/** The tap area over a key: its drawn box, grown to at least KEY_MIN_TAP each way. */
export const keyTapBox = (spot: KeySpot) => ({ x: spot.x, y: spot.y, width: Math.max(KEY_MIN_TAP, spot.width), height: Math.max(KEY_MIN_TAP, spot.height) });

/**
 * The tap areas for all keys at once: each grown like keyTapBox but never past the midpoint to a neighbour's centre, so
 * areas side by side do not overlap (a key drawn wider than that keeps its drawn width).
 */
export function keyTapBoxes(spots: readonly KeySpot[]) {
  return spots.map(spot => {
    const box = keyTapBox(spot);
    for (const other of spots) {
      if (other === spot || Math.abs(other.y - spot.y) >= box.height) continue;
      box.width = Math.max(spot.width, Math.min(box.width, Math.abs(other.x - spot.x)));
    }
    return { id: spot.id, ...box };
  });
}

/** The key under a canvas point, or undefined: the nearest whose tap area holds it (grown areas may overlap). */
export function keyAt(spots: readonly KeySpot[], x: number, y: number): CockpitAbilityId | undefined {
  let best: CockpitAbilityId | undefined, nearest = Infinity;
  for (const spot of spots) {
    const box = keyTapBox(spot), dx = Math.abs(x - box.x), dy = Math.abs(y - box.y);
    if (dx > box.width / 2 || dy > box.height / 2) continue;
    const d = dx * dx + dy * dy;
    if (d < nearest) { nearest = d; best = spot.id; }
  }
  return best;
}

/** The outcome of a key press or a cast tap. */
export type AbilityAction =
  | { kind: 'select'; id: CockpitAbilityId }
  | { kind: 'deselect'; id: CockpitAbilityId }
  | { kind: 'cast'; id: CockpitAbilityId; price: number }
  | { kind: 'denied'; id: CockpitAbilityId; reason: string };

/**
 * Which ability is selected, and the rules for changing it: an unusable key never selects (and a selected one that
 * becomes unusable is dropped); a cast deselects; a refused cast keeps the selection so the player can tap elsewhere.
 */
export class AbilitySelection {
  selected: CockpitAbilityId | null = null;

  /** A press on key `id`, whose state is `state`. */
  press(state: AbilityKeyState): AbilityAction {
    if (this.selected === state.id) { this.selected = null; return { kind: 'deselect', id: state.id }; }
    if (!state.ok) return { kind: 'denied', id: state.id, reason: state.reason };
    this.selected = state.id;
    return { kind: 'select', id: state.id };
  }

  /**
   * A ground tap while an ability is selected: casts it at `point` through `issue` (false: refused). Undefined when
   * none is selected. `state` is the selected key's state now.
   */
  cast(point: GroundPoint | null, state: AbilityKeyState, issue: (upgrade: AbilityUpgrade, point: GroundPoint) => boolean): AbilityAction | undefined {
    const id = this.selected;
    if (!id) return undefined;
    if (!state.ok) { this.selected = null; return { kind: 'denied', id, reason: state.reason }; }
    const upgrade = cockpitAbility(id);
    if (!point) return { kind: 'denied', id, reason: `Tap open ground to cast ${upgrade.label}.` };
    if (!issue(upgrade, point)) return { kind: 'denied', id, reason: `${upgrade.label} cannot be cast there.` };
    this.selected = null;
    return { kind: 'cast', id, price: state.price };
  }

  /** Drops the selection (back to soldier targeting); the id dropped, if any. */
  clear() { const id = this.selected; this.selected = null; return id; }
}
