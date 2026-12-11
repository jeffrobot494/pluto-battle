/** Render-only registry. Keep Three.js and geometry factories out of vehicle-types.ts. */
import type { BufferGeometry } from 'three';
import { truckGeometry, turretGeometry } from './truck-model.ts';
import { dozerGeometry } from './dozer-model.ts';
import { WalkerInstances } from './walker-model.ts';
import type { VehicleKey } from './vehicle-types.ts';

export interface VehicleModel {
  body?: () => BufferGeometry;
  turret?: () => BufferGeometry;
  walker?: typeof WalkerInstances;
  labelHeight: number;
  pickHeight: number;
  hangarYaw: number;
}
export const VEHICLE_MODELS: Readonly<Record<VehicleKey, VehicleModel>> = {
  truck: { body: truckGeometry, turret: turretGeometry, labelHeight: .3, pickHeight: .55, hangarYaw: Math.PI / 2 },
  walker: { walker: WalkerInstances, labelHeight: 3.9, pickHeight: 2.2, hangarYaw: 0 },
  dozer: { body: dozerGeometry, labelHeight: 1.8, pickHeight: .9, hangarYaw: Math.PI / 2 },
};
