/** Types for ship-scene.js (ported from the prototype as plain JS). */

/** A planet's editor colours (content.ts PlanetAppearance). */
export interface WorldAppearance { ground: string; rock: string; sky: string }
/** What the windows show: Pluto, or a campaign planet in its colours. */
export interface ExteriorWorld { id: string; appearance?: WorldAppearance }

/** Status shapes on the table: each has its own ring (home hexagon, solid, half, gold with a crown, dashed). */
export type MapBodyStatus = 'home' | 'available' | 'in-progress' | 'captured' | 'locked' | 'unavailable' | 'uncharted';
export interface MapBody { id: string; kind: 'home' | 'planet' | 'uncharted'; label: string; status: MapBodyStatus; appearance?: WorldAppearance }
export interface MapSite { id: string; label: string; status: 'ready' | 'won'; lat: number; lon: number }
export interface GlobePose { yaw: number; pitch: number }
/**
 * Immutable view data for the hologram table. `token` identifies this view: picks report it, so a pick made against an
 * older view (an earlier route or catalog) can be ignored. Replace the object to change anything.
 */
export interface MapView {
  token: number;
  mode: 'system' | 'globe';
  /** Where the ship is (`pluto` or a campaign id): the ship marker follows it. */
  location: string;
  bodies: readonly MapBody[];
  /** The planet shown as a globe in `globe` mode, its sites and a remembered orientation. */
  globe?: { id: string; appearance?: WorldAppearance; sites: readonly MapSite[]; pose?: GlobePose };
  selectedId?: string;
}
/** A pickable body or site on screen (CSS px inside the scene element): `radius` to touch it, `drawn` as drawn. */
export interface MapTarget { kind: 'body' | 'site'; id: string; x: number; y: number; labelX: number; labelY: number; depth: number; radius: number; drawn: number; visible: boolean }
/** `x`/`y`: the tap in client px (so a presenter can map a tap on one of its own labels to that label). */
export interface MapSelection { kind: 'body' | 'site' | null; id: string | null; token: number | undefined; x: number; y: number }
/** A menu workstation's screen on screen (CSS px inside the scene element). */
export interface StationTarget {
  id: StationId; x: number; y: number; visible: boolean;
  /** 0 on screen; -1 / 1 off screen to the left / right (`angle`: radians from straight ahead, + right). */
  side: -1 | 0 | 1; angle: number;
}
export interface MapTargets { list: MapTarget[]; stations: StationTarget[]; token: number | undefined; moving: boolean }

/** The workstations that are menus. */
export type { StationId } from './station-screens.js';
import type { StationId } from './station-screens.js';

export interface ShipScene {
  readonly ready: Promise<void>;
  readonly shown: Promise<void>;
  /** Start: the dive in through the window, ending in the player's eyes at the spawn. */
  enterCommand(): boolean;
  /** Back: the player walks to the spawn, then the dive plays in reverse ('left' once outside). */
  leaveCommand(): boolean;
  preloadCommand(): Promise<void>;
  readonly inCommand: boolean;
  readonly moving: boolean;
  readonly travelling: boolean;
  on(name: 'arrived' | 'left', listener: () => void): () => void;
  /**
   * A tap on the table: the body or site under it (enlarged pick areas), or nothing. Drags and pinches never select.
   * Out of control (setControl(false)) only a globe site is picked.
   */
  on(name: 'select', listener: (selection: MapSelection) => void): () => void;
  /** Every drawn frame while in C&C: where each pickable thing is, for labels and accessible buttons. */
  on(name: 'targets', listener: (targets: MapTargets) => void): () => void;
  /** After a drag ends: the globe's orientation, to remember per planet. */
  on(name: 'pose', listener: (pose: GlobePose | undefined) => void): () => void;
  /** A tap on a menu workstation (only while the player has control). */
  on(name: 'station', listener: (id: StationId) => void): () => void;
  setMap(view: MapView): void;
  /**
   * Whether the player walks and looks (the clear table). Off: look, walk and taps on planets and stations are ignored
   * (a globe site can still be tapped, and a drag that starts on the globe turns it), and any walking still easing out
   * stops. A finger already down when control changes does nothing until it lifts.
   */
  setControl(on: boolean): void;
  /** Walk the player to a workstation and turn him to its screen (reduced motion: a cut). True on arrival, false if interrupted. */
  walkToStation(id: StationId): Promise<boolean>;
  focusSite(id: string): void;
  setWorld(world: ExteriorWorld): void;
  /**
   * Travel, from wherever the player stands and looks: a vortex opens ahead of the camera, the ship runs down the
   * wormhole and comes out of a white-out at the new world.
   * `onPeak` runs at the white-out's peak, while the view is fully covered (the world outside is swapped then too); if it
   * returns a promise the jump holds there until it settles. `onPunch` runs as the view starts to stretch toward the white-out. `onBurst` runs as the ship comes out the other side.
   * Resolves true once done, false if another jump replaced it or the scene was disposed. Reduced motion: a short fade.
   */
  jump(world: ExteriorWorld, options?: { quick?: boolean; onPeak?: () => void | Promise<unknown>; onPunch?: () => void; onBurst?: () => void }): Promise<boolean>;
  setActive(on: boolean): void;
  dispose(): void;
}
export function createShipScene(screen: HTMLElement): ShipScene;
export function preloadShipModel(key: 'mothership-v6' | 'command-control-interior', onProgress?: (event: ProgressEvent) => void): Promise<unknown>;
