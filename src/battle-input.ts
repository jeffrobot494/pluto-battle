import { HOLD_DELAY_MS } from './upgrades.ts';

export interface GroundPoint { x: number; y: number; z: number }

export interface BattleInputHandlers {
  /** Ground under a screen point, or null off the battlefield. */
  pick(clientX: number, clientY: number): GroundPoint | null;
  /** A quick press and release without dragging. */
  tap(clientX: number, clientY: number): void;
  /** Whether a still press should start a hold instead of waiting for a tap. */
  canHold?(): boolean;
  /** While a draft circle is active, pinching or scrolling resizes it instead of zooming the camera. */
  scale?: { active(): boolean; resize(factor: number): void };
  /** A still press became a hold on this ground point. */
  holdStart(point: GroundPoint): void;
  /** The hold ended: `commit` is true on release, false when canceled. */
  holdEnd(commit: boolean): void;
  /** Mouse hover with no buttons pressed; null when the pointer leaves or presses. */
  hover(clientX: number, clientY: number): void;
  hoverEnd(): void;
  /** Camera panning is locked while a hold is active so finger drift does not scroll the map. */
  lockPan(locked: boolean): void;
}

/** Pixels a press can drift and still count as a tap or begin a hold. */
const SLOP = 8;

/**
 * Tap and tap-and-hold gestures sharing the canvas with OrbitControls.
 * A drag before the hold begins is left to the camera. A second finger cancels the tap or hold,
 * and takes over the gesture while a draft circle is active.
 *
 * Multi-touch owns the whole gesture: once a second pointer is down, nothing taps or holds again until every pointer
 * has lifted or been cancelled, so the last finger of a pinch, twist or two-finger pan never becomes a tap. Pointers are
 * tracked at the window, so a finger lifted over another element is still forgotten. reset() (blur, menus, pause,
 * resize, a press elsewhere) drops the gesture and keeps any pointer still down from tapping when it lifts.
 */
export class BattleInput {
  private readonly events = new AbortController();
  private readonly pointers = new Set<number>();
  private readonly touches = new Map<number, { x: number; y: number }>();
  private pinching = false;
  /** Set while more than one pointer is (or was, in this gesture) down, or after a reset with pointers down; cleared once all lift. */
  private suppressed = false;
  private pinchDistance?: number;
  private gesture: { id: number; x: number; y: number; timer?: number; holding: boolean } | null = null;

  private readonly handlers: BattleInputHandlers;

  constructor(canvas: HTMLCanvasElement, handlers: BattleInputHandlers) {
    this.handlers = handlers;
    const options = { signal: this.events.signal };
    const scale = handlers.scale;
    canvas.addEventListener('pointerdown', event => {
      // A primary pointer goes down only when no other pointer of its kind is: anything still listed was lost.
      if (event.isPrimary) { this.pointers.clear(); this.suppressed = false; }
      this.pointers.add(event.pointerId);
      if (this.pointers.size > 1) this.suppressed = true;
      this.handlers.hoverEnd();
      if (scale && event.pointerType === 'touch') {
        this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (this.touches.size === 2 && scale.active()) this.pinching = true;
        this.pinchDistance = this.distance();
      }
      if (this.pointers.size > 1 || this.suppressed) { this.cancel(); return; }
      if (!event.isPrimary || event.button !== 0) return;
      this.cancel();
      const timer = this.handlers.canHold?.() === false ? undefined : window.setTimeout(() => this.beginHold(), HOLD_DELAY_MS);
      this.gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, holding: false, timer };
    }, options);
    if (scale) {
      // OrbitControls and CameraTwist still receive down/up to keep their pointer tracking in sync.
      canvas.addEventListener('pointermove', event => {
        const touch = this.touches.get(event.pointerId);
        if (!touch) return;
        touch.x = event.clientX;
        touch.y = event.clientY;
        if (!this.pinching) return;
        event.stopImmediatePropagation();
        const distance = this.distance();
        if (distance !== undefined && this.pinchDistance !== undefined) scale.resize(distance / this.pinchDistance);
        this.pinchDistance = distance;
      }, { ...options, capture: true });
      canvas.addEventListener('wheel', event => {
        if (!scale.active() || !event.deltaY) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
        scale.resize(Math.exp(-Math.max(-500, Math.min(500, pixels)) * .003));
      }, { ...options, capture: true, passive: false });
    }
    canvas.addEventListener('pointermove', event => {
      const g = this.gesture;
      if (g?.id === event.pointerId && !g.holding && Math.hypot(event.clientX - g.x, event.clientY - g.y) > SLOP) this.cancel();
      if (event.pointerType === 'mouse' && this.pointers.size === 0) this.handlers.hover(event.clientX, event.clientY);
    }, options);
    canvas.addEventListener('pointerup', event => {
      const g = this.gesture, own = g?.id === event.pointerId;
      const tap = own && !g.holding && !this.suppressed && event.button === 0 && this.pointers.size === 1 && Math.hypot(event.clientX - g.x, event.clientY - g.y) <= SLOP;
      this.releasePointer(event.pointerId);
      if (own) {
        if (g.holding) {
          const bounds = canvas.getBoundingClientRect();
          this.finish(event.clientX >= bounds.left && event.clientX <= bounds.right && event.clientY >= bounds.top && event.clientY <= bounds.bottom);
        }
        else { clearTimeout(g.timer); this.gesture = null; }
      }
      if (tap) this.handlers.tap(event.clientX, event.clientY);
    }, options);
    canvas.addEventListener('pointercancel', event => { this.releasePointer(event.pointerId); this.cancel(); }, options);
    canvas.addEventListener('lostpointercapture', event => {
      if (this.gesture?.id === event.pointerId) this.reset();
      else this.releasePointer(event.pointerId);
    }, options);
    canvas.addEventListener('pointerleave', () => this.handlers.hoverEnd(), options);
    // A pointer lifted anywhere (over a button, outside the window) is no longer down.
    for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, event => {
      if (event.target !== canvas) this.releasePointer(event.pointerId);
    }, { ...options, capture: true });
    window.addEventListener('blur', () => this.reset(), options);
  }

  get holding() { return !!this.gesture?.holding; }
  get pinchingScale() { return this.pinching && this.touches.size === 2; }

  private distance() {
    if (this.touches.size !== 2) return;
    const [a, b] = this.touches.values();
    return Math.max(8, Math.hypot(a.x - b.x, a.y - b.y));
  }
  private releasePointer(id: number) {
    this.pointers.delete(id);
    if (!this.pointers.size) this.suppressed = false;
    if (!this.touches.delete(id)) return;
    this.pinchDistance = this.distance();
    if (!this.touches.size) this.pinching = false;
  }
  private beginHold() {
    const g = this.gesture;
    if (!g || g.holding || this.handlers.canHold?.() === false) return;
    const point = this.handlers.pick(g.x, g.y);
    if (!point) { this.gesture = null; return; }
    g.holding = true; this.handlers.lockPan(true); this.handlers.holdStart(point);
  }
  private finish(commit: boolean) {
    const g = this.gesture; if (!g) return;
    clearTimeout(g.timer); this.gesture = null;
    if (g.holding) { this.handlers.lockPan(false); this.handlers.holdEnd(commit); }
  }
  /** Abandons the current gesture without triggering it. */
  cancel() { this.finish(false); }
  /** True while a multi-touch gesture (or a reset) keeps the pointers still down from tapping. */
  get multiTouch() { return this.suppressed; }
  /** Abandons the gesture; pointers still down cannot tap when they lift. */
  reset() {
    this.cancel();
    this.suppressed = this.pointers.size > 0;
    this.touches.clear();
    this.pinching = false;
    this.pinchDistance = undefined;
    this.handlers.hoverEnd();
  }
  dispose() { this.reset(); this.events.abort(); }
}
