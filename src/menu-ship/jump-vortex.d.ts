/** Types for jump-vortex.js: the menu command room's hyperspace jump, seen outside the ship through the windows. */
import type * as THREE from 'three';
import type { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/** Seconds per stage; the peak (full white-out) is at open + tunnel + punch. */
export interface JumpStages { open: number; tunnel: number; punch: number; out: number }
export const JUMP_STAGES: { normal: JumpStages; quick: JumpStages; reduced: JumpStages };
export function jumpPeak(stages: JumpStages): number;
export function jumpEnd(stages: JumpStages): number;
export interface JumpLevels {
  /** 0..1 radius of the vortex disc ahead (1 fills the view). */
  mouth: number;
  /** 0..1 opacity of the disc. */
  mouthFade: number;
  /** 0..1 opacity of the wormhole shell round the ship. */
  tunnel: number;
  /** Streak speed, 1 and up. */
  speed: number;
  /** 0..1 lightning strength (0 when reduced). */
  bolts: number;
  /** 0..1 white-out (a dark fade when reduced); exactly 1 at the peak. */
  flash: number;
  /** 0..1 radial stretch of the view. */
  stretch: number;
  /** Degrees added to the lens. */
  fov: number;
  /** 0..1 camera jolt. */
  shake: number;
  /** 0..1 progress of the exit shock ring; 0 when there is none. */
  ring: number;
  /** 0..1 the vortex's light on the room. */
  glow: number;
  /** 0..1 progress after the peak. */
  exit: number;
}
export function jumpLevels(t: number, stages: JumpStages, reduced: boolean): JumpLevels;
export interface JumpVortexState { active: boolean; levels: JumpLevels; time: number; aspect: number; reduced: boolean }
export interface JumpVortex {
  group: THREE.Group;
  pass: ShaderPass;
  place(camera: THREE.PerspectiveCamera): void;
  update(state: JumpVortexState): void;
  readonly flicker: number;
  dispose(): void;
}
export function createJumpVortex(): JumpVortex;
