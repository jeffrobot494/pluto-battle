import { DOZER_ARMOR, TANK_ARMOR, UNARMORED, WALKER_ARMOR, type ArmorProfile } from './damage-types.ts';
import type { TuningKey } from './tuning.ts';

/** Effect ID only; the mounted laser never enters an infantry inventory. */
export const TURRET_EFFECT = 5;

export interface VehicleSeat { readonly name: string; readonly x: number; readonly y: number; readonly z: number }
export interface VehicleTurret {
  readonly range: TuningKey; readonly effect: number; readonly damage: TuningKey; readonly interval: TuningKey;
  readonly x: number; readonly y: number; readonly z: number; readonly barrel: number; readonly radius: number;
  readonly splash?: { readonly damage: TuningKey; readonly radius: TuningKey };
  readonly barrelOffset?: number;
}
/** Tuning keys for a wheeled or tracked chassis driven by the ground controller (src/truck-controller.ts). */
export interface GroundDrive {
  readonly speed: TuningKey; readonly reverseSpeed: TuningKey; readonly acceleration: TuningKey; readonly braking: TuningKey;
  readonly turnRate: TuningKey;
  /** Running a soldier over: closing speed threshold, damage and knockback per u/s above it, and chassis speed lost. */
  readonly ramSpeed: TuningKey; readonly ramDamage: TuningKey; readonly ramImpulse: TuningKey; readonly impactLoss: TuningKey;
  /** KILL_CAUSE key recorded for a run-over kill. */
  readonly ramCause: 'ram' | 'crush';
  /** Scales how much the driver shies away from enemy crowds (the Crowd risk tuning); armor makes it braver. */
  readonly crowdRisk: number;
  /** Whether allies are run over like enemies; otherwise they are shoved aside at any speed. */
  readonly crushesAllies: boolean;
}
/**
 * Everything the simulation, renderer and campaign need to know about one kind of vehicle. Add a kind by adding an
 * entry to VEHICLE_TYPES (its index is the battle type id), tuning keys and rows, an upgrade entry, a campaign
 * price, and a model in the renderer-side VEHICLE_MODELS map. No other ground-kind dispatch is needed.
 */
export interface VehicleType {
  /** Campaign and upgrade id; also the OwnedVehicle type. */
  readonly key: string;
  readonly name: string;
  readonly armor: ArmorProfile;
  readonly controller: 'ground' | 'walker';
  readonly ridersHidden: boolean;
  /** `soloGunner`: with the gunner seat empty, the driver works the turret (a one-person tank still fights). */
  readonly crew: { readonly minimum: number; readonly full: boolean; readonly minRank?: TuningKey; readonly soloGunner?: boolean };
  readonly purchasable: boolean;
  /** Ground footprint: disk centers along local +Z (forward), each `radius` wide; `reach` bounds them. */
  readonly disks: readonly number[];
  readonly radius: number;
  readonly reach: number;
  /** The exposed hard parts, for shots and blasts. */
  readonly hull: { readonly halfWidth: number; readonly halfLength: number; readonly bottom: number; readonly top: number };
  /** Seat index is the crew role (DRIVER, GUNNER, PASSENGER). */
  readonly seats: readonly VehicleSeat[];
  readonly turret: VehicleTurret | null;
  readonly health: TuningKey;
  /** Height above the hull origin that weapons aim at. */
  readonly aimHeight: number;
  readonly drive: GroundDrive | null;
}

/** Local +Z is forward. The disks form the ground footprint; the boxes are the exposed hard parts. */
export const TRUCK = {
  key: 'truck',
  name: 'Truck',
  armor: UNARMORED,
  controller: 'ground',
  ridersHidden: false,
  crew: { minimum: 1, full: false },
  purchasable: true,
  disks: [-0.39, 0, 0.39],
  radius: 0.52,
  reach: 0.91,
  hull: { halfWidth: 0.49, halfLength: 0.85, bottom: 0.18, top: 0.76 },
  seats: [
    { name: 'Driver', x: -0.25, y: 0.29, z: 0.31 },
    { name: 'Gunner', x: 0, y: 0.48, z: -0.43 },
    { name: 'Passenger', x: 0.25, y: 0.36, z: 0.26 },
  ],
  turret: { range: 'turretRange', effect: TURRET_EFFECT, damage: 'turretDamage', interval: 'turretInterval', x: 0, y: 0.97, z: -0.30, barrel: 0.58, radius: 0.24 },
  health: 'truckHealth',
  aimHeight: 0.65,
  drive: {
    speed: 'truckSpeed', reverseSpeed: 'truckReverseSpeed', acceleration: 'truckAcceleration', braking: 'truckBraking', turnRate: 'truckTurnRate',
    ramSpeed: 'truckRamSpeed', ramDamage: 'truckRamDamage', ramImpulse: 'truckRamImpulse', impactLoss: 'truckImpactLoss', ramCause: 'ram', crowdRisk: 1, crushesAllies: true,
  },
} as const satisfies VehicleType;

export const WALKER = {
 key: 'walker',
 armor: WALKER_ARMOR,
 name: 'Walker', controller: 'walker', ridersHidden: true, crew: { minimum: 2, full: true, minRank: 'walkerMinCrewRank' }, purchasable: true, disks: [0], radius: 1.6, reach: 1.95,
 hull: { halfWidth: 1.47, halfLength: 1.56, bottom: 1.53, top: 3.2 },
 seats: [{ name: 'Driver', x: -0.36, y: 2.05, z: 0.12 }, { name: 'Gunner', x: 0.36, y: 2.05, z: 0.12 }],
 turret: { range: 'walkerCannonRange', effect: 7, damage: 'walkerCannonDamage', interval: 'walkerCannonInterval', x: 0, y: 1.78, z: 1.3, barrel: 1.10, radius: 0.28,
   splash: { damage: 'walkerSplashDamage', radius: 'walkerSplashRadius' } },
 health: 'walkerHealth', aimHeight: 2.3, drive: null,
 footOffset: 1.07, footRadius: 0.43, footDepth: 0.64, legRadius: 0.26,
 hipHeight: 1.70, hipBack: -0.38, ankleHeight: 0.33,
 cannonOffset: 0.58,
 terrainSlope: 1.1,
} as const;

/** Shared scale for the Dozer's geometry, footprint and driver mount. */
export const DOZER_SCALE = 1.5;
export const DOZER_BASE_HULL = { halfWidth: 0.76, halfLength: 1.28, bottom: 0.2, top: 1.35 } as const;

/** Unarmed, slow, heavily armored construction vehicle that runs soldiers over. One driver. */
export const DOZER = {
  key: 'dozer',
  name: 'Dozer',
  armor: DOZER_ARMOR,
  controller: 'ground',
  ridersHidden: false,
  crew: { minimum: 1, full: false },
  purchasable: true,
  disks: [-0.55 * DOZER_SCALE, 0, 0.55 * DOZER_SCALE],
  radius: 0.78 * DOZER_SCALE,
  reach: 1.33 * DOZER_SCALE,
  hull: {
    halfWidth: DOZER_BASE_HULL.halfWidth * DOZER_SCALE,
    halfLength: DOZER_BASE_HULL.halfLength * DOZER_SCALE,
    bottom: DOZER_BASE_HULL.bottom * DOZER_SCALE,
    top: DOZER_BASE_HULL.top * DOZER_SCALE,
  },
  seats: [{ name: 'Driver', x: 0, y: 0.62 * DOZER_SCALE, z: -0.45 * DOZER_SCALE }],
  turret: null,
  health: 'dozerHealth',
  aimHeight: 0.9 * DOZER_SCALE,
  drive: {
    speed: 'dozerSpeed', reverseSpeed: 'dozerReverseSpeed', acceleration: 'dozerAcceleration', braking: 'dozerBraking', turnRate: 'dozerTurnRate',
    ramSpeed: 'dozerRamSpeed', ramDamage: 'dozerRamDamage', ramImpulse: 'dozerRamImpulse', impactLoss: 'dozerImpactLoss', ramCause: 'crush', crowdRisk: 0.2, crushesAllies: false,
  },
} as const satisfies VehicleType;

export const TRUCK_TYPE = 0;
export const WALKER_TYPE = 1;
export const DOZER_TYPE = 2;

type TankTuning = 'zenobianTank' | 'sectoidTank' | 'terranTank';
const tankSeats = ['Driver', 'Gunner', 'Commander', 'Loader', 'Operator'].map(name => ({ name, x: 0, y: .65, z: 0 }));
function tank<Key extends string>(key: Key, name: string, tuning: TankTuning, dimensions: {
  halfWidth: number; halfLength: number; top: number; pivotY: number; pivotZ: number; muzzle: number; offset?: number;
}, effect: number) {
  const { halfWidth, halfLength, top, pivotY, pivotZ, muzzle, offset } = dimensions;
  // The broad tracks need clearance at the corners as well as through the middle of the hull.
  const radius = halfWidth * 1.12, axle = halfLength - halfWidth * .34;
  return {
    key, name, armor: TANK_ARMOR, controller: 'ground', ridersHidden: true, purchasable: false,
    crew: { minimum: 1, full: false, soloGunner: true }, seats: tankSeats,
    disks: [-axle, 0, axle], radius, reach: axle + radius,
    hull: { halfWidth, halfLength, bottom: 0, top }, aimHeight: top * .66,
    health: `${tuning}Health`,
    drive: { ...DOZER.drive, speed: `${tuning}Speed`, reverseSpeed: `${tuning}ReverseSpeed`, turnRate: `${tuning}TurnRate` },
    turret: {
      effect, range: `${tuning}Range`, damage: `${tuning}Damage`, interval: `${tuning}Interval`,
      x: 0, y: pivotY, z: pivotZ, barrel: muzzle, radius: halfWidth * .52, barrelOffset: offset,
      splash: { damage: `${tuning}SplashDamage`, radius: `${tuning}SplashRadius` },
    },
  } as const satisfies VehicleType;
}
export const ZENOBIAN_TANK = tank('zenobian-tank', 'Zenobian light tank', 'zenobianTank',
  { halfWidth: 1.33, halfLength: 1.55, top: 1.28, pivotY: 1.06, pivotZ: -.25, muzzle: 1.41 }, 8);
export const SECTOID_TANK = tank('sectoid-tank', 'Sectoid assault tank', 'sectoidTank',
  { halfWidth: 1.43, halfLength: 1.88, top: 1.36, pivotY: 1.192, pivotZ: -.36, muzzle: 1.956, offset: .376 }, 9);
export const TERRAN_TANK = tank('terran-tank', 'Ancient Terran siege tank', 'terranTank',
  { halfWidth: 1.68, halfLength: 2.29, top: 2.10, pivotY: 1.664, pivotZ: -.442, muzzle: 3.463 }, 10);
/** Indexed by battle type id (VehicleFleet.type). */
const REGISTERED_VEHICLES = [TRUCK, WALKER, DOZER, ZENOBIAN_TANK, SECTOID_TANK, TERRAN_TANK] as const satisfies readonly VehicleType[];
export const VEHICLE_TYPES: readonly VehicleType[] = REGISTERED_VEHICLES;
export type VehicleKey = (typeof REGISTERED_VEHICLES)[number]['key'];
export const VEHICLE_KEYS = VEHICLE_TYPES.map(t => t.key) as readonly VehicleKey[];
export type PurchasableVehicleKey = Extract<(typeof REGISTERED_VEHICLES)[number], { purchasable: true }>['key'];
export const purchasableVehicle = (key: string): key is PurchasableVehicleKey => VEHICLE_TYPES.some(t => t.key === key && t.purchasable);
export const vehicleTypeOf = (key: VehicleKey) => VEHICLE_KEYS.indexOf(key);
export const vehicleKeyOf = (type: number) => VEHICLE_KEYS[type];
export const turretByEffect = new Map(VEHICLE_TYPES.flatMap(type => type.turret ? [[type.turret.effect, type.turret] as const] : []));
export const isWalker = (type: number | undefined) => type !== undefined && VEHICLE_TYPES[type]?.controller === 'walker';
export const isGround = (type: number) => VEHICLE_TYPES[type].controller === 'ground';
/** A command's ground vehicle type id, checked: anything but a known ground kind means a truck. */
export const groundType = (type?: number) => type !== undefined && VEHICLE_TYPES[type]?.controller === 'ground' ? type : TRUCK_TYPE;
/** Largest footprint reach of any kind, for neighbourhood queries. */
export const MAX_REACH = Math.max(...VEHICLE_TYPES.map(t => t.reach));
export const MAX_DISKS = Math.max(...VEHICLE_TYPES.map(t => t.disks.length));

export const DRIVER = 0, GUNNER = 1, PASSENGER = 2;
export const SEAT_COUNT = Math.max(...VEHICLE_TYPES.map(type => type.seats.length));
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
