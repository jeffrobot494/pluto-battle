import * as THREE from 'three';
import './hatch-deploy.css';
import { CONFIG, WEAPON_ID } from './config.ts';
import type { GroundPoint } from './battle-input.ts';
import { armSpec, type ArmVariant } from './cockpit-arms.ts';
import type { DeployCategory } from './deploy-categories.ts';
import { landingNodes, type PreparedMission } from './mission.ts';
import type { MissionAttempt } from './mission-attempt.ts';
import { jumpFlight } from './hatch-jumps.ts';
import { HatchScene } from './hatch-scene.ts';
import { armStatus, landingSpot, streamTotal, targetIssue, type LandingGround } from './hatch-targeting.ts';
import type { BattleRenderer } from './renderer.ts';
import type { BattleSimulation } from './simulation.ts';
import { SoldierPose, setGunScale } from './soldier-pose.ts';
import {
  SOLDIER_BODY_COLORS, SOLDIER_VISOR_COLORS, makeSoldierBody, soldierBodyMaterial, soldierExpressionAttribute, soldierGunColor,
  soldierGunGeometry, soldierGunMaterial, soldierVisorGeometry, soldierVisorMaterial, sniperBodyGeometry, sniperBodyMaterial,
  sniperLensGeometry, sniperLensMaterial, usesSniperModel,
} from './soldier-model.ts';
import { CockpitSound, playDeniedSound } from './ui-sounds.ts';
import { setCreditText } from './ui-icons.ts';
import {
  AbilitySelection, COCKPIT_ABILITIES, abilityKeyState, cockpitAbility, keyLook, keyTapBoxes, type AbilityKeyState, type CockpitAbilityId,
} from './cockpit-abilities.ts';
import type { AbilityUpgrade } from './upgrades.ts';

/**
 * Live deployment from the dropship's cockpit (hatch deployment), the campaign's way into a live battle: the battle is
 * built at once with everyone aboard and its clock starts at the first accepted launch. The player taps ground through
 * the glazing to set a flashing X, taps a cannon arm to choose which soldier type goes next, and presses LAUNCH to send
 * soldiers out one at a time. A quick press sends one; holding streams them faster and faster (hatch-targeting.ts
 * streamTotal). Every jump goes through MissionAttempt.jump, which commits the soldier, any weapon bought for them and its
 * price together; the battle (simulation `jump`) lands them and they fight at once.
 *
 * Arms (cockpit-arms.ts): one per soldier type the player can launch (`categories`, from deploy-categories.ts, keyed by
 * type, never by list order). Each arm has a hit region over it (a real button, so it can be focused and pressed from the
 * keyboard) with its type and how many are aboard or the price of the next one; tapping the arm itself in the view does
 * the same. Choosing an arm never moves the X, launches or spends. Jumps leave from the chosen arm's muzzle.
 *
 * The landing X is one immutable world point per accepted ground tap. Its screen position is set in place(), which the
 * battle calls after the renderer has moved the camera for the frame (prepare() runs before), so the X is drawn with the
 * same camera pose as the ground under it. It hides when offscreen or behind the cockpit or terrain.
 *
 * mission-battle.ts mounts this for `deployment: 'hatch'` (and for ?ramp in dev builds).
 */

/** Short names for the arm labels. */
const SHORT_NAMES: Record<string, string> = { rifle: 'Rifle', sniper: 'Sniper', rocket: 'Rocket' };
/** Smallest tap area (CSS px) over the LAUNCH key, however small the key is drawn; and the on-screen buzzer's size. */
const BUZZER_MIN_TAP = 96, DOME_SIZE = 104;
/** An arm's hit region (CSS px): at least this big, centred on the arm's middle joint. */
const ARM_TAP = 64;
/** Most jumps a held buzzer sends in one frame, so a long hold cannot spike a frame. */
const MAX_PER_FRAME = 4;
/** Milliseconds a feedback message stays up. */
const MESSAGE_MS = 2600;
/** Most jumpers drawn in the air at once. */
const AIR_CAPACITY = 96;
/** World units the ground seen at the X's screen point may sit in front of the X before the X counts as hidden by terrain. */
const OCCLUSION_SLACK = 1.2;
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const UP = new THREE.Vector3(0, 1, 0), IDENTITY = new THREE.Quaternion();
/**
 * The tracer: a thin lime streak behind a jumper for the first TRACER_SECONDS out of the muzzle, at most TRACER_LENGTH
 * metres long and TRACER_RADIUS thick, fading out as it goes.
 */
const TRACER_SECONDS = 0.12, TRACER_LENGTH = 1.6, TRACER_RADIUS = 0.035, TRACER_COLOR = new THREE.Color(0xb8ff1a), TRACER_GLOW = 1;

/** What the cockpit reports (sound and guidance hooks); see HatchHost.event. */
export type CockpitEvent =
  | { type: 'select'; category: string }
  | { type: 'target'; first: boolean; point: GroundPoint }
  | { type: 'launch'; first: boolean; category: string; price: number; streamed: boolean }
  | { type: 'stream'; on: boolean }
  | { type: 'landing'; count: number }
  /** An ability key selected (or deselected: back to soldier targeting). */
  | { type: 'ability'; ability: CockpitAbilityId; selected: boolean }
  /** The selected ability was cast at `point` for `price` credits. */
  | { type: 'cast'; ability: CockpitAbilityId; price: number; point: GroundPoint }
  | { type: 'denied'; reason: string; ability?: CockpitAbilityId };

export interface HatchHost {
  sim(): BattleSimulation;
  attempt(): MissionAttempt;
  /** The player may act now: not paused, no menu open, the battle not decided, not a replay. */
  canAct(): boolean;
  /** A jump left the ship (after it was committed): `price` credits were spent on it. */
  jumped(price: number, at: GroundPoint, first: boolean): void;
  /**
   * Casts `upgrade` at `point` with a quick-tap aim through the battle's purchase path (cost, cooldown, radius rules);
   * false when refused. Without it the ability keys stay dark.
   */
  cast?(upgrade: AbilityUpgrade, point: GroundPoint): boolean;
  /** Everything the cockpit reports, for sounds, hints and analytics. */
  event?(event: CockpitEvent): void;
}

/**
 * A jumper in the air: from a cannon muzzle (`from`, leaving along `dir`) to their landing spot `to` (feet), between
 * simulation times `start` and `end`. `dir` is null for a jump that left with no arm to fire it.
 */
type Flight = { id: number; weapon: number; from: THREE.Vector3; dir: THREE.Vector3 | null; to: THREE.Vector3; start: number; end: number; spin: number };

export class HatchDeploy {
  readonly scene: HatchScene;
  /** The first jump has gone: leaving is now a retreat. */
  committed = false;
  /** The first complete frame is on screen: input counts from here (mission-battle sets it). */
  ready = false;
  /** The chosen soldier type (deploy category id). */
  category: string;
  /** The landing X: one frozen world point per accepted ground tap. */
  target?: Readonly<GroundPoint>;
  private readonly ground: LandingGround;
  private readonly root = document.createElement('div');
  private readonly buzzer: HTMLButtonElement;
  private readonly price: HTMLElement;
  private readonly message: HTMLElement;
  private readonly mark: HTMLElement;
  private readonly arms = new Map<string, HTMLButtonElement>();
  private messageUntil = 0;
  private messageAt?: { x: number; y: number };
  private hold?: { at: number; sent: number; pointer: number; price: number; category: string };
  private readyState = { ok: false, reason: '' };
  private readyAt = 0;
  /** Jumps in the air, with where they were promised to land (so later jumpers spread around them). */
  private readonly flights = new Map<number, Flight>();
  private readonly air: AirborneJumpers;
  private ended = false;
  private landings = 0;
  private readonly sound = new CockpitSound();
  /** The command ability keys (cockpit-abilities.ts): the selection, each key's state and its tap area over the model. */
  private readonly abilities = new AbilitySelection();
  private readonly keyStates = new Map<CockpitAbilityId, AbilityKeyState>();
  private readonly keys = new Map<CockpitAbilityId, HTMLButtonElement>();
  private keyBoxes: ReturnType<typeof keyTapBoxes> = [];
  private keyDown?: { id: CockpitAbilityId; pointer: number };

  private notify(event: CockpitEvent) {
    this.host.event?.(event);
    if (!this.ended) this.sound.play(event);
  }
  /** The battlefield camera's field of view before the cockpit took it over (prepare()), put back on dispose. */
  private readonly viewFov: number;
  private readonly occlusion = new THREE.Vector3();

  constructor(private readonly viewport: HTMLElement, private readonly renderer: BattleRenderer, mission: PreparedMission,
    private readonly host: HatchHost, readonly categories: readonly DeployCategory[]) {
    if (!categories.length) throw new Error('The cockpit needs at least one soldier type.');
    this.scene = new HatchScene(categories.map(category => armSpec(category.id, category.id as ArmVariant)));
    this.ground = landingNodes(mission);
    this.viewFov = renderer.camera.fov;
    renderer.foreground = this.scene; renderer.setShipView(true);
    this.air = new AirborneJumpers(renderer.scene);
    this.root.className = 'hatch-ui';
    this.root.innerHTML = `
      <div class="hatch-target" data-hatch-target hidden aria-hidden="true"><span></span><span></span></div>
      <div class="hatch-arms" data-hatch-arms role="group" aria-label="Cannon arms: choose who launches next"></div>
      <div class="hatch-keys" data-hatch-keys role="group" aria-label="Command abilities: choose one, then tap the ground"></div>
      <p class="hatch-message" role="status" data-hatch-message hidden></p>
      <p class="hatch-price" data-hatch-price hidden></p>
      <button type="button" class="hatch-buzzer" data-hatch-buzzer aria-label="Launch: send a soldier out of the hatch"><span>GO</span></button>`;
    viewport.append(this.root);
    this.mark = this.root.querySelector('[data-hatch-target]')!;
    this.message = this.root.querySelector('[data-hatch-message]')!;
    this.price = this.root.querySelector('[data-hatch-price]')!;
    this.buzzer = this.root.querySelector('[data-hatch-buzzer]')!;
    const arms = this.root.querySelector('[data-hatch-arms]')!;
    for (const category of categories) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'hatch-arm'; button.dataset.category = category.id;
      button.innerHTML = `<span class="hatch-arm-label"><i aria-hidden="true"><svg viewBox="0 0 20 20">${category.icon}</svg></i><strong>${SHORT_NAMES[category.id] ?? category.name}</strong><small></small></span>`;
      button.addEventListener('click', () => this.choose(category.id));
      arms.append(button); this.arms.set(category.id, button);
    }
    // The ability keys are the model's own keycaps: each button is an invisible tap area over one (place()).
    const keys = this.root.querySelector('[data-hatch-keys]')!;
    for (const upgrade of COCKPIT_ABILITIES) {
      const id = upgrade.id as CockpitAbilityId, button = document.createElement('button');
      button.type = 'button'; button.className = 'hatch-key'; button.dataset.ability = id; button.hidden = true;
      button.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        this.keyDown = { id, pointer: event.pointerId }; this.drawKeys();
      });
      for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) button.addEventListener(type, event => {
        if (this.keyDown?.pointer !== event.pointerId) return;
        this.keyDown = undefined; this.drawKeys();
      });
      button.addEventListener('click', () => this.pressKey(id));
      keys.append(button); this.keys.set(id, button);
    }
    // The rifle arm first when it has soldiers, otherwise the first arm that can send someone.
    this.category = categories[0].id;
    this.buzzer.addEventListener('pointerdown', event => this.press(event));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) this.buzzer.addEventListener(type, event => { if (this.hold?.pointer === event.pointerId) this.stop(); });
    // Keyboard: Enter or Space on the focused buzzer sends one soldier.
    this.buzzer.addEventListener('keydown', event => {
      if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault(); event.stopPropagation();
      if (this.check(true)) this.send(false);
    });
    this.buzzer.addEventListener('click', event => event.preventDefault());
    this.buzzer.addEventListener('contextmenu', event => event.preventDefault());
  }

  /** Picks the arm to start on once the battle's reserve is known: rifles when any can go, else the first that can. */
  start() {
    const attempt = this.host.attempt();
    const first = this.categories.find(category => category.id === 'rifle' && armStatus(attempt, category, this.categories).ok)
      ?? this.categories.find(category => armStatus(attempt, category, this.categories).ok) ?? this.categories[0];
    this.category = first.id;
    this.scene.select(this.category);
    this.refresh(true);
  }

  // ---- Input --------------------------------------------------------------------------------------------------------

  /**
   * A battlefield-canvas tap: an arm in view chooses it; ground through the glazing moves the X; the cockpit's own
   * frame and console take nothing. Before the first frame is up, nothing.
   */
  tap(clientX: number, clientY: number) {
    if (!this.ready) return;
    const canvas = this.renderer.webgl.domElement, rect = canvas.getBoundingClientRect(), x = clientX - rect.left, y = clientY - rect.top;
    const key = this.scene.pickKey(x, y, rect.width, rect.height);
    if (key) { this.pressKey(key); return; }
    const arm = this.scene.pickArm(x, y, rect.width, rect.height);
    if (arm !== undefined) { this.choose(arm); return; }
    if (this.scene.covers(x, y, rect.width, rect.height)) return;
    const point = this.renderer.pickGround(clientX, clientY, this.host.sim());
    // With an ability selected, ground taps cast it; the landing X stays where it was.
    if (this.abilities.selected) { this.castAt(point, { x, y }); return; }
    const issue = targetIssue(this.ground, point);
    if (issue) { this.deny(issue, { x, y }); return; }
    // Later jumps use the new X; soldiers already in the air keep the spots they were given.
    const first = !this.target;
    this.target = Object.freeze({ x: point!.x, y: point!.y, z: point!.z });
    this.scene.setAim(this.target);
    this.say('');
    this.refresh(true);
    this.notify({ type: 'target', first, point: this.target });
  }

  /** Why the X cannot go at `point` ('' when it can). */
  targetIssue(point: GroundPoint | null) { return targetIssue(this.ground, point); }

  /** Whether an element of the cockpit's own controls (not the canvas) is under a client point. */
  blocks(clientX: number, clientY: number) { return document.elementFromPoint(clientX, clientY) !== this.renderer.webgl.domElement; }

  /** Chooses the arm of soldier type `id`: selection only, never a target change, launch or charge. */
  choose(id: string) {
    if (this.ended || !this.ready || !this.host.canAct() || !this.arms.has(id)) return;
    // A held stream never changes type under the finger: it stops, and the next press uses the new arm.
    this.stop();
    // Choosing an arm is soldier targeting again: any selected ability is put down.
    this.dropAbility();
    this.category = id;
    this.scene.select(id);
    this.refresh(true);
    const status = this.status(id);
    const anchor = this.anchorOf(id);
    if (!status.ok) this.say(status.reason, anchor);
    else this.say('');
    this.notify({ type: 'select', category: id });
  }

  // ---- Ability keys -------------------------------------------------------------------------------------------------

  /** The selected ability, or null (soldier targeting). */
  get ability() { return this.abilities.selected; }

  /** A press on ability key `id`: selects it, deselects it if it was selected, or says why it cannot be used. */
  pressKey(id: CockpitAbilityId) {
    // A key the player has not bought in the Armory is not on the console at all.
    if (this.ended || !this.ready || this.keyState(id).locked) return;
    if (!this.host.canAct()) { this.deny('Resume the battle to use abilities.', this.keyAnchor(id), id); return; }
    this.stop();
    const action = this.abilities.press(this.keyState(id, true)), upgrade = cockpitAbility(id);
    if (action.kind === 'denied') this.deny(action.reason, this.keyAnchor(id), id);
    else if (action.kind === 'select') {
      this.say(`Tap the ground to cast ${upgrade.label}: ${this.keyStates.get(id)!.price} cr.`, this.keyAnchor(id));
      this.notify({ type: 'ability', ability: id, selected: true });
    } else {
      this.say('');
      this.notify({ type: 'ability', ability: id, selected: false });
    }
    this.drawKeys();
  }

  /** Puts down the selected ability (back to soldier targeting); false if none was selected. */
  dropAbility() {
    const id = this.abilities.clear();
    if (!id) return false;
    this.say('');
    this.drawKeys();
    this.notify({ type: 'ability', ability: id, selected: false });
    return true;
  }

  /** A ground tap with an ability selected: cast it there (and go back to soldier targeting), or say why not. */
  private castAt(point: GroundPoint | null, at: { x: number; y: number }) {
    const id = this.abilities.selected!;
    const action = this.abilities.cast(point, this.keyState(id, true), (upgrade, ground) => this.host.cast?.(upgrade, ground) ?? false);
    if (action?.kind === 'cast') {
      this.say('');
      this.notify({ type: 'cast', ability: id, price: action.price, point: point! });
    } else if (action?.kind === 'denied') this.deny(action.reason, at, id);
    this.refresh(true);
  }

  /** Ability key `id`'s state, re-read when `fresh`. */
  private keyState(id: CockpitAbilityId, fresh = false) {
    let state = this.keyStates.get(id);
    if (!state || fresh) {
      state = abilityKeyState(this.host.attempt(), cockpitAbility(id));
      // Without a way to cast, a key is never usable.
      if (!this.host.cast && state.ok) state = { ...state, ok: false, reason: `${cockpitAbility(id).label} is not available here.` };
      this.keyStates.set(id, state);
    }
    return state;
  }

  /** Draws every ability key's state on the model and its tap area. */
  private drawKeys() {
    for (const [id, button] of this.keys) {
      const state = this.keyState(id), look = this.ended ? 'unavailable' : keyLook(state, this.abilities.selected), upgrade = cockpitAbility(id);
      // Keys appear once bought in the Armory.
      this.scene.showAbilityKey(id, !state.locked);
      if (state.locked) { button.hidden = true; continue; }
      this.scene.setAbilityKey(id, look, this.keyDown?.id === id && !this.ended, this.ended ? 0 : state.charge);
      button.setAttribute('aria-pressed', String(look === 'selected'));
      button.setAttribute('aria-disabled', String(!state.ok && look !== 'selected'));
      const what = look === 'selected' ? 'selected: tap the ground to cast' : state.ok ? `${state.price} cr` : state.reason;
      button.setAttribute('aria-label', `${upgrade.name}: ${what}`);
      button.title = `${upgrade.label}: ${what}`;
    }
  }

  private keyAnchor(id: CockpitAbilityId) {
    const button = this.keys.get(id);
    if (!button || button.hidden) return undefined;
    const r = button.getBoundingClientRect(), v = this.viewport.getBoundingClientRect();
    return { x: r.left - v.left + r.width / 2, y: r.top - v.top };
  }

  private press(event: PointerEvent) {
    if (event.button !== 0 || this.hold || !this.ready) return;
    event.preventDefault();
    if (!this.check(true)) return;
    this.buzzer.setPointerCapture(event.pointerId);
    const price = this.nextPrice();
    this.hold = { at: performance.now(), sent: 0, pointer: event.pointerId, price, category: this.category };
    this.buzzer.classList.add('pressed');
    this.scene.setBuzzer(this.readyState.ok, true);
    // A press sends one at once; holding streams more (prepare()).
    if (this.send(false)) this.hold.sent = 1; else this.stop();
  }

  /** Stops a held stream: no more jumps until the next press. */
  stop() {
    if (!this.hold) return;
    if (this.buzzer.hasPointerCapture(this.hold.pointer)) this.buzzer.releasePointerCapture(this.hold.pointer);
    const streamed = this.hold.sent > 1;
    this.hold = undefined;
    this.buzzer.classList.remove('pressed');
    this.scene.setBuzzer(this.readyState.ok, false);
    if (streamed) this.notify({ type: 'stream', on: false });
  }

  /** The battle is decided: the controls go. */
  end() {
    this.stop();
    this.abilities.clear(); this.keyDown = undefined;
    this.ended = true;
    this.sound.dispose();
    this.scene.hideLaunch();
    this.root.hidden = true;
  }

  // ---- Jumps --------------------------------------------------------------------------------------------------------

  private selected() { return this.categories.find(category => category.id === this.category)!; }
  private status(id: string) { return armStatus(this.host.attempt(), this.categories.find(category => category.id === id)!, this.categories); }
  /** What the next jump from the chosen arm costs (0 for a soldier who carries its weapon already). */
  private nextPrice() { const candidate = this.host.attempt().hatchCandidate(this.selected().weapon); return 'soldier' in candidate ? candidate.price : 0; }

  /** Whether a jump can be made now; with `tell`, says why not (and plays the denied sound). */
  private check(tell: boolean) {
    this.refresh(true);
    if (this.readyState.ok) return true;
    if (tell) this.deny(this.readyState.reason);
    return false;
  }

  private deny(reason: string, at?: { x: number; y: number }, ability?: CockpitAbilityId) {
    this.say(reason, at); playDeniedSound();
    this.notify(ability ? { type: 'denied', reason, ability } : { type: 'denied', reason });
  }

  private evaluate(): { ok: boolean; reason: string } {
    if (this.ended) return { ok: false, reason: 'The battle is over.' };
    if (!this.ready) return { ok: false, reason: 'The cockpit is starting up.' };
    if (!this.host.canAct()) return { ok: false, reason: 'Resume the battle to launch.' };
    if (!this.target) return { ok: false, reason: 'Tap the ground to mark a landing spot.' };
    const candidate = this.host.attempt().hatchCandidate(this.selected().weapon);
    if ('reason' in candidate) return { ok: false, reason: candidate.reason };
    if (!landingSpot(this.host.sim(), this.ground, this.target, this.promised())) return { ok: false, reason: 'The landing area is full. Tap the ground somewhere else.' };
    return { ok: true, reason: '' };
  }

  private promised() { return [...this.flights.values()].map(flight => ({ x: flight.to.x, z: flight.to.z })); }

  /** Sends one soldier from the chosen arm: checks the soldier, price and landing spot, then commits the jump. False if nothing went. */
  private send(streamed: boolean) {
    const sim = this.host.sim(), attempt = this.host.attempt(), target = this.target, category = this.selected();
    if (!target || this.ended || !this.host.canAct()) return false;
    const spot = landingSpot(sim, this.ground, target, this.promised());
    if (!spot) { this.say('The landing area is full. Tap the ground somewhere else.', this.markAt()); return false; }
    const camera = this.renderer.camera, to = new THREE.Vector3(spot.x, sim.terrain.heightAt(spot.x, spot.z), spot.z);
    // They are fired out of the chosen arm's muzzle and fly to their spot; the flight is timed from the muzzle. With no
    // arm in (never once the cockpit is ready) they leave from just ahead of the ship instead.
    const from = new THREE.Vector3(), dir = new THREE.Vector3();
    const arm = this.scene.shot(category.id, camera, from, dir);
    if (arm === undefined) from.copy(camera.position).lerp(to, 0.22);
    const flight = Math.round(jumpFlight(from.distanceTo(to)) / CONFIG.step) * CONFIG.step;
    const jump = attempt.jump(category.weapon, spot.x, spot.z, flight);
    if (!jump) { const candidate = attempt.hatchCandidate(category.weapon); this.say('reason' in candidate ? candidate.reason : 'That soldier could not jump.'); return false; }
    this.flights.set(jump.id, { id: jump.id, weapon: category.weapon, from, dir: arm === undefined ? null : dir, to, start: sim.time, end: sim.time + flight, spin: (jump.id * 2.399963) % (Math.PI * 2) });
    const first = !this.committed;
    this.committed = true;
    this.host.jumped(jump.price, { x: to.x, y: to.y, z: to.z }, first);
    this.notify({ type: 'launch', first, category: category.id, price: jump.price, streamed });
    this.refresh(true);
    return true;
  }

  // ---- Frame --------------------------------------------------------------------------------------------------------

  /**
   * Per frame, before the renderer moves the camera and draws: the battlefield's field of view, the held stream and the
   * jumpers in the air. `alpha`: tick fraction.
   */
  prepare(now: number, alpha: number) {
    // The battlefield is seen through the pilot camera, so it draws with that camera's field of view (framing kept).
    this.renderer.setViewFov(this.scene.fovFor(this.renderer.camera.aspect));
    if (this.hold) {
      const due = streamTotal((now - this.hold.at) / 1000);
      for (let n = 0; this.hold && this.hold.sent < due && n < MAX_PER_FRAME; n++) {
        // A stream never runs on into a different price: when the free carriers run out, the next one needs a new press.
        const price = this.nextPrice();
        if (price !== this.hold.price) {
          this.say(price ? `Next one costs ${price} cr. Press LAUNCH again to buy.` : 'Press LAUNCH again.', this.buzzerAt());
          this.stop(); break;
        }
        if (!this.send(true)) { this.check(true); this.stop(); break; }
        this.hold.sent++;
        if (this.hold.sent === 2) this.notify({ type: 'stream', on: true });
      }
    }
    const sim = this.host.sim(), time = sim.time + alpha * CONFIG.step;
    for (const [id, flight] of this.flights) if (sim.jumps.landed.has(id) || sim.time >= flight.end + 1e-9 || !sim.jumps.airborne.some(jump => jump.id === id)) {
      this.flights.delete(id);
      if (sim.jumps.landed.get(id)) { this.landings++; this.notify({ type: 'landing', count: this.landings }); }
    }
    this.air.draw([...this.flights.values()], time);
  }

  /**
   * Per frame, after the renderer has drawn: the X, the arms' hit regions and labels, the LAUNCH tap area, all from the
   * camera pose and cockpit fit of the frame just drawn.
   */
  place(now: number) {
    if (this.ended) return;
    this.refresh(false, now);
    const canvas = this.renderer.webgl.domElement, width = canvas.clientWidth, height = canvas.clientHeight;
    const target = this.target, screen = target && this.renderer.worldScreen(target.x, target.y, target.z);
    const visible = !!screen && !this.ended && screen.x >= 0 && screen.y >= 0 && screen.x <= width && screen.y <= height
      && !this.scene.covers(screen.x, screen.y, width, height) && !this.hiddenByTerrain(target!, screen, canvas);
    this.mark.hidden = !visible;
    if (visible) this.mark.style.transform = `translate(${screen!.x}px, ${screen!.y}px)`;
    // The buzzer is the model's LAUNCH key: the button is an invisible tap area over it. While the key is out of view,
    // the buzzer is drawn on screen: a green dome in the bottom-right corner, within thumb reach.
    const cap = this.scene.buzzerSpot(width, height);
    this.buzzer.classList.toggle('dome', !cap);
    let buzzer: { x: number; y: number; size: number };
    if (cap) buzzer = { x: cap.x, y: cap.y, size: Math.max(BUZZER_MIN_TAP, cap.radius * 2.4) };
    else buzzer = { x: width - DOME_SIZE / 2 - 16, y: height - DOME_SIZE / 2 - 22, size: DOME_SIZE };
    // The tap area stays wholly on screen on short phones.
    buzzer.x = Math.max(buzzer.size / 2, Math.min(width - buzzer.size / 2, buzzer.x));
    buzzer.y = Math.max(buzzer.size / 2, Math.min(height - buzzer.size / 2, buzzer.y));
    Object.assign(this.buzzer.style, { left: `${buzzer.x - buzzer.size / 2}px`, top: `${buzzer.y - buzzer.size / 2}px`, width: `${buzzer.size}px`, height: `${buzzer.size}px` });
    this.price.style.transform = `translate(${buzzer.x}px, ${buzzer.y - buzzer.size / 2}px)`;
    // Each ability key's tap area over its keycap as drawn (at least KEY_MIN_TAP square).
    this.keyBoxes = keyTapBoxes(this.scene.keySpots(width, height));
    for (const [id, button] of this.keys) {
      const box = this.keyBoxes.find(b => b.id === id);
      button.hidden = !box || this.ended;
      if (!box) continue;
      Object.assign(button.style, { left: `${box.x - box.width / 2}px`, top: `${box.y - box.height / 2}px`, width: `${box.width}px`, height: `${box.height}px` });
    }
    // Each arm's hit region over its nozzle segment, kept on screen and off the LAUNCH and ability keys' tap areas.
    for (const { id, x, y, visible: shown } of this.scene.armAnchors(width, height)) {
      const button = this.arms.get(id)!;
      button.hidden = !shown || this.ended;
      if (!shown) continue;
      const half = ARM_TAP / 2;
      let ax = Math.max(half, Math.min(width - half, x)), ay = Math.max(half + 40, Math.min(height - half, y));
      if (Math.abs(ax - buzzer.x) < half + buzzer.size / 2 && Math.abs(ay - buzzer.y) < half + buzzer.size / 2) ay = buzzer.y - buzzer.size / 2 - half - 4;
      for (const box of this.keyBoxes) {
        if (Math.abs(ax - box.x) < half + box.width / 2 && Math.abs(ay - box.y) < half + box.height / 2) ay = Math.min(ay, box.y - box.height / 2 - half - 4);
      }
      button.style.transform = `translate(${ax - half}px, ${ay - half}px)`;
      // The label stays wholly on screen, sliding along its arm's edge.
      const label = button.firstElementChild as HTMLElement, lw = label.offsetWidth / 2;
      const shift = Math.max(6 + lw - ax, Math.min(0, width - 6 - lw - ax));
      label.style.translate = `calc(-50% + ${shift.toFixed(1)}px) 0`;
      // Clear of the nozzle: below the lower arms (over their own hull), above the upper ones (over the cockpit roof).
      button.dataset.label = ay > height * 0.45 ? 'below' : 'above';
    }
    if (this.messageAt) {
      const m = this.message, w = m.offsetWidth, h = m.offsetHeight;
      m.style.transform = `translate(${Math.max(8, Math.min(width - w - 8, this.messageAt.x - w / 2))}px, ${Math.max(60, Math.min(height - h - 8, this.messageAt.y - h - 18))}px)`;
    }
    if (this.message.dataset.creditText && now > this.messageUntil) this.say('');
  }

  /** The X is behind terrain when the ground seen at its screen point is clearly nearer the camera than the X. */
  private hiddenByTerrain(target: Readonly<GroundPoint>, screen: { x: number; y: number }, canvas: HTMLCanvasElement) {
    const rect = canvas.getBoundingClientRect(), seen = this.renderer.pickGround(rect.left + screen.x, rect.top + screen.y, this.host.sim());
    if (!seen) return false;
    const eye = this.renderer.camera.position;
    return this.occlusion.set(seen.x, seen.y, seen.z).distanceTo(eye) + OCCLUSION_SLACK < this.occlusion.set(target.x, target.y, target.z).distanceTo(eye);
  }

  private markAt() {
    const t = this.target, s = t && this.renderer.worldScreen(t.x, t.y, t.z);
    return s ?? undefined;
  }
  private buzzerAt() {
    const r = this.buzzer.getBoundingClientRect(), v = this.viewport.getBoundingClientRect();
    return { x: r.left - v.left + r.width / 2, y: r.top - v.top };
  }
  private anchorOf(id: string) {
    const button = this.arms.get(id);
    if (!button || button.hidden) return undefined;
    const r = button.getBoundingClientRect(), v = this.viewport.getBoundingClientRect();
    return { x: r.left - v.left + r.width / 2, y: r.top - v.top };
  }

  /** Re-reads what the next jump would be. Cheap work every frame; the landing check at most every 150 ms unless forced. */
  private refresh(force: boolean, now = performance.now()) {
    if (force || now - this.readyAt > 150) { this.readyState = this.evaluate(); this.readyAt = now; }
    else return;
    for (const category of this.categories) {
      const button = this.arms.get(category.id)!, status = this.status(category.id), selected = category.id === this.category;
      const small = button.querySelector('small')!;
      setCreditText(small, status.text);
      button.classList.toggle('selected', selected);
      button.classList.toggle('empty', !status.ok);
      button.classList.toggle('paid', status.ok && status.price > 0);
      button.setAttribute('aria-pressed', String(selected));
      button.setAttribute('aria-label', `${SHORT_NAMES[category.id] ?? category.name} arm: ${status.ok ? status.text : status.reason}${selected ? ', selected' : ''}`);
    }
    for (const upgrade of COCKPIT_ABILITIES) this.keyState(upgrade.id as CockpitAbilityId, true);
    // A selected ability that can no longer be used (credits spent on jumpers, say) is put down.
    const selected = this.abilities.selected;
    if (selected && !this.keyStates.get(selected)!.ok) this.dropAbility();
    this.drawKeys();
    const price = this.readyState.ok ? this.nextPrice() : 0;
    this.price.hidden = !price || this.ended;
    if (price) setCreditText(this.price, `Next: ${price} cr`);
    this.buzzer.setAttribute('aria-disabled', String(!this.readyState.ok));
    this.scene.setBuzzer(this.readyState.ok, !!this.hold);
    this.buzzer.title = this.readyState.ok ? (price ? `Press to buy a ${SHORT_NAMES[this.category]?.toLowerCase() ?? ''} soldier's weapon for ${price} cr and send them.` : 'Press to send one soldier; hold to send a stream.') : this.readyState.reason;
  }

  /** Can anyone be launched from any arm (landing ground aside)? Agrees with the visible arms. */
  canLaunch() { return this.categories.some(category => this.status(category.id).ok); }

  private say(text: string, at?: { x: number; y: number }) {
    setCreditText(this.message, text);
    this.message.hidden = !text;
    this.messageAt = text ? at : undefined;
    this.message.classList.toggle('anchored', !!this.messageAt);
    if (!this.messageAt) this.message.style.transform = '';
    this.messageUntil = performance.now() + MESSAGE_MS;
  }

  dispose() {
    this.stop();
    this.sound.dispose();
    this.root.remove();
    this.air.dispose();
    if (this.renderer.foreground === this.scene) {
      this.renderer.setViewFov(this.viewFov);
      this.renderer.foreground = null; this.renderer.setShipView(false);
    }
    this.scene.dispose();
  }
}

/**
 * The hatch's arrival animation: each jumper drawn flying from the cannon muzzle that fired them to their landing spot,
 * built from the battle soldier's parts (soldier-model.ts). They leave the bore feet first along its axis, arc down to
 * the spot and right themselves for the touchdown. The battle itself places them at the spot when the flight ends.
 *
 * The path is a quadratic Bézier from the muzzle (body center at the opening) through a point out along the bore to
 * standing height over the spot, so it starts exactly on the bore's axis whatever the X's spread puts the spot.
 * A thin lime tracer flicks behind each one for an instant as they leave the muzzle.
 */
class AirborneJumpers {
  private readonly group = new THREE.Group();
  private readonly body: THREE.InstancedMesh; private readonly visor: THREE.InstancedMesh; private readonly gun: THREE.InstancedMesh;
  private readonly sniper: THREE.InstancedMesh; private readonly lens: THREE.InstancedMesh;
  private readonly pose = new SoldierPose(); private readonly dummy = new THREE.Object3D();
  private readonly tumble = new THREE.Quaternion(); private readonly axis = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly control = new THREE.Vector3(); private readonly end = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3(); private readonly lean = new THREE.Quaternion();
  private readonly tracer: THREE.InstancedMesh; private readonly tail = new THREE.Vector3(); private readonly glow = new THREE.Color();

  constructor(scene: THREE.Scene) {
    const make = (geometry: THREE.BufferGeometry, material: THREE.Material, color?: THREE.Color) => {
      const mesh = new THREE.InstancedMesh(geometry, material, AIR_CAPACITY);
      if (color) for (let i = 0; i < AIR_CAPACITY; i++) mesh.setColorAt(i, color);
      mesh.count = 0; mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(mesh);
      return mesh;
    };
    this.body = make(makeSoldierBody(CONFIG.soldier.radius), soldierBodyMaterial(), SOLDIER_BODY_COLORS[0]);
    const visorGeometry = soldierVisorGeometry();
    visorGeometry.setAttribute('aExpression', soldierExpressionAttribute(AIR_CAPACITY));
    this.visor = make(visorGeometry, soldierVisorMaterial(), SOLDIER_VISOR_COLORS[0]);
    this.gun = make(soldierGunGeometry(), soldierGunMaterial(), soldierGunColor(WEAPON_ID.rifle));
    this.sniper = make(sniperBodyGeometry(), sniperBodyMaterial());
    this.lens = make(sniperLensGeometry(), sniperLensMaterial());
    // A unit beam along +y from 0 to 1, stretched from the tail to the jumper; additive lime, fading in the instance colour.
    const beam = new THREE.CylinderGeometry(1, 1, 1, 7, 1, true).translate(0, 0.5, 0);
    this.tracer = make(beam, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
    this.tracer.renderOrder = 2;
    scene.add(this.group);
  }

  draw(flights: readonly Flight[], time: number) {
    const { body, visor, gun, sniper, lens, pose, dummy } = this, r = CONFIG.soldier.radius, half = CONFIG.soldier.height / 2;
    let n = 0, snipers = 0, beams = 0;
    for (const flight of flights) {
      if (n >= AIR_CAPACITY) break;
      const t = Math.min(1, Math.max(0, (time - flight.start) / Math.max(1e-3, flight.end - flight.start)));
      const upright = Math.min(1, Math.max(0, (t - 0.6) / 0.3));
      const facing = Math.atan2(flight.to.x - flight.from.x, flight.to.z - flight.from.z);
      if (flight.dir) {
        // Out of the bore: quick off the muzzle, easing toward the ground; feet leading along the path until they right.
        const u = t * (1.4 - 0.4 * t), distance = flight.from.distanceTo(flight.to);
        this.end.copy(flight.to); this.end.y += half;
        this.control.copy(flight.dir).multiplyScalar(distance * 0.45).add(flight.from);
        const along = (v: number, out: THREE.Vector3) => out.set(0, 0, 0).addScaledVector(flight.from, (1 - v) * (1 - v))
          .addScaledVector(this.control, 2 * (1 - v) * v).addScaledVector(this.end, v * v);
        along(u, this.at);
        // The tracer: just out of the muzzle, from the muzzle (or TRACER_LENGTH behind the jumper) up to them, fading.
        const age = time - flight.start;
        if (beams < AIR_CAPACITY && age < TRACER_SECONDS) {
          this.tail.copy(flight.from);
          const length = Math.min(TRACER_LENGTH, this.tail.distanceTo(this.at));
          if (length > 1e-3) {
            this.tangent.subVectors(this.at, this.tail).normalize();
            dummy.position.copy(this.at).addScaledVector(this.tangent, -length);
            dummy.quaternion.setFromUnitVectors(UP, this.tangent);
            dummy.scale.set(TRACER_RADIUS, length, TRACER_RADIUS); dummy.updateMatrix();
            this.tracer.setMatrixAt(beams, dummy.matrix);
            this.tracer.setColorAt(beams, this.glow.copy(TRACER_COLOR).multiplyScalar(TRACER_GLOW * (1 - age / TRACER_SECONDS)));
            beams++;
          }
        }
        this.tangent.subVectors(this.control, flight.from).multiplyScalar(1 - u).addScaledVector(this.end.clone().sub(this.control), u);
        pose.set(this.at.x, this.at.y, this.at.z, facing);
        if (this.tangent.lengthSq() > 1e-8) {
          this.lean.setFromUnitVectors(UP, this.tangent.normalize().negate()).slerp(IDENTITY, upright);
          pose.rotation.premultiply(this.lean);
        }
      } else {
        // Falling from the ship: slow at first, fast at the end; a slight outward arc; upright for the last fifth.
        const fall = t * t;
        this.at.copy(flight.from).lerp(flight.to, fall);
        this.at.y += Math.sin(Math.PI * t) * 1.5 + half;
        pose.set(this.at.x, this.at.y, this.at.z, facing);
        this.axis.set(Math.cos(flight.spin), 0, Math.sin(flight.spin));
        this.tumble.setFromAxisAngle(this.axis, (1 - upright) * (0.7 + Math.sin(t * 9 + flight.spin) * 0.35));
        pose.rotation.premultiply(this.tumble);
      }
      dummy.position.copy(pose.center); dummy.quaternion.copy(pose.rotation); dummy.scale.setScalar(1); dummy.updateMatrix();
      body.setMatrixAt(n, dummy.matrix);
      pose.visor(dummy, r); dummy.scale.setScalar(1); dummy.updateMatrix(); visor.setMatrixAt(n, dummy.matrix);
      pose.gun(dummy, r, 0); setGunScale(dummy.scale, flight.weapon, 1); dummy.updateMatrix();
      if (usesSniperModel(flight.weapon)) { gun.setMatrixAt(n, HIDDEN); sniper.setMatrixAt(snipers, dummy.matrix); lens.setMatrixAt(snipers++, dummy.matrix); }
      else { gun.setMatrixAt(n, dummy.matrix); gun.setColorAt(n, soldierGunColor(flight.weapon)); }
      n++;
    }
    body.count = visor.count = gun.count = n;
    sniper.count = lens.count = snipers;
    this.tracer.count = beams;
    for (const mesh of [body, visor, gun, sniper, lens, this.tracer]) mesh.instanceMatrix.needsUpdate = true;
    if (this.tracer.instanceColor) this.tracer.instanceColor.needsUpdate = true;
    if (gun.instanceColor) gun.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse(object => {
      const mesh = object as THREE.InstancedMesh;
      if (!mesh.isInstancedMesh) return;
      mesh.dispose(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose();
    });
  }
}
