/** Types for bridge-collision.js: the Command & Control room's walls and furniture as 2D footprints. */
export interface Point { x: number; z: number }
export interface Circle { x: number; z: number; r: number }
export type Footprint =
  | { id: string; kind: 'circle'; x: number; z: number; r: number; source: string[] }
  | { id: string; kind: 'box'; x0: number; x1: number; z0: number; z1: number; source: string[]; parts?: 'console' | 'chair' }
  | { id: string; kind: 'polygon'; points: [number, number][]; source: string[] }
  | { id: string; kind: 'walls'; points: [number, number][]; closed: boolean; source: string[] };
export const FLOOR_Y: number;
export const BODY_RADIUS: number;
export const BODY_HEIGHT: number;
export const EYE_HEIGHT: number;
export const DAIS_HEIGHT: number;
export const STEP_CORRIDOR: number;
export const STEPS: { z: number; from: number; to: number }[];
export const ROOM_OUTLINE: [number, number][];
export const FOOTPRINTS: Footprint[];
export const SPAWN: Point;
export const SPAWN_LOOK: { x: number; y: number; z: number };
export type StationId = 'armory' | 'hangar' | 'settings' | 'income';
export const STATIONS: Record<StationId, { spots: [number, number][]; screen: [number, number, number] }>;
export function groundAt(x: number, z: number): number;
export function isFree(x: number, z: number, circles?: Circle[], radius?: number): boolean;
export function resolve(x: number, z: number, circles?: Circle[], radius?: number): Point;
export function nearestFree(x: number, z: number, circles?: Circle[], radius?: number): Point;
export function move(x: number, z: number, dx: number, dz: number, circles?: Circle[], substep?: number): Point;
export function clearLine(a: Point, b: Point, circles?: Circle[]): boolean;
export function findPath(from: Point, to: Point, circles?: Circle[]): Point[] | null;
export function pathLength(path: Point[]): number;
export function patrolMustWait(from: Point, to: Point, player: Point | null, route?: Point[] | null): boolean;
