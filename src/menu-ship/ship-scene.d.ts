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
/** A pickable body or site on screen (CSS px inside the scene element). */
export interface MapTarget { kind: 'body' | 'site'; id: string; x: number; y: number; labelX: number; labelY: number; depth: number; radius: number; visible: boolean }
/** `x`/`y`: the tap in client px (so a presenter can map a tap on one of its own labels to that label). */
export interface MapSelection { kind: 'body' | 'site' | null; id: string | null; token: number | undefined; x: number; y: number }
/** A menu workstation's screen on screen (CSS px inside the scene element); hidden while a close-up is on. */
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
  enterCommand(): boolean;
  leaveCommand(): boolean;
  preloadCommand(): Promise<void>;
  readonly inCommand: boolean;
  readonly moving: boolean;
  readonly travelling: boolean;
  on(name: 'arrived' | 'left', listener: () => void): () => void;
  /** A tap on the table: the body or site under it (enlarged pick areas), or nothing. Drags and pinches never select. */
  on(name: 'select', listener: (selection: MapSelection) => void): () => void;
  /** Every drawn frame while in C&C: where each pickable thing is, for labels and accessible buttons. */
  on(name: 'targets', listener: (targets: MapTargets) => void): () => void;
  /** After a drag ends: the globe's orientation, to remember per planet. */
  on(name: 'pose', listener: (pose: GlobePose | undefined) => void): () => void;
  /** A tap on a menu workstation (the room camera only, never during a close-up). */
  on(name: 'station', listener: (id: StationId) => void): () => void;
  setMap(view: MapView): void;
  /** Slowly circle the map while on (the clear table); a drag, close-up, settle or jump pauses it. */
  idleOrbit(on: boolean): void;
  focusSite(id: string): void;
  setWorld(world: ExteriorWorld): void;
  /**
   * Travel: ease back to the forward view (out of any close-up), then the jump plays outside the ship, through the
   * windows: a vortex opens ahead, the ship runs down the wormhole and comes out of a white-out at the new world.
   * `onPeak` runs at the white-out's peak, while the view is fully covered (the world outside is swapped then too); if it
   * returns a promise the jump holds there until it settles. `onPunch` runs as the view starts to stretch toward the white-out. `onBurst` runs as the ship comes out the other side.
   * Resolves true once done, false if another jump replaced it or the scene was disposed. Reduced motion: a short fade.
   */
  jump(world: ExteriorWorld, options?: { quick?: boolean; /** keep the camera (and any close-up) where it is */ stay?: boolean; onPeak?: () => void | Promise<unknown>; onPunch?: () => void; onBurst?: () => void }): Promise<boolean>;
  /** Close-up on a system-map planet (top half in portrait, left half in landscape), or back to the room (null). */
  focusBody(id: string | null, options?: { seconds?: number }): Promise<boolean>;
  /** Close-up on the globe, framed like a planet close-up (`seconds: 0` snaps, e.g. under the jump vortex). */
  focusGlobe(options?: { seconds?: number }): Promise<boolean>;
  setLensArea(fn: (() => { left: number; top: number; right: number; bottom: number } | null) | null): void;
  /** Close-up on a workstation's screen, or back to the room (null). */
  focusStation(id: StationId | null, options?: { seconds?: number }): Promise<boolean>;
  /** What the close-up lens is on, if anything. */
  readonly focus: { kind: 'body' | 'globe' | 'station'; id: string } | null;
  faceForward(seconds?: number): Promise<boolean>;
  setActive(on: boolean): void;
  dispose(): void;
}
export function createShipScene(screen: HTMLElement): ShipScene;
export function preloadShipModel(key: 'mothership-v6' | 'command-control-interior', onProgress?: (event: ProgressEvent) => void): Promise<unknown>;
