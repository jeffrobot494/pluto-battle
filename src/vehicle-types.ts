import { UNARMORED, WALKER_ARMOR } from './damage-types.ts';

/** Effect ID only; the mounted laser never enters an infantry inventory. */
export const TURRET_EFFECT = 5;

/** Local +Z is forward. The disks form the ground footprint; the boxes are the exposed hard parts. */
export const TRUCK = {
  name: 'Truck',
  armor: UNARMORED,
  controller: 'ground',
  disks: [-0.39, 0, 0.39],
  radius: 0.52,
  reach: 0.91,
  hull: { halfWidth: 0.49, halfLength: 0.85, bottom: 0.18, top: 0.76 },
  seats: [
    { name: 'Driver', x: -0.25, y: 0.29, z: 0.31 },
    { name: 'Gunner', x: 0, y: 0.48, z: -0.43 },
    { name: 'Passenger', x: 0.25, y: 0.36, z: 0.26 },
  ],
  turret: { effect: TURRET_EFFECT, damage: 'turretDamage', interval: 'turretInterval', x: 0, y: 0.97, z: -0.30, barrel: 0.58, radius: 0.24 },
} as const;

export const WALKER = {
 armor: WALKER_ARMOR,
 name: 'Walker', controller: 'walker', disks: [0], radius: 1.6, reach: 1.95,
 hull: { halfWidth: 1.47, halfLength: 1.56, bottom: 1.53, top: 3.2 },
 seats: [{ name: 'Driver', x: -0.36, y: 2.05, z: 0.12 }, { name: 'Gunner', x: 0.36, y: 2.05, z: 0.12 }],
 turret: { effect: 7, damage: 'walkerCannonDamage', interval: 'walkerCannonInterval', x: 0, y: 1.78, z: 1.3, barrel: 1.10, radius: 0.28 },
 footOffset: 1.07, footRadius: 0.43, footDepth: 0.64, legRadius: 0.26,
 hipHeight: 1.70, hipBack: -0.38, ankleHeight: 0.33,
 cannonOffset: 0.58,
 terrainSlope: 1.1,
} as const;
export const WALKER_TYPE = 1;
export const VEHICLE_TYPES = [TRUCK, WALKER] as const;
export const DRIVER = 0, GUNNER = 1, PASSENGER = 2, SEAT_COUNT = 3;
export const TRUCK_TYPE = 0;
export const PULL_AWAY = 1.15;

export const Maneuver = { Exit: 0, Approach: 1, Pass: 2, Ram: 3, Escape: 4, Pickup: 5, Reverse: 6, Hold: 7, Detour: 8 } as const;
export type Maneuver = typeof Maneuver[keyof typeof Maneuver];

/** Optional output of a clearance check. A rock ID is its index in Terrain.rocks. */
export interface TruckBlocker {
  kind: 'map-edge' | 'rock' | 'cover' | 'slope' | 'infantry' | 'truck';
  id: number | null;
  x: number;
  z: number;
  atStart: boolean;
  padding: number;
}

export function angleDelta(to: number, from: number) {
  const d = (to - from) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
}
