import type * as THREE from 'three';

export type StationId = 'armory' | 'hangar' | 'settings' | 'income';
export type StationPosition = 'front-left' | 'front-right' | 'side-left' | 'side-right';
/** A position key as seen from the default camera, a workstation node name ('workstation2') or a number 1..4. */
export type StationSelector = StationPosition | string | number;
export type StationMapping = Record<StationId, StationSelector>;

export interface StationInfo {
  id: StationId;
  /** Centre of the screen field, in the room group's space. */
  center: THREE.Vector3;
  /** Unit normal pointing towards the operator. */
  normal: THREE.Vector3;
  width: number;
  height: number;
  /** Enlarged box round the whole workstation console, for tap picking. */
  hitBox: THREE.Box3;
  /** Name of the workstation node. */
  node: string;
}

export interface StationScreens {
  /** The label quads (already added to the room group). */
  group: THREE.Group;
  stations: StationInfo[];
  setHover(id: StationId | null): void;
  setPressed(id: StationId | null): void;
  update(lightP: number, time: number): void;
  dispose(): void;
}

export const STATION_LABELS: Record<StationId, string>;
export const DEFAULT_STATION_MAPPING: StationMapping;
export const SCREEN_FIELD: {
  centre: number[]; normal: number[]; up: number[]; width: number; height: number; lift: number;
};
export function classifyStations(
  stations: Array<{ name: string; x: number; z: number }> | Record<string, [number, number]>,
): Record<string, StationPosition>;
export function resolveStation(value: StationSelector, classes: Record<string, string>): string | null;
export function createStationScreens(roomGroup: THREE.Object3D, mapping?: Partial<StationMapping>): StationScreens;

/** Front-wall x of the workstations moved off the window chamfers (Armory: workstation2, Hangar: workstation1). */
export const FRONT_STATIONS: Record<string, number>;
export const FRONT_STATION_Z: number;
export const OPERATOR_BEHIND: number;
/** Move those workstations (and a seated operator) to the front wall, facing the windows. Call before the room is built. */
export function placeFrontStations(root: THREE.Object3D): void;
