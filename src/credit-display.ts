import { creditSymbolSvg } from './ui-icons.ts';

/**
 * The player's credit total in the mission HUD: a number followed by the credit symbol, beside the troop count (the deploy
 * screen's "Soldiers remaining" pill, then the battle's Plutonians count). mission-battle.ts owns one and calls
 * `set` from its HUD update with the credits the player can spend.
 *
 * Feedback hooks for spending (floating "-N" text, purchase sounds, a flash on the total) belong here:
 * - `onChange(next, previous)` runs after every change of the shown total (not on the first `set`);
 * - `flash()` restarts the `[data-flash]` attribute on the element, for a one-shot CSS animation;
 * - `element` / `amount` are the anchors for anything drawn next to the total.
 */
export class CreditDisplay {
  readonly element: HTMLElement;
  /** The number itself; float effects can anchor to it. */
  readonly amount: HTMLElement;
  onChange?: (next: number, previous: number) => void;
  private shown: number | undefined;

  constructor() {
    this.element = document.createElement('span');
    this.element.className = 'mission-credits';
    this.element.dataset.credits = '';
    this.element.innerHTML = `<strong data-credit-amount></strong>${creditSymbolSvg()}<span class="mission-credits-unit"> credits</span>`;
    this.amount = this.element.querySelector('strong')!;
  }

  /** The total on screen, or undefined before the first `set`. */
  get value() { return this.shown; }

  /** Shows `credits`; returns the change from the previous total (0 the first time or when it is unchanged). */
  set(credits: number) {
    const previous = this.shown;
    if (previous === credits) return 0;
    this.shown = credits;
    this.amount.textContent = credits.toLocaleString();
    this.element.title = `${credits.toLocaleString()} credits`;
    if (previous === undefined) return 0;
    this.onChange?.(credits, previous);
    return credits - previous;
  }

  /** Restarts a one-shot `[data-flash]` CSS animation on the total. */
  flash() {
    this.element.removeAttribute('data-flash'); void this.element.offsetWidth; this.element.setAttribute('data-flash', '');
    this.element.addEventListener('animationend', () => this.element.removeAttribute('data-flash'), { once: true });
  }

  /** Moves the display to the end of `parent` (the deploy pill, then the battle counts). */
  mount(parent: Element) { if (this.element.parentElement !== parent) parent.append(this.element); }
}

type ScreenPoint = { x: number; y: number };
/**
 * Floating credit text ("-30", "+30") that rises and fades over the battlefield: above a soldier (a world point,
 * re-projected every frame so it follows the camera) or beside an element such as the credit total.
 */
export class CreditFloats {
  private readonly layer: HTMLElement;
  private readonly items = new Set<{ element: HTMLElement; point: { x: number; y: number; z: number } }>();

  constructor(host: HTMLElement) {
    this.layer = document.createElement('div');
    this.layer.className = 'credit-floats';
    this.layer.setAttribute('aria-hidden', 'true');
    host.append(this.layer);
  }

  private add(amount: number, place: (element: HTMLElement) => void) {
    const element = document.createElement('span');
    element.className = 'credit-float';
    element.dataset.tone = amount < 0 ? 'spend' : 'gain';
    element.textContent = `${amount < 0 ? '−' : '+'}${Math.abs(amount).toLocaleString()}`;
    place(element);
    this.layer.append(element);
    element.addEventListener('animationend', () => element.remove(), { once: true });
    // Without animations (reduced motion, hidden tab) the text still goes away.
    setTimeout(() => element.remove(), 2500);
    return element;
  }
  /** A change shown above a world point; `project` places it each frame (see `frame`). */
  atWorld(amount: number, point: { x: number; y: number; z: number }, project: (x: number, y: number, z: number) => ScreenPoint | null, delay = 0) {
    const item = { element: this.add(amount, element => { element.style.animationDelay = `${delay}ms`; }), point };
    this.items.add(item);
    item.element.addEventListener('animationend', () => this.items.delete(item), { once: true });
    setTimeout(() => this.items.delete(item), 2500);
    this.place(item, project);
  }
  /** A change shown just below `anchor` (screen-fixed). */
  below(amount: number, anchor: Element) {
    const box = anchor.getBoundingClientRect(), origin = this.layer.getBoundingClientRect();
    this.add(amount, element => { element.classList.add('fixed'); element.style.left = `${box.left + box.width / 2 - origin.left}px`; element.style.top = `${box.bottom - origin.top + 18}px`; });
  }
  /** Keeps world-anchored text over its point as the camera moves. */
  frame(project: (x: number, y: number, z: number) => ScreenPoint | null) {
    for (const item of this.items) this.place(item, project);
  }
  private place(item: { element: HTMLElement; point: { x: number; y: number; z: number } }, project: (x: number, y: number, z: number) => ScreenPoint | null) {
    const screen = project(item.point.x, item.point.y + 2.2, item.point.z);
    item.element.hidden = !screen;
    if (screen) { item.element.style.left = `${screen.x}px`; item.element.style.top = `${screen.y}px`; }
  }
  dispose() { this.layer.remove(); this.items.clear(); }
}
