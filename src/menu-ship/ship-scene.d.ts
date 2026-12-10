/** Types for ship-scene.js (ported from the prototype as plain JS). */
export interface ShipScene {
  readonly ready: Promise<void>;
  readonly shown: Promise<void>;
  enterCommand(): boolean;
  leaveCommand(): boolean;
  preloadCommand(): Promise<void>;
  readonly inCommand: boolean;
  readonly moving: boolean;
  on(name: 'arrived' | 'left', listener: () => void): () => void;
  setActive(on: boolean): void;
  dispose(): void;
}
export function createShipScene(screen: HTMLElement): ShipScene;
export function preloadShipModel(key: 'mothership-v6' | 'command-control-interior', onProgress?: (event: ProgressEvent) => void): Promise<unknown>;
