/** Render-only registry. Keep Three.js and geometry factories out of vehicle-types.ts. */
import type { BufferGeometry } from 'three';
import { truckGeometry, turretGeometry, vehicleGeometry } from './truck-model.ts';
import { dozerGeometry } from './dozer-model.ts';
import { WalkerInstances } from './walker-model.ts';
import { DOZER, DOZER_SCALE, type VehicleKey } from './vehicle-types.ts';
import tanks from './assets/tank-models.json';

export interface VehicleModel {
  body?: () => BufferGeometry;
  turret?: () => BufferGeometry;
  walker?: typeof WalkerInstances;
  labelHeight: number;
  pickHeight: number;
  hangarYaw: number;
}
function tankModel(key: keyof typeof tanks, height: number): VehicleModel {
  return { body: () => vehicleGeometry(tanks[key].body), turret: () => vehicleGeometry(tanks[key].turret),
    labelHeight: height + .3, pickHeight: height * .65, hangarYaw: Math.PI / 2 };
}
export const VEHICLE_MODELS: Readonly<Record<VehicleKey, VehicleModel>> = {
  truck: { body: truckGeometry, turret: turretGeometry, labelHeight: .3, pickHeight: .55, hangarYaw: Math.PI / 2 },
  walker: { walker: WalkerInstances, labelHeight: 3.9, pickHeight: 2.2, hangarYaw: 0 },
  dozer: { body: dozerGeometry, labelHeight: 1.8 * DOZER_SCALE, pickHeight: DOZER.aimHeight, hangarYaw: Math.PI / 2 },
  'zenobian-tank': tankModel('zenobian-tank', 1.28),
  'sectoid-tank': tankModel('sectoid-tank', 1.36),
  'terran-tank': tankModel('terran-tank', 2.10),
};
