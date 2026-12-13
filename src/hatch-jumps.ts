import type { DropSoldier } from './abilities.ts';

/**
 * Live deployment from the dropship's hatch (dev prototype, ?ramp): soldiers jump one at a time and land on the running
 * battlefield. This is the simulation's side: which jumps are in the air, when each lands and who they became.
 *
 * A jump is a recorded command (simulation.ts `jump`), so replays land the same soldiers at the same ticks. The flight
 * time travels with the command: the client picks it from the distance, the simulation only counts it down.
 */
export interface Jump {
  /** Stable jump id, handed to `jumpAccepted` and the key of `landed`. */
  readonly id: number;
  readonly drop: DropSoldier;
  /** Where the client found room for them (world units); landing spirals out from here if someone has walked onto it. */
  readonly x: number; readonly z: number;
  /** Simulation time they touch down. */
  readonly landAt: number;
  /** Inventory slot bought for this jump, or undefined when they already carried what they jump with. */
  readonly bought?: number;
}

/** Flight from the hatch to the ground, seconds: longer for far drops, within these bounds. */
export const JUMP_FLIGHT = { min: 1.1, max: 2.6, perUnit: 0.025 } as const;
export const jumpFlight = (distance: number) =>
  Math.min(JUMP_FLIGHT.max, Math.max(JUMP_FLIGHT.min, JUMP_FLIGHT.min + Math.max(0, distance) * JUMP_FLIGHT.perUnit));

export class HatchJumps {
  /** Jumps still in the air, in landing order. */
  readonly airborne: Jump[] = [];
  /** Jump id → simulation id of the soldier who landed, or 0 when there was no room to stand (they stay in reserve). */
  readonly landed = new Map<number, number>();
  /**
   * The player can still send someone (they have an eligible reserve soldier). While set, an empty field does not end
   * the battle in defeat: the player may reinforce or retreat. Set by the `hatch` command, so replays match.
   */
  open = false;
  nextId = 1;
  rejected = 0;
  /** Airborne jumps of `team`. */
  pending(team: 0 | 1) {
    let count = 0;
    for (const jump of this.airborne) if (jump.drop.team === team) count++;
    return count;
  }
}
