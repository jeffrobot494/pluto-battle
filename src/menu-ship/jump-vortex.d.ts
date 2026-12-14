/** Types for jump-vortex.js: the menu command room's hyperspace-jump post-processing pass. */
import type { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export interface JumpStages { warpIn: number; hold: number; warpOut: number }
export interface VortexLevels {
  /** 0..1 growth of the vortex disc (1 = past the farthest screen corner). */
  open: number;
  /** 0..1 opacity of the full-screen cover; exactly 1 from 0.9 × warpIn through warpIn + hold. */
  covered: number;
  /** 0..1 progress of the exit burst. */
  burst: number;
  /** 0..1 lightning strength (always 0 when reduced). */
  bolts: number;
}
export interface JumpVortexState {
  active: boolean;
  /** Seconds since the jump timeline started; may be frozen at the peak while held. */
  t: number;
  stages: JumpStages;
  /** Free-running seconds for animation. */
  time: number;
  /** Vortex centre in uv 0..1, y up. */
  center: { x: number; y: number };
  /** Width / height. */
  aspect: number;
  reduced: boolean;
}
export interface JumpVortex {
  pass: ShaderPass;
  update(state: JumpVortexState): void;
  dispose(): void;
}
export function createJumpVortex(): JumpVortex;
export function vortexLevels(t: number, stages: JumpStages, reduced: boolean): VortexLevels;
