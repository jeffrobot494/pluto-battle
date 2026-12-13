/**
 * One-time hints. Add a hint with one entry in HINTS (plus, for an event dismissal, one `hints.notify(...)` call where
 * that event happens). Screens report themselves with `hints.screenShown` / `hints.screenHidden`; the overlay
 * (src/hint-overlay.ts) draws whichever hint the manager picks. No DOM here, so tests can drive the manager directly.
 */
import { readSetting, writeSetting } from './settings-store.ts';
import { LOOP_PRESENTATION } from './pluto-loop.ts';

/** Screens that report to the hint manager. */
/** MissionSelect: a campaign's mission list with a mission chosen, so its Simulate and Live buttons are showing. */
/** Cockpit: hatch deployment (the dropship cockpit over a live battle), once its first frame is up. */
export type HintScreen = 'MainMenu' | 'Campaign' | 'MissionSelect' | 'Deploy' | 'Cockpit';
/** Extra conditions a screen supplies when it opens. */
/** cockpitTarget: a landing X is set. cockpitSniper / cockpitRocket: that arm is in the cockpit. */
export type HintFlag = 'fewTroops' | 'cockpitTarget' | 'cockpitSniper' | 'cockpitRocket';
/** The player has "few troops" (the fewTroops flag) below this many soldiers. New players start with 100. */
export const FEW_TROOPS = 50;
export type HintFlags = Partial<Record<HintFlag, boolean>>;
/** Game events a hint can wait for; fire them with `hints.notify`. */
export type HintEvent = 'soldier_deployed' | 'cockpit_target_set' | 'cockpit_launched' | 'cockpit_sniper_selected' | 'cockpit_rocket_selected';
/**
 * What dismisses a hint:
 * - 'tapAnywhere': any tap on the screen. Only for hints that ask nothing of the player.
 * - 'tapTarget': a tap on the anchored hint's own target (shorthand for `{ tap: target }`).
 * - `{ tap: selector }`: a tap on a specific button, which need not be the one the arrow points at.
 * - a HintEvent: the player completed that action (fired with `hints.notify`).
 * A tutorial that asks for an action should use a button or an event, never 'tapAnywhere': every other tap then goes
 * through to the game without touching the hint, a tap on a disabled button does not count, and with the default seenOn
 * ('dismiss') a player who leaves the screen without doing it sees the hint again next time.
 */
export type HintDismissal = 'tapAnywhere' | 'tapTarget' | { tap: string } | HintEvent;
/** The direction the arrow points. The bubble sits on the opposite side of the target. */
export type ArrowSide = 'up' | 'down' | 'left' | 'right';

interface HintBase {
  /** Unique; also the key remembered once the hint is dismissed. */
  id: string;
  screen: HintScreen;
  /** Without a condition the hint shows on the first visit to its screen. */
  condition?: HintFlag;
  /** Level id (content/library.json): the hint shows only while that mission is open. Needs a screen that reports
   * its level (Deploy does). */
  level?: string;
  /** One or two short lines; a newline splits them. */
  text: string;
  /** When the hint counts as seen everywhere: on dismissal (default; quitting mid-hint shows it again next time), or as
   * soon as it appears (it still stays up until dismissed on this visit). */
  seenOn?: 'dismiss' | 'show';
}
export interface AnchoredHint extends HintBase {
  placement: 'anchored';
  /** CSS selector of the UI element the arrow points at. */
  target: string;
  arrowSide: ArrowSide;
  dismissOn: HintDismissal;
}
export interface CenteredHint extends HintBase {
  placement: 'centered';
  /** Pixels below (positive) or above (negative) the middle of the screen. */
  offsetY?: number;
  dismissOn: Exclude<HintDismissal, 'tapTarget'>;
}
export type Hint = AnchoredHint | CenteredHint;

export const HINTS: readonly Hint[] = [
  // Mission hints first, so they show before the general ones on the same screen.
  { id: 'cliffs_of_zenobia_rockets', screen: 'Deploy', level: '2737476619-4249550674-1239685841-1308190872', placement: 'centered',
    text: 'Those two soldiers in the south have Rocket Launchers.\nWatch out.', dismissOn: 'tapAnywhere' },
  { id: 'deploy_first_visit', screen: 'Deploy', placement: 'centered', text: 'Tap to place troops', dismissOn: 'soldier_deployed', seenOn: 'show' },
  // The sniper tile is hidden until Epsilon IV's reward unlocks it, so this waits for the first deploy screen after that.
  // It stays up until the player taps the tile itself, so a stray tap cannot skip it.
  { id: 'deploy_sniper_unlocked', screen: 'Deploy', placement: 'anchored',
    target: '.mission-equipment [data-upgrade="sniper"]', arrowSide: 'down',
    text: 'Equip your soldiers with snipers before battle', dismissOn: 'tapTarget' },
  // Dormant while Simulate is hidden (LOOP_PRESENTATION.simulate).
  ...(LOOP_PRESENTATION.simulate ? [{ id: 'mission_select_simulate', screen: 'MissionSelect', placement: 'anchored',
    target: '.ship-menu-ui [data-launch="simulate"]', arrowSide: 'down',
    text: 'Simulate this battle with no consequences.\nRetry it as often as you like.', dismissOn: 'tapAnywhere' } as const] : []),
  // Cockpit (hatch deployment): the first launch, step by step, then each new arm once. The bubbles sit clear of the
  // middle of the glazing and of LAUNCH, and take no touches.
  { id: 'cockpit_mark_target', screen: 'Cockpit', placement: 'centered', offsetY: -250,
    text: 'Tap the ground to mark a landing spot.', dismissOn: 'cockpit_target_set' },
  { id: 'cockpit_launch', screen: 'Cockpit', condition: 'cockpitTarget', placement: 'anchored', target: '.hatch-ui [data-hatch-buzzer]',
    arrowSide: 'down', text: 'Tap Launch to send one.\nHold to send more.', dismissOn: 'cockpit_launched' },
  { id: 'cockpit_sniper_arm', screen: 'Cockpit', condition: 'cockpitSniper', placement: 'anchored', target: '.hatch-arm[data-category="sniper"]',
    arrowSide: 'down', text: 'Tap the new arm to switch troops.', dismissOn: 'cockpit_sniper_selected' },
  { id: 'cockpit_rocket_arm', screen: 'Cockpit', condition: 'cockpitRocket', placement: 'anchored', target: '.hatch-arm[data-category="rocket"]',
    arrowSide: 'down', text: 'Tap the new arm to switch troops.', dismissOn: 'cockpit_rocket_selected' },
  { id: 'mission_select_live', screen: 'MissionSelect', placement: 'anchored',
    target: '.ship-menu-ui [data-launch="live"]', arrowSide: 'down',
    text: 'Deploy to fight this battle.\nTroops lost in battle stay dead.', dismissOn: 'tapAnywhere' },
  { id: 'main_menu_few_troops', screen: 'MainMenu', condition: 'fewTroops', placement: 'anchored',
    target: '.ship-menu-ui .ship-main-menu [data-go="settings"]', arrowSide: 'down',
    text: 'Running low on troops?\nYou can reset your profile in Settings.', dismissOn: 'tapTarget' },
];

/** How a tap can dismiss `hint`: on any tap ('anywhere'), on a tap on an element matching a selector, or not at all
 * (it waits for an event). */
export function tapDismissal(hint: Hint): 'anywhere' | { selector: string } | undefined {
  const on = hint.dismissOn;
  if (on === 'tapAnywhere') return 'anywhere';
  if (on === 'tapTarget') return hint.placement === 'anchored' ? { selector: hint.target } : undefined;
  if (typeof on === 'object') return { selector: on.tap };
  return undefined;
}

/** What the manager needs from the screen: drawing, target checks and a clock. The DOM version is hint-overlay.ts. */
export interface HintOverlay {
  /** Show `hint`; call `dismiss` when it is tapped as its `tapDismissal` says. */
  show(hint: Hint, dismiss: () => void): void;
  hide(): void;
  /** Whether an anchored hint's target is present, visible and on screen. */
  targetVisible(selector: string): boolean;
}

export const HINTS_SEEN_KEY = 'pluto-battle-hints-seen-v1';
/** How often a hint waiting for a screen transition checks again. */
const RETRY_MS = 100;

export class HintManager {
  private overlay?: HintOverlay;
  private screen?: HintScreen;
  private flags: HintFlags = {};
  private level?: string;
  private visible?: Hint;
  private timer?: ReturnType<typeof setTimeout>;
  private blockers = new Set<() => boolean>();
  private readonly list: readonly Hint[];
  private readonly schedule: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly cancel: (timer: ReturnType<typeof setTimeout>) => void;

  constructor(list: readonly Hint[] = HINTS, schedule = (run: () => void, ms: number) => setTimeout(run, ms),
    cancel = (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer)) {
    this.list = list; this.schedule = schedule; this.cancel = cancel;
  }

  /** Attach the drawing layer; returns a detach function. Without one, hints are tracked but never shown. */
  attach(overlay: HintOverlay) {
    this.overlay = overlay; this.tryShow();
    return () => { if (this.overlay === overlay) { this.hideVisible(); this.overlay = undefined; } };
  }
  /** While any blocker returns true (a fade or cover is still moving), hints wait. Returns a remover. */
  addBlocker(blocked: () => boolean) {
    this.blockers.add(blocked);
    return () => { this.blockers.delete(blocked); };
  }

  /** Each screen calls this once it has opened, with the open mission's level id if it has one. Shows the first
   * ready, unseen hint for it. */
  screenShown(screen: HintScreen, flags: HintFlags = {}, level?: string) {
    if (this.screen !== screen || this.level !== level) this.hideVisible();
    this.screen = screen; this.flags = flags; this.level = level;
    this.tryShow();
  }
  /** The screen closed: hide its hint without marking it seen. */
  screenHidden(screen: HintScreen) {
    if (this.screen !== screen) return;
    this.screen = undefined; this.hideVisible();
  }
  /** Something happened in the game; a visible hint waiting for it is dismissed. */
  notify(event: HintEvent) {
    if (this.visible?.dismissOn === event) this.dismiss(this.visible);
  }

  seen(): Set<string> {
    try {
      const value: unknown = JSON.parse(readSetting(HINTS_SEEN_KEY) ?? '[]');
      return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);
    } catch { return new Set(); }
  }
  /** Debug: forget every seen hint, then show the current screen's first hint again. */
  reset() {
    writeSetting(HINTS_SEEN_KEY, '[]');
    this.hideVisible(); this.tryShow();
  }
  get current() { return this.visible; }

  private ready(hint: Hint, seen: Set<string>) {
    return hint.screen === this.screen && !seen.has(hint.id) && (!hint.condition || this.flags[hint.condition] === true)
      && (!hint.level || hint.level === this.level);
  }
  private tryShow() {
    if (this.timer !== undefined) { this.cancel(this.timer); this.timer = undefined; }
    const overlay = this.overlay;
    if (!overlay || !this.screen || this.visible) return;
    const seen = this.seen();
    if (!this.list.some(hint => this.ready(hint, seen))) return;
    if ([...this.blockers].some(blocked => blocked())) { this.timer = this.schedule(() => { this.timer = undefined; this.tryShow(); }, RETRY_MS); return; }
    // An anchored hint whose target is missing or off screen waits for the next visit.
    const hint = this.list.find(hint => this.ready(hint, seen) && (hint.placement === 'centered' || overlay.targetVisible(hint.target)));
    if (!hint) return;
    this.visible = hint;
    if (hint.seenOn === 'show') this.markSeen(hint);
    overlay.show(hint, () => { if (this.visible === hint) this.dismiss(hint); });
  }
  private hideVisible() {
    if (this.timer !== undefined) { this.cancel(this.timer); this.timer = undefined; }
    if (!this.visible) return;
    this.visible = undefined; this.overlay?.hide();
  }
  private markSeen(hint: Hint) {
    const seen = this.seen(); seen.add(hint.id);
    writeSetting(HINTS_SEEN_KEY, JSON.stringify([...seen]));
  }
  /** Seen on dismissal; a hint with seenOn 'show' was already marked when it appeared. */
  private dismiss(hint: Hint) {
    this.markSeen(hint);
    this.hideVisible();
    this.tryShow(); // the next hint for this screen, if one is ready
  }
}

/** The game's one hint manager. */
export const hints = new HintManager();
