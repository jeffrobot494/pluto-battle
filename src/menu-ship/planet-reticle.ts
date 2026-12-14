import type { MapTargets } from './ship-scene.js';

/** Hint cadence and timings (ms). */
export const RETICLE_MIN_WAIT = 350;
export const RETICLE_MAX_WAIT = 950;
export const RETICLE_IN_MS = 150;
export const RETICLE_HOLD_MS = 2800;
export const RETICLE_OUT_MS = 150;

export type ReticlePhase = 'idle' | 'in' | 'hold' | 'out';
export interface ReticleFrame {
  phase: ReticlePhase;
  /** Stepped flicker opacity (0 to 1). */
  opacity: number;
  /** Plain linear fade opacity, for reduced motion. */
  smooth: number;
}

const FLICKER_IN = [0, 0.8, 0.2, 1];
const FLICKER_OUT = [1, 0.2, 0.8, 0];
const IDLE: ReticleFrame = { phase: 'idle', opacity: 0, smooth: 0 };
const HOLD: ReticleFrame = { phase: 'hold', opacity: 1, smooth: 1 };

/** One planet's independent flicker cycle, driven by the render clock. */
export class ReticleScheduler {
  private startsAt: number | undefined;
  private readonly random: () => number;

  constructor(random: () => number = Math.random) {
    this.random = random;
  }

  reset(): void {
    this.startsAt = undefined;
  }

  step(nowMs: number): ReticleFrame {
    this.startsAt ??= nowMs + this.wait();
    const t = nowMs - this.startsAt;
    if (t < 0) return IDLE;
    if (t < RETICLE_IN_MS) {
      const f = t / RETICLE_IN_MS;
      return { phase: 'in', opacity: FLICKER_IN[Math.min(3, Math.floor(f * 4))]!, smooth: f };
    }
    if (t < RETICLE_IN_MS + RETICLE_HOLD_MS) return HOLD;
    const o = t - RETICLE_IN_MS - RETICLE_HOLD_MS;
    if (o < RETICLE_OUT_MS) {
      const f = o / RETICLE_OUT_MS;
      return { phase: 'out', opacity: FLICKER_OUT[Math.min(3, Math.floor(f * 4))]!, smooth: 1 - f };
    }
    this.startsAt = nowMs + this.wait();
    return IDLE;
  }

  private wait(): number {
    return RETICLE_MIN_WAIT + this.random() * (RETICLE_MAX_WAIT - RETICLE_MIN_WAIT);
  }
}

/** FNV-1a string hash. */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** SVG path data for an unreadable squiggle label, the same for the same id. Box is `width` x 8. */
export function squigglePath(id: string): { d: string; width: number } {
  const rnd = mulberry32(hashString(id));
  const count = 6 + Math.floor(rnd() * 5);
  const cell = 6;
  const width = count * cell;
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = '';
  for (let g = 0; g < count; g++) {
    const x0 = g * cell + 0.5;
    const points = 2 + Math.floor(rnd() * 3);
    for (let p = 0; p < points; p++) {
      const x = x0 + rnd() * (cell - 2.5);
      const y = 0.5 + rnd() * 7;
      d += `${p === 0 ? 'M' : 'L'}${f(x)} ${f(y)}`;
    }
  }
  return { d, width };
}

export interface PlanetReticle {
  element: HTMLElement;
  setPlanets(ids: readonly string[]): void;
  update(targets: MapTargets): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createBox(id: string): HTMLDivElement {
  const box = document.createElement('div');
  box.className = 'planet-reticle-box';
  box.dataset.planetId = id;
  for (const corner of ['tl', 'tr', 'bl', 'br']) {
    const c = document.createElement('span');
    c.className = `planet-reticle-corner planet-reticle-${corner}`;
    box.appendChild(c);
  }
  const label = document.createElementNS(SVG_NS, 'svg');
  label.setAttribute('class', 'planet-reticle-label');
  label.setAttribute('height', '8');
  const path = document.createElementNS(SVG_NS, 'path');
  const { d, width } = squigglePath(id);
  path.setAttribute('d', d);
  label.setAttribute('width', String(width));
  label.setAttribute('viewBox', `0 0 ${width} 8`);
  label.style.marginLeft = `${-width / 2}px`;
  label.appendChild(path);
  box.appendChild(label);
  return box;
}

export function createPlanetReticle(
  host: HTMLElement,
  options: { random?: () => number; now?: () => number } = {},
): PlanetReticle {
  const now = options.now ?? (() => performance.now());
  const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const planets = new Map<string, { box: HTMLDivElement; scheduler: ReticleScheduler }>();
  let paused = false;

  const element = document.createElement('div');
  element.className = 'planet-reticle';
  element.setAttribute('aria-hidden', 'true');
  element.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
  host.appendChild(element);

  function hide(): void {
    element.hidden = true;
    for (const { scheduler } of planets.values()) scheduler.reset();
  }

  function update(targets: MapTargets): void {
    if (paused || targets.moving) {
      hide();
      return;
    }
    const time = now();
    for (const [id, { box, scheduler }] of planets) {
      const frame = scheduler.step(time);
      const target = targets.list.find(t => t.kind === 'body' && t.id === id && t.visible);
      const opacity = reduced?.matches ? frame.smooth : frame.opacity;
      box.style.opacity = String(target ? opacity : 0);
      if (!target || opacity === 0) continue;
      const side = Math.round(1.5 * Math.max(8, target.radius - 16));
      box.style.width = box.style.height = `${side}px`;
      box.style.transform = `translate(${target.x - side / 2}px, ${target.y - side / 2}px)`;
    }
    element.hidden = false;
  }

  return {
    element,
    setPlanets(ids) {
      for (const [id, { box }] of planets) {
        if (ids.includes(id)) continue;
        box.remove();
        planets.delete(id);
      }
      for (const id of ids) {
        if (planets.has(id)) continue;
        const box = createBox(id);
        element.appendChild(box);
        planets.set(id, { box, scheduler: new ReticleScheduler(options.random) });
      }
    },
    update,
    setPaused(value: boolean) {
      paused = value;
      if (value) hide();
    },
    dispose() {
      element.remove();
    },
  };
}
