/** Types for bridge-player.js: the player walking the bridge, and the gestures that drive him. */
import type { Circle, Point, StationId } from './bridge-collision.js';
export interface PlayerPose { x: number; z: number; yaw: number; pitch: number }
export const LOOK: { yawPerWidth: number; pitchPerHeight: number; maxPitch: number; FOLLOW: 1 | -1 };
export const WALK: { metresPerDoubling: number; easeSeconds: number; substep: number };
export const KEYS: { metresPerSecond: number; easeSeconds: number };
export const TAP: { maxMove: number; maxSeconds: number };
export const WALK_SECONDS: { min: number; max: number; perMetre: number };
export function lookAt(x: number, eyeY: number, z: number, target: [number, number, number]): { yaw: number; pitch: number };
export function spawnPose(): PlayerPose;
export function stationPose(id: StationId, from: Point): PlayerPose;
export interface BridgePlayer {
  readonly x: number; readonly z: number; readonly yaw: number; readonly pitch: number;
  readonly ground: number; readonly eye: number; readonly pose: PlayerPose;
  readonly walking: boolean; readonly easing: boolean; readonly route: Point[] | null;
  look(dYaw: number, dPitch: number): void;
  walk(metres: number): void;
  /** Keys held: forward (W +1, S -1) and right (D +1, A -1), each -1..1. */
  drive(forward: number, right: number): void;
  halt(): void;
  stop(): void;
  set(pose: Partial<PlayerPose>): void;
  walkTo(goal: PlayerPose, circles?: Circle[]): Promise<boolean>;
  update(dt: number, circles?: Circle[]): void;
}
export function createBridgePlayer(start?: PlayerPose): BridgePlayer;
export interface GesturePointer { id: number; x: number; y: number; t: number }
export type GestureAction =
  | { kind: 'look'; yaw: number; pitch: number }
  | { kind: 'walk'; metres: number }
  | { kind: 'tap'; x: number; y: number }
  | { kind: 'drag'; id: number; dx: number; dy: number; x: number; y: number; t: number }
  | { kind: 'dragEnd'; id: number; cancelled: boolean };
export interface BridgeGestures {
  readonly control: boolean;
  readonly active: boolean;
  setControl(on: boolean): GestureAction[];
  down(e: GesturePointer): GestureAction[];
  move(e: GesturePointer): GestureAction[];
  up(e: GesturePointer): GestureAction[];
  cancel(e: Pick<GesturePointer, 'id'> & Partial<GesturePointer>): GestureAction[];
}
export function createBridgeGestures(size?: () => { width: number; height: number }): BridgeGestures;
