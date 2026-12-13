/** Types for ship-scene.js (ported from the prototype as plain JS). */

/** A planet's editor colours (content.ts PlanetAppearance). */
export interface WorldAppearance { ground: string; rock: string; sky: string }
/** What the windows show: Pluto, or a campaign planet in its colours. */
export interface ExteriorWorld { id: string; appearance?: WorldAppearance }

/** Status shapes on the table: each has its own ring (home hexagon, solid, half, gold with a crown, dashed). */
export type MapBodyStatus = 'home' | 'available' | 'in-progress' | 'captured' | 'locked' | 'unavailable';
export interface MapBody { id: string; kind: 'home' | 'planet'; label: string; status: MapBodyStatus; appearance?: WorldAppearance }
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
export interface MapTargets { list: MapTarget[]; token: number | undefined; moving: boolean }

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
  setMap(view: MapView): void;
  focusSite(id: string): void;
  setWorld(world: ExteriorWorld): void;
  /**
   * Travel: face the windows, charge the gate, warp, swap the world at the peak (then `onPeak`), settle. Resolves true
   * once settled, false if another jump replaced it or the scene was disposed. Reduced motion: a short fade only.
   */
  jump(world: ExteriorWorld, options?: { quick?: boolean; onPeak?: () => void }): Promise<boolean>;
  faceForward(seconds?: number): Promise<boolean>;
  setActive(on: boolean): void;
  dispose(): void;
}
export function createShipScene(screen: HTMLElement): ShipScene;
export function preloadShipModel(key: 'mothership-v6' | 'command-control-interior', onProgress?: (event: ProgressEvent) => void): Promise<unknown>;
