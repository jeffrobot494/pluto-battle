import type { GroundPoint } from './battle-input.ts';
import type { BattleSimulation } from './simulation.ts';
import { deployCategoryOf, type DeployCategory } from './deploy-categories.ts';
import type { MissionAttempt } from './mission-attempt.ts';

/**
 * Rules for hatch deployment that do not touch the screen: how fast a held buzzer sends soldiers, where each one lands
 * around the player's X, and what each cannon arm's label says.
 */

/**
 * Held buzzer: how many soldiers have gone in total after `seconds` of holding. A press sends one at once; the stream then
 * speeds up through these marks (seconds held, total sent), linearly between them, and carries on at the last rate.
 * Initial playtest values (user, 2026-12-12): 5 by one second, 20 by two, 50 by three.
 */
export const BUZZER_STREAM: readonly (readonly [number, number])[] = [[0, 1], [1, 5], [2, 20], [3, 50]];
export function streamTotal(seconds: number, marks = BUZZER_STREAM) {
  if (!(seconds > 0)) return marks[0][1];
  for (let n = 1; n < marks.length; n++) {
    const [t0, c0] = marks[n - 1], [t1, c1] = marks[n];
    if (seconds <= t1) return Math.floor(c0 + (c1 - c0) * (seconds - t0) / (t1 - t0) + 1e-9);
  }
  const [ta, ca] = marks[marks.length - 2], [tb, cb] = marks[marks.length - 1];
  return Math.floor(cb + (cb - ca) / (tb - ta) * (seconds - tb) + 1e-9);
}

/** How far from the X troops may land (world units); past this the landing area is full. */
export const LANDING_REACH = 7;
/** Room kept between landing spots and anyone standing (centre to centre, world units). */
export const LANDING_SPACING = 0.95;

/** Ground the player may land on: mission.ts landingNodes (every walkable node, no enemy no-deploy zones). */
export interface LandingGround { readonly x: readonly number[]; readonly z: readonly number[] }

/**
 * Why the X cannot be placed at `point`, or '' when it can. Any ground will do (user, 2026-12-12: deploy anywhere at all
 * times); jumpers land on the nearest landing ground with room (landingSpot).
 */
export function targetIssue(_ground: LandingGround, point: GroundPoint | null) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z)) return 'Aim through the hatch at the ground.';
  return '';
}

/**
 * The landing spot for the next jumper: the free landing node nearest the X, within LANDING_REACH, with room for a soldier
 * now (sim.collision, the world-collision.ts battle query) and LANDING_SPACING clear of every standing soldier and every
 * spot already promised to someone in the air. Undefined when the area around the X is full.
 */
export function landingSpot(sim: BattleSimulation, ground: LandingGround, target: GroundPoint, promised: readonly { x: number; z: number }[]) {
  const near: { i: number; d: number }[] = [];
  for (let i = 0; i < ground.x.length; i++) {
    const d = (ground.x[i] - target.x) ** 2 + (ground.z[i] - target.z) ** 2;
    if (d <= LANDING_REACH ** 2) near.push({ i, d });
  }
  near.sort((a, b) => a.d - b.d);
  const spacing = LANDING_SPACING ** 2, radius = sim.tuning.radius;
  for (const { i } of near) {
    const x = ground.x[i], z = ground.z[i];
    if (promised.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < spacing)) continue;
    let crowded = false;
    for (let s = 0; s < sim.used && !crowded; s++) if (sim.hp[s] > 0 && (sim.x[s] - x) ** 2 + (sim.z[s] - z) ** 2 < spacing) crowded = true;
    if (crowded || !sim.collision.canOccupy(-1, x, z, radius)) continue;
    return { x, z };
  }
  return undefined;
}

/** An arm's state for its label: how many of its type are aboard, or what the next one costs, or why none can go. */
export interface ArmStatus { readonly aboard: number; readonly price: number; readonly ok: boolean; readonly text: string; readonly reason: string }

/** The arm label's state for `category` (pure: also used by tests). */
export function armStatus(attempt: MissionAttempt, category: DeployCategory, categories: readonly DeployCategory[]): ArmStatus {
  const aboard = attempt.reserve.filter(soldier => deployCategoryOf(soldier.inventory, categories).id === category.id || !!(soldier.inventory & (1 << category.weapon))).length;
  const candidate = attempt.hatchCandidate(category.weapon);
  if ('soldier' in candidate) {
    return { aboard, price: candidate.price, ok: true, reason: '', text: candidate.price ? `Next ${candidate.price} cr` : `${aboard} aboard` };
  }
  const short = candidate.reason.startsWith('Need') ? candidate.reason.replace(/ to buy.*$/, '') : candidate.reason.startsWith('No soldiers') ? 'None aboard' : candidate.reason.replace(/\.$/, '');
  return { aboard, price: 0, ok: false, reason: candidate.reason, text: short };
}
