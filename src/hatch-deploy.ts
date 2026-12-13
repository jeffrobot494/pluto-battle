import * as THREE from 'three';
import './hatch-deploy.css';
import { CONFIG, WEAPON_ID } from './config.ts';
import { CAMPAIGN_PRICES } from './content.ts';
import type { GroundPoint } from './battle-input.ts';
import { landingNodes, type PreparedMission } from './mission.ts';
import { HATCH_WEAPONS, type MissionAttempt } from './mission-attempt.ts';
import { jumpFlight } from './hatch-jumps.ts';
import { HatchScene } from './hatch-scene.ts';
import { landingSpot, streamTotal, targetIssue, type LandingGround } from './hatch-targeting.ts';
import type { BattleRenderer } from './renderer.ts';
import type { BattleSimulation } from './simulation.ts';
import { SoldierPose, setGunScale } from './soldier-pose.ts';
import {
  SOLDIER_BODY_COLORS, SOLDIER_VISOR_COLORS, makeSoldierBody, soldierBodyMaterial, soldierExpressionAttribute, soldierGunColor,
  soldierGunGeometry, soldierGunMaterial, soldierVisorGeometry, soldierVisorMaterial, sniperBodyGeometry, sniperBodyMaterial,
  sniperLensGeometry, sniperLensMaterial, usesSniperModel,
} from './soldier-model.ts';
import { playBuzzerSound, playDeniedSound, playJumpSound } from './ui-sounds.ts';
import { UPGRADES, type UpgradeId } from './upgrades.ts';

/**
 * Dev prototype (?ramp): live deployment from the dropship's hatch, replacing placement planning. The player taps ground
 * through the hatch to set a flashing X, taps a gun on the wall rack to choose the weapon, and presses the green buzzer to
 * send soldiers out one at a time. A quick press sends one; holding streams them faster and faster (hatch-targeting.ts
 * streamTotal). Every jump goes through MissionAttempt.jump, which commits the soldier, any weapon bought for them and its
 * price together; the battle (simulation `jump`) lands them and they fight at once.
 *
 * Each jump is fired out of one of the cockpit's four cannon arms (cockpit-arms.ts; they take turns): the arms keep their
 * nozzles on the X as the ship flies, the flight starts at the firing muzzle's opening in the world, leaves along its
 * bore and is timed from there.
 *
 * mission-battle.ts mounts this instead of the deploy phase when ?ramp is on in a dev build.
 */

const WEAPON_NAMES: Record<number, string> = { [WEAPON_ID.rifle]: 'Laser rifle', [WEAPON_ID.sniper]: 'Sniper rifle', [WEAPON_ID.rocket]: 'Rocket launcher' };
/** Smallest tap area (CSS px) over the GO cap, however small the cap is drawn; and the on-screen buzzer's size. */
const BUZZER_MIN_TAP = 96, DOME_SIZE = 104;
/** Most jumps a held buzzer sends in one frame, so a long hold cannot spike a frame. */
const MAX_PER_FRAME = 4;
/** Milliseconds a feedback message stays up. */
const MESSAGE_MS = 2600;
/** Most jumpers drawn in the air at once. */
const AIR_CAPACITY = 96;
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const UP = new THREE.Vector3(0, 1, 0), IDENTITY = new THREE.Quaternion();
/**
 * Tracer beam behind each jumper fired from an arm: how far back along the path it reaches (fraction of the flight's
 * path parameter), its radius (m, about the bore's), colour and brightness (additive).
 */
/**
 * The tracer: a thin lime streak behind a jumper for the first TRACER_SECONDS out of the muzzle, at most TRACER_LENGTH
 * metres long and TRACER_RADIUS thick, fading out as it goes.
 */
const TRACER_SECONDS = 0.12, TRACER_LENGTH = 1.6, TRACER_RADIUS = 0.035, TRACER_COLOR = new THREE.Color(0xb8ff1a), TRACER_GLOW = 1;

export interface HatchHost {
  sim(): BattleSimulation;
  attempt(): MissionAttempt;
  /** The player may act now: not paused, no menu open, the battle not decided, not a replay. */
  canAct(): boolean;
  /** A jump left the ship (after it was committed): `price` credits were spent on it. */
  jumped(price: number, at: GroundPoint, first: boolean): void;
}

/**
 * A jumper in the air: from a cannon muzzle (`from`, leaving along `dir`) to their landing spot `to` (feet), between
 * simulation times `start` and `end`. `dir` is null for a jump that left with no arm to fire it (the arm model not in yet).
 */
type Flight = { id: number; weapon: number; from: THREE.Vector3; dir: THREE.Vector3 | null; to: THREE.Vector3; start: number; end: number; spin: number };

export class HatchDeploy {
  readonly scene = new HatchScene();
  /** The first jump has gone: leaving is now a retreat. */
  committed = false;
  private weapon: number = WEAPON_ID.rifle;
  private target?: GroundPoint;
  private readonly ground: LandingGround;
  private readonly root = document.createElement('div');
  private readonly buzzer: HTMLButtonElement;
  private readonly message: HTMLElement;
  private readonly mark: HTMLElement;
  private readonly labels = new Map<number, HTMLButtonElement>();
  private messageUntil = 0;
  private hold?: { at: number; sent: number; pointer: number };
  private ready = { ok: false, reason: '' };
  private readyAt = 0;
  /** Jumps in the air, with where they were promised to land (so later jumpers spread around them). */
  private readonly flights = new Map<number, Flight>();
  private readonly air: AirborneJumpers;
  private ended = false;
  private readonly unlocked: (id: UpgradeId) => boolean;
  /** The battlefield camera's field of view before the cockpit took it over (frame()), put back on dispose. */
  private readonly viewFov: number;

  constructor(private readonly viewport: HTMLElement, private readonly renderer: BattleRenderer, mission: PreparedMission, armySize: number,
    private readonly host: HatchHost, unlocked: (id: UpgradeId) => boolean) {
    this.unlocked = unlocked;
    this.ground = landingNodes(mission);
    this.viewFov = renderer.camera.fov;
    renderer.foreground = this.scene; renderer.setShipView(true);
    this.air = new AirborneJumpers(renderer.scene);
    this.root.className = 'hatch-ui';
    this.root.innerHTML = `
      <div class="hatch-target" data-hatch-target hidden aria-hidden="true"><span></span><span></span></div>
      <div class="hatch-racks" data-hatch-racks></div>
      <p class="hatch-message" role="status" data-hatch-message hidden></p>
      <button type="button" class="hatch-buzzer" data-hatch-buzzer aria-label="Jump: send a soldier out of the hatch"><span>GO</span></button>`;
    viewport.append(this.root);
    this.mark = this.root.querySelector('[data-hatch-target]')!;
    this.message = this.root.querySelector('[data-hatch-message]')!;
    this.buzzer = this.root.querySelector('[data-hatch-buzzer]')!;
    const racks = this.root.querySelector('[data-hatch-racks]')!;
    for (const weapon of HATCH_WEAPONS) {
      const label = document.createElement('button');
      label.type = 'button'; label.className = 'hatch-rack-label'; label.dataset.weapon = String(weapon);
      label.addEventListener('click', () => this.choose(weapon));
      racks.append(label); this.labels.set(weapon, label);
    }
    this.buzzer.addEventListener('pointerdown', event => this.press(event));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) this.buzzer.addEventListener(type, event => { if (this.hold?.pointer === event.pointerId) this.stop(); });
    // Keyboard: Enter or Space on the focused buzzer sends one soldier.
    this.buzzer.addEventListener('keydown', event => {
      if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault(); event.stopPropagation();
      if (this.check(true)) { playBuzzerSound(); this.send(); }
    });
    this.buzzer.addEventListener('click', event => event.preventDefault());
    this.buzzer.addEventListener('contextmenu', event => event.preventDefault());
    this.scene.select(this.weapon);
    this.refresh(true);
  }

  // ---- Input --------------------------------------------------------------------------------------------------------

  /** A battlefield-canvas tap: a gun on the rack chooses it; ground through the hatch moves the X. Always handled. */
  tap(clientX: number, clientY: number) {
    const canvas = this.renderer.webgl.domElement, rect = canvas.getBoundingClientRect(), x = clientX - rect.left, y = clientY - rect.top;
    const weapon = this.scene.pickWeapon(x, y, rect.width, rect.height);
    if (weapon !== undefined) { this.choose(weapon); return; }
    if (this.scene.covers(x, y, rect.width, rect.height)) return;
    const point = this.renderer.pickGround(clientX, clientY, this.host.sim());
    const issue = targetIssue(this.ground, point);
    if (issue) { this.say(issue); playDeniedSound(); return; }
    // Later jumps use the new X; soldiers already in the air keep the spots they were given.
    this.target = point!;
    this.scene.setAim(point);
    this.say('');
    this.refresh(true);
  }

  /** Why the X cannot go at `point` ('' when it can). */
  targetIssue(point: GroundPoint | null) { return targetIssue(this.ground, point); }

  private choose(weapon: number) {
    const upgrade = UPGRADES.find(item => item.kind === 'weapon' && item.weapon === weapon);
    if (upgrade && !this.unlocked(upgrade.id) && !this.host.attempt().reserve.some(s => s.inventory & (1 << weapon))) {
      this.say(`${WEAPON_NAMES[weapon]} is locked.`); playDeniedSound(); return;
    }
    this.weapon = weapon;
    this.scene.select(weapon);
    this.say('');
    this.refresh(true);
  }

  private press(event: PointerEvent) {
    if (event.button !== 0 || this.hold) return;
    event.preventDefault();
    if (!this.check(true)) return;
    this.buzzer.setPointerCapture(event.pointerId);
    this.hold = { at: performance.now(), sent: 0, pointer: event.pointerId };
    this.buzzer.classList.add('pressed');
    this.scene.setBuzzer(this.ready.ok, true);
    playBuzzerSound();
    // A press sends one at once; holding streams more (frame()).
    if (this.send()) this.hold.sent = 1; else this.stop();
  }

  /** Stops a held stream: no more jumps until the next press. */
  stop() {
    if (!this.hold) return;
    if (this.buzzer.hasPointerCapture(this.hold.pointer)) this.buzzer.releasePointerCapture(this.hold.pointer);
    this.hold = undefined;
    this.buzzer.classList.remove('pressed');
    this.scene.setBuzzer(this.ready.ok, false);
  }

  /** The battle is decided: the buzzer goes. */
  end() { this.stop(); this.ended = true; this.root.classList.add('ended'); }

  // ---- Jumps --------------------------------------------------------------------------------------------------------

  /** Whether a jump can be made now; with `tell`, says why not (and plays the denied sound). */
  private check(tell: boolean) {
    this.refresh(true);
    if (this.ready.ok) return true;
    if (tell) { this.say(this.ready.reason); playDeniedSound(); }
    return false;
  }

  private evaluate(): { ok: boolean; reason: string } {
    if (this.ended) return { ok: false, reason: 'The battle is over.' };
    if (!this.host.canAct()) return { ok: false, reason: 'Resume the battle to jump.' };
    if (!this.target) return { ok: false, reason: 'Tap the ground through the hatch to mark a landing point.' };
    const candidate = this.host.attempt().hatchCandidate(this.weapon);
    if ('reason' in candidate) return { ok: false, reason: candidate.reason };
    if (!landingSpot(this.host.sim(), this.ground, this.target, this.promised())) return { ok: false, reason: 'No room left around the X. Move it.' };
    return { ok: true, reason: '' };
  }

  private promised() { return [...this.flights.values()].map(flight => ({ x: flight.to.x, z: flight.to.z })); }

  /** Sends one soldier: checks the soldier, price and landing spot, then commits the jump. False if nothing went. */
  private send() {
    const sim = this.host.sim(), attempt = this.host.attempt(), target = this.target;
    if (!target || this.ended || !this.host.canAct()) return false;
    const spot = landingSpot(sim, this.ground, target, this.promised());
    if (!spot) { this.say('No room left around the X. Move it.'); return false; }
    const camera = this.renderer.camera, to = new THREE.Vector3(spot.x, sim.terrain.heightAt(spot.x, spot.z), spot.z);
    // They are fired out of a cannon arm's muzzle (the arms take turns) and fly to their spot; the flight is timed from
    // the muzzle. Before the arm model is in they leave from just ahead of the ship instead.
    const from = new THREE.Vector3(), dir = new THREE.Vector3();
    const arm = this.scene.shot(camera, from, dir);
    if (arm === undefined) from.copy(camera.position).lerp(to, 0.22);
    const flight = Math.round(jumpFlight(from.distanceTo(to)) / CONFIG.step) * CONFIG.step;
    const jump = attempt.jump(this.weapon, spot.x, spot.z, flight);
    if (!jump) { const candidate = attempt.hatchCandidate(this.weapon); this.say('reason' in candidate ? candidate.reason : 'That soldier could not jump.'); return false; }
    this.flights.set(jump.id, { id: jump.id, weapon: this.weapon, from, dir: arm === undefined ? null : dir, to, start: sim.time, end: sim.time + flight, spin: (jump.id * 2.399963) % (Math.PI * 2) });
    playJumpSound();
    const first = !this.committed;
    this.committed = true;
    this.host.jumped(jump.price, { x: to.x, y: to.y, z: to.z }, first);
    this.refresh(true);
    return true;
  }

  // ---- Frame --------------------------------------------------------------------------------------------------------

  /** Per frame: the held stream, the X, the rack labels, the buzzer and the jumpers in the air. `alpha`: tick fraction. */
  frame(now: number, alpha: number) {
    // The battlefield is seen through the pilot camera, so it draws with that camera's field of view (framing kept).
    this.renderer.setViewFov(this.scene.fovFor(this.renderer.camera.aspect));
    if (this.hold) {
      const due = streamTotal((now - this.hold.at) / 1000);
      for (let n = 0; this.hold.sent < due && n < MAX_PER_FRAME; n++) {
        if (!this.send()) { playDeniedSound(); this.stop(); break; }
        this.hold.sent++;
      }
    }
    this.refresh(false, now);
    const sim = this.host.sim(), time = sim.time + alpha * CONFIG.step;
    for (const [id, flight] of this.flights) if (sim.jumps.landed.has(id) || sim.time >= flight.end + 1e-9 || !sim.jumps.airborne.some(jump => jump.id === id)) this.flights.delete(id);
    this.air.draw([...this.flights.values()], time);
    this.place(now);
  }

  private place(now: number) {
    const canvas = this.renderer.webgl.domElement, width = canvas.clientWidth, height = canvas.clientHeight;
    // The X, flashing on the ground; hidden where the bay hides the ground.
    const target = this.target, screen = target && this.renderer.worldScreen(target.x, target.y, target.z);
    const visible = !!screen && !this.ended && !this.scene.covers(screen.x, screen.y, width, height);
    this.mark.hidden = !visible;
    if (visible) this.mark.style.transform = `translate(${screen!.x}px, ${screen!.y}px)`;
    for (const { weapon, x, y } of this.scene.rackAnchors(width, height)) {
      const label = this.labels.get(weapon)!;
      label.style.transform = `translate(${Math.min(x, width - 4)}px, ${y}px)`;
    }
    // The buzzer is the model's LAUNCH key: the button is an invisible tap area over it.
    // While the cap is out of view, the buzzer is drawn on screen: a green dome in the bottom-right corner, within thumb reach.
    const cap = this.scene.buzzerSpot(width, height);
    this.buzzer.classList.toggle('dome', !cap);
    if (cap) {
      const size = Math.max(BUZZER_MIN_TAP, cap.radius * 2.4);
      Object.assign(this.buzzer.style, { left: `${cap.x - size / 2}px`, top: `${cap.y - size / 2}px`, width: `${size}px`, height: `${size}px` });
    } else {
      const size = DOME_SIZE, left = width - size - 16, top = height - size - 22;
      Object.assign(this.buzzer.style, { left: `${left}px`, top: `${top}px`, width: `${size}px`, height: `${size}px` });
    }
    if (this.message.textContent && now > this.messageUntil) this.say('');
  }

  /** Re-reads what the next jump would be. Cheap work every frame; the landing check at most every 150 ms unless forced. */
  private refresh(force: boolean, now = performance.now()) {
    if (force || now - this.readyAt > 150) { this.ready = this.evaluate(); this.readyAt = now; }
    const attempt = this.host.attempt(), aboard = attempt.reserve;
    for (const [weapon, label] of this.labels) {
      const upgrade = UPGRADES.find(item => item.kind === 'weapon' && item.weapon === weapon);
      const carriers = aboard.filter(s => s.inventory & (1 << weapon)).length;
      const locked = !!upgrade && !this.unlocked(upgrade.id) && !carriers;
      const price = upgrade ? CAMPAIGN_PRICES[upgrade.id as keyof typeof CAMPAIGN_PRICES] : 0;
      const status = locked ? 'Locked' : carriers ? `${carriers} aboard` : upgrade ? `Buy · ${price} cr` : 'None aboard';
      const text = `<small>${status}</small>`;
      if (label.innerHTML !== text) label.innerHTML = text;
      label.classList.toggle('selected', weapon === this.weapon);
      label.classList.toggle('locked', locked);
      label.setAttribute('aria-pressed', String(weapon === this.weapon));
      label.setAttribute('aria-label', `${WEAPON_NAMES[weapon]}, ${status}`);
    }
    this.buzzer.setAttribute('aria-disabled', String(!this.ready.ok));
    this.scene.setBuzzer(this.ready.ok, !!this.hold);
    this.buzzer.title = this.ready.ok ? 'Press to send one soldier; hold to send a stream.' : this.ready.reason;
  }

  private say(text: string) {
    this.message.textContent = text;
    this.message.hidden = !text;
    this.messageUntil = performance.now() + MESSAGE_MS;
  }

  dispose() {
    this.stop();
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
