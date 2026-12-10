import { NO_WEAPON, WEAPON_ID } from './config.ts';
import { TURRET_EFFECT, WALKER } from './vehicle-types.ts';

/**
 * What dealt a soldier's killing damage, recorded with the damage (never read back from the shooter's loadout).
 * Infantry guns use their WEAPON_ID and vehicle guns their turret effect id, both carried on the projectile or rocket
 * from launch, so switching guns, spending the launcher or dying before impact does not change it. Values >= 250 are
 * non-gun causes. Recording a cause never affects the battle: it is bookkeeping beside the casualty's source id.
 */
export const KILL_CAUSE = {
  ...WEAPON_ID,
  truckTurret: TURRET_EFFECT,
  walkerCannon: WALKER.turret.effect,
  /** A truck driving into a soldier (credited to the driver). */
  ram: 250,
  /** A walker's foot (credited to the gunner). */
  stomp: 251,
  /** A destroyed vehicle's secondary blast and crew ejection (credited to whoever destroyed it). */
  wreck: 252,
  /** Command abilities: plasma bombardment and drop-pod landings (source -1). */
  ability: 253,
  /** A dozer running a soldier over (credited to the driver). */
  crush: 254,
  /** No cause recorded (direct damage, test or scenario damage). */
  unknown: NO_WEAPON,
} as const;

/** The report category a cause belongs to: an infantry gun, a vehicle (its guns, ram or stomp), a wreck, an ability or none. */
export function killCategory(cause: number): 'weapon' | 'truck' | 'walker' | 'dozer' | 'wreck' | 'ability' | 'unknown' {
  if (cause === KILL_CAUSE.truckTurret || cause === KILL_CAUSE.ram) return 'truck';
  if (cause === KILL_CAUSE.walkerCannon || cause === KILL_CAUSE.stomp) return 'walker';
  if (cause === KILL_CAUSE.crush) return 'dozer';
  if (cause === KILL_CAUSE.wreck) return 'wreck';
  if (cause === KILL_CAUSE.ability) return 'ability';
  return cause >= 0 && cause <= WEAPON_ID.rocket ? 'weapon' : 'unknown';
}
