import { CREDITS_ICON, iconSvg } from './ui-icons.ts';

/**
 * The player's credit total in the mission HUD: a credit icon and a number, beside the troop count (the deploy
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
    this.element.innerHTML = `${iconSvg(CREDITS_ICON)}<strong data-credit-amount></strong><span class="mission-credits-unit"> credits</span>`;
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
