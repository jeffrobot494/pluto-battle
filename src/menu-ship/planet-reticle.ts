import type { MapTargets } from './ship-scene.js';
import { PLUTO } from '../pluto-loop.ts';

/** Hint cadence and timings (ms). */
export const RETICLE_MIN_WAIT = 2500;
export const RETICLE_MAX_WAIT = 4500;
export const RETICLE_IN_MS = 150;
export const RETICLE_HOLD_MS = 1200;
export const RETICLE_OUT_MS = 150;

export type ReticlePhase = 'idle' | 'in' | 'hold' | 'out';
export interface ReticleFrame {
  id: string | null;
  phase: ReticlePhase;
  /** Stepped flicker opacity (0 to 1). */
  opacity: number;
  /** Plain linear fade opacity, for reduced motion. */
  smooth: number;
}

const FLICKER_IN = [0, 0.8, 0.2, 1];
const FLICKER_OUT = [1, 0.2, 0.8, 0];
const IDLE: ReticleFrame = { id: null, phase: 'idle', opacity: 0, smooth: 0 };

/**
 * Decides which planet gets a hint and when. DOM-free: inject `random` and feed it the clock.
 * Pass `active=false` (paused, table moving) or no eligible ids to hide and restart the wait.
 */
export class ReticleScheduler {
  private nextAt: number | null = null;
  private shownId: string | null = null;
  private shownAt = 0;
  private lastId: string | null = null;

  private readonly random: () => number;

  constructor(random: () => number = Math.random) {
    this.random = random;
  }

  step(nowMs: number, eligibleIds: readonly string[], active = true): ReticleFrame {
    const ids = eligibleIds.filter((id) => id !== PLUTO);
    if (!active || ids.length === 0) {
      this.nextAt = null;
      this.shownId = null;
      return IDLE;
    }
    if (this.shownId !== null && !ids.includes(this.shownId)) {
      this.shownId = null;
      this.nextAt = nowMs + this.wait();
    }
    if (this.shownId === null) {
      if (this.nextAt === null) this.nextAt = nowMs + this.wait();
      if (nowMs < this.nextAt) return IDLE;
      const pool = ids.length > 1 ? ids.filter((id) => id !== this.lastId) : ids;
      const id = pool[Math.min(pool.length - 1, Math.floor(this.random() * pool.length))]!;
      this.shownId = id;
      this.lastId = id;
      this.shownAt = nowMs;
      this.nextAt = null;
    }
    const t = nowMs - this.shownAt;
    if (t < RETICLE_IN_MS) {
      const f = t / RETICLE_IN_MS;
      return { id: this.shownId, phase: 'in', opacity: FLICKER_IN[Math.min(3, Math.floor(f * 4))]!, smooth: f };
    }
    if (t < RETICLE_IN_MS + RETICLE_HOLD_MS) return { id: this.shownId, phase: 'hold', opacity: 1, smooth: 1 };
    const o = t - RETICLE_IN_MS - RETICLE_HOLD_MS;
    if (o < RETICLE_OUT_MS) {
      const f = o / RETICLE_OUT_MS;
      return { id: this.shownId, phase: 'out', opacity: FLICKER_OUT[Math.min(3, Math.floor(f * 4))]!, smooth: 1 - f };
    }
    this.shownId = null;
    this.nextAt = nowMs + this.wait();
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
  update(targets: MapTargets): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function createPlanetReticle(
  host: HTMLElement,
  options: { random?: () => number; now?: () => number } = {},
): PlanetReticle {
  const now = options.now ?? (() => performance.now());
  const scheduler = new ReticleScheduler(options.random ?? Math.random);
  const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let paused = false;

  const element = document.createElement('div');
  element.className = 'planet-reticle';
  element.setAttribute('aria-hidden', 'true');
  element.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
  const box = document.createElement('div');
  box.className = 'planet-reticle-box';
  for (const corner of ['tl', 'tr', 'bl', 'br']) {
    const c = document.createElement('span');
    c.className = `planet-reticle-corner planet-reticle-${corner}`;
    box.appendChild(c);
  }
  const label = document.createElementNS(SVG_NS, 'svg');
  label.setAttribute('class', 'planet-reticle-label');
  label.setAttribute('height', '8');
  const path = document.createElementNS(SVG_NS, 'path');
  label.appendChild(path);
  box.appendChild(label);
  element.appendChild(box);
  box.style.opacity = '0';
  host.appendChild(element);

  let labelId: string | null = null;

  function update(targets: MapTargets): void {
    const bodies = targets.list.filter((t) => t.kind === 'body' && t.id !== PLUTO && t.visible);
    const frame = scheduler.step(now(), bodies.map((t) => t.id), !paused && !targets.moving);
    const target = frame.id === null ? undefined : bodies.find((t) => t.id === frame.id);
    if (!target || frame.phase === 'idle') {
      box.style.opacity = '0';
      return;
    }
    const side = Math.round(1.5 * Math.max(8, target.radius - 16));
    if (labelId !== target.id) {
      labelId = target.id;
      const sq = squigglePath(target.id);
      path.setAttribute('d', sq.d);
      label.setAttribute('width', String(sq.width));
      label.setAttribute('viewBox', `0 0 ${sq.width} 8`);
      label.style.marginLeft = `${-sq.width / 2}px`;
    }
    box.style.width = box.style.height = `${side}px`;
    box.style.transform = `translate(${target.x - side / 2}px, ${target.y - side / 2}px)`;
    box.style.opacity = String(reduced?.matches ? frame.smooth : frame.opacity);
  }

  return {
    element,
    update,
    setPaused(value: boolean) {
      paused = value;
      if (value) box.style.opacity = '0';
    },
    dispose() {
      element.remove();
    },
  };
}
