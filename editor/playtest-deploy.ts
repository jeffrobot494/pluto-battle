import type { GroundPoint } from '../src/battle-input.ts';
import { enemyCount, type Position } from '../src/content.ts';
import { ARMY_ITEMS } from '../src/equipment.ts';
import { clampRank, rankOf, type GameSettings, type TouchControlStyle } from '../src/game-settings.ts';
import { JUST_TAP_DEPLOY_HINT } from '../src/just-tap.ts';
import { SCALE_ZONE_HINT } from '../src/mission-deploy.ts';
import { ArmyPreview, claimZones, enemyClearance, insideClearance, presetDeployReach, startPositions, zoneCapacity, zoneTotal,
  type MissionArmy, type PlayerSpawn, type PreparedMission, type SpawnZone } from '../src/mission.ts';
import type { BattleRenderer, GroundRing } from '../src/renderer.ts';

import './playtest-deploy.css';

export interface PlaytestDeployPlan { zones: SpawnZone[]; zone: number }

/** Drawn zones grow with hold time (world units): about 4u, ~120 soldiers, after one second. */
const growth = (seconds: number) => 0.8 + 2.5 * seconds + seconds * seconds;
const html = (value: unknown) => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
const GREEN = '#c9ef97', RED = '#ff8a6a', CLEAR = '#ffc1a3', MUTED = '#f4edf9';

interface Label { element: HTMLElement; x: number; z: number }
interface Hold { x: number; z: number; at?: number; radius: number; count: number; limit: number; claimed: Set<number> }

/**
 * Before a mission battle: the real battlefield with the enemy in place, where the player deploys their army.
 * Free levels: draw a spawn zone outside the red rings; the army preview updates as the zone changes size.
 * Choice levels: tap a zone (or pick it from the list). Fixed levels: the army stands at the level's spawn.
 * The caller owns input, the camera and the render loop, and forwards taps, holds and frames here.
 */
export class PlaytestDeployPhase {
  readonly preview: ArmyPreview;
  readonly panel: HTMLElement;
  private readonly labels: HTMLElement;
  private readonly circles: ReturnType<typeof enemyClearance>;
  private labelPins: Label[] = [];
  private holdLabel?: Label;
  private clearing = false;
  private launching = false;
  private hold?: Hold;

  private readonly renderer: BattleRenderer;
  readonly mission: PreparedMission;
  private readonly army: MissionArmy;
  readonly plan: PlaytestDeployPlan;
  private readonly settings: GameSettings;
  private readonly start: (spawn: PlayerSpawn) => void;

  constructor(host: HTMLElement, renderer: BattleRenderer, mission: PreparedMission, army: MissionArmy,
    plan: PlaytestDeployPlan, settings: GameSettings, private readonly controlStyle: TouchControlStyle, start: (spawn: PlayerSpawn) => void) {
    this.renderer = renderer; this.mission = mission; this.army = army; this.plan = plan; this.settings = settings; this.start = start;
    const { level } = mission, { soldiers, credits, crews } = army, mode = level.spawnMode;
    this.preview = new ArmyPreview(mission, army);
    this.circles = enemyClearance(level);
    if (zoneTotal(plan.zones) > soldiers.length) plan.zones.length = 0;
    if (mode === 'choice') plan.zone = Math.min(Math.max(0, plan.zone), level.zones.length - 1);
    this.panel = document.createElement('section');
    this.panel.className = 'deploy-panel editor-playtest-deploy';
    this.panel.setAttribute('aria-label', 'Deploy army');
    const rank = soldiers.length ? rankOf(settings, Math.min(...soldiers.map(soldier => soldier.level))).name : '';
    this.panel.innerHTML = `<h2>Deploy army</h2>
      <p>${soldiers.length} soldiers · ${credits} credits · ${enemyCount(level)} enemies</p>
      <p class="deploy-muted">${html(rank)} · ${crews.length} truck ${crews.length === 1 ? 'crew' : 'crews'}</p>
      <div class="deploy-kit">${ARMY_ITEMS.map(item => `<span>${soldiers.filter(soldier => soldier.inventory & (1 << item.weapon)).length} ${html(item.name)}</span>`).join('')}</div>
      ${this.drawsGroups ? `<p data-reserve></p><p class="deploy-muted" data-hint aria-live="polite">${this.freeHint()}</p>
        <button type="button" data-clear aria-pressed="false">${this.justTap ? 'Remove group' : 'Clear zone'}</button>`
      : mode === 'choice' ? `<label class="deploy-field">Spawn zone<select data-zone>${level.zones.map((_, i) => `<option value="${i}" ${i === plan.zone ? 'selected' : ''}>Zone ${i + 1}</option>`).join('')}</select></label>
        <p class="deploy-muted">Tap a ring on the battlefield to choose where your army starts.</p>`
      : '<p class="deploy-muted">This level uses a fixed spawn point.</p>'}
      <p class="deploy-error" role="alert" data-error hidden></p>
      <button type="button" class="primary" data-deploy>▶ Deploy</button>`;
    this.labels = document.createElement('div');
    this.labels.className = 'deploy-labels';
    this.labels.setAttribute('aria-hidden', 'true');
    host.querySelector('#viewport')!.append(this.labels, this.panel);
    this.find<HTMLButtonElement>('[data-deploy]').addEventListener('click', () => this.deploy());
    this.panel.querySelector('[data-clear]')?.addEventListener('click', () => {
      this.clearing = !this.clearing;
      const clearHint = this.justTap ? 'Tap a group to remove it.' : 'Tap a spawn zone to clear it.';
      this.refresh(this.clearing ? clearHint : this.justTap ? this.freeHint() : '');
    });
    const picker = this.panel.querySelector<HTMLSelectElement>('[data-zone]');
    picker?.addEventListener('change', () => this.choose(Number(picker.value)));
    this.show();
  }

  private find<T extends HTMLElement = HTMLElement>(selector: string) { return this.panel.querySelector<T>(selector)!; }
  private get justTap() { return this.controlStyle === 'just-tap'; }
  private get drawsGroups() { return this.justTap || this.mission.level.spawnMode === 'free'; }
  private world(point: Position) { const { level } = this.mission; return { x: (point.x / 50 - 1) * level.width / 2, z: (point.z / 50 - 1) * level.length / 2 }; }
  private percent(x: number, z: number) { const { level } = this.mission; return { x: (x / (level.width / 2) + 1) * 50, z: (z / (level.length / 2) + 1) * 50 }; }
  private reserve() { return this.army.soldiers.length - zoneTotal(this.plan.zones); }
  private freeHint() {
    const controls = this.justTap ? JUST_TAP_DEPLOY_HINT : this.controlStyle === 'tap-to-scale' ? SCALE_ZONE_HINT
      : 'Hold the ground outside the red rings to draw a spawn zone. Hold longer for a bigger zone.';
    return `${controls} Soldiers you don't deploy stay in reserve, safe for the next mission. Drag to look around.`;
  }

  /** Where the army starts with the current choices. */
  spawn(): PlayerSpawn {
    const { level } = this.mission;
    return this.drawsGroups ? this.plan.zones.map(zone => ({ ...zone }))
      : level.spawnMode === 'fixed' ? level.spawn : level.zones[this.plan.zone];
  }

  /** Shows the army where the current choices (and a zone being drawn) put it, then redraws rings and labels. */
  private show(rebuild = true) {
    const growing = this.hold && this.hold.count > 0 ? [this.zoneOf(this.hold)] : [];
    if (rebuild) this.preview.show(this.drawsGroups ? [...this.plan.zones, ...growing] : this.spawn());
    this.renderer.setSoldierRanks(this.mission.sim, id => { const record = this.preview.records.get(id); return record ? clampRank(this.settings, record.level) : 0; });
    this.refresh('');
  }
  private zoneOf(hold: Hold): SpawnZone { return { ...this.percent(hold.x, hold.z), radius: hold.radius, count: hold.count }; }

  private refresh(hint: string) {
    const { level } = this.mission, mode = level.spawnMode, rings: GroundRing[] = [];
    const pins: { text: string; point: Position; kind: string }[] = level.groups.map(group => ({ text: `${group.name} · ${group.count}`, point: group.position, kind: 'enemy' }));
    if (this.drawsGroups) {
      for (const circle of this.circles) rings.push({ ...this.world(circle), radius: circle.radius, color: RED, fill: .8 });
      if (this.justTap) for (const start of startPositions(level)) rings.push({ ...this.world(start), radius: presetDeployReach(this.army.soldiers.length), color: GREEN, fill: .6 });
      if (!this.justTap || this.clearing) for (const zone of this.plan.zones) {
        rings.push({ ...this.world(zone), radius: zone.radius, color: this.clearing ? CLEAR : GREEN, fill: 1.5 });
        pins.push({ text: String(zone.count), point: zone, kind: this.clearing ? 'clearing' : 'zone' });
      }
    } else {
      const reach = presetDeployReach(this.army.soldiers.length);
      const starts = mode === 'fixed' ? [level.spawn] : level.zones;
      starts.forEach((point, i) => {
        const chosen = mode === 'fixed' || i === this.plan.zone;
        rings.push({ ...this.world(point), radius: reach, color: chosen ? GREEN : MUTED, opacity: chosen ? 1 : .55, fill: chosen ? 1.5 : .6 });
        if (mode === 'choice') pins.push({ text: `Zone ${i + 1}`, point, kind: chosen ? 'zone' : 'other' });
      });
    }
    this.renderer.setRings(rings);
    this.labels.replaceChildren();
    this.labelPins = pins.map(pin => this.pin(pin.text, pin.kind, this.world(pin.point)));
    this.holdLabel = undefined;
    if (this.drawsGroups) {
      // Any number of soldiers from one up may deploy; the rest stay in reserve for the next mission.
      const reserve = this.reserve(), total = this.army.soldiers.length, committed = total - reserve;
      const unit = this.justTap ? 'group' : 'zone';
      const zones = `${this.plan.zones.length} ${unit}${this.plan.zones.length === 1 ? '' : 's'}`;
      this.find('[data-reserve]').textContent = !committed ? `No soldiers deployed · all ${total} in reserve`
        : reserve ? `${committed} of ${total} soldiers deployed in ${zones} · ${reserve} stay in reserve`
        : `All ${total} soldiers deployed in ${zones}`;
      if (hint) this.find('[data-hint]').textContent = hint;
      const scaling = !!this.hold && this.hold.at === undefined;
      const clear = this.find<HTMLButtonElement>('[data-clear]');
      clear.setAttribute('aria-pressed', String(this.clearing)); clear.disabled = scaling || (!this.plan.zones.length && !this.clearing);
      const launch = this.find<HTMLButtonElement>('[data-deploy]');
      launch.disabled = this.launching || scaling || !committed;
      launch.title = scaling ? 'Place or cancel the draft zone first.' : committed ? '' : this.justTap ? 'Place a group first.' : 'Draw a spawn zone first.';
    }
  }
  private pin(text: string, kind: string, at: { x: number; z: number }): Label {
    const element = document.createElement('span');
    element.className = `deploy-label ${kind}`; element.textContent = text;
    this.labels.append(element);
    return { element, ...at };
  }

  /** Shows a deployment error, such as a spawn without room for the whole army. */
  fail(message: string) {
    this.launching = false;
    const error = this.find('[data-error]');
    error.textContent = message; error.hidden = !message;
    const launch = this.find<HTMLButtonElement>('[data-deploy]');
    launch.textContent = '▶ Deploy';
    if (!this.drawsGroups) launch.disabled = false;
    else this.refresh('');
  }
  private deploy() {
    const launch = this.find<HTMLButtonElement>('[data-deploy]');
    if (launch.disabled) return;
    this.launching = true;
    launch.disabled = true; launch.textContent = 'Preparing battle…';
    this.find('[data-error]').hidden = true;
    // Let the button repaint before the battle is built.
    requestAnimationFrame(() => requestAnimationFrame(() => this.start(this.spawn())));
  }
  private choose(zone: number) {
    this.plan.zone = zone;
    const picker = this.panel.querySelector<HTMLSelectElement>('[data-zone]');
    if (picker) picker.value = String(zone);
    this.show();
  }

  /** A tap on the battlefield. True when deployment used it (a zone chosen or cleared); otherwise the caller may inspect a soldier. */
  tap(point: GroundPoint | null) {
    const { level } = this.mission;
    if (this.justTap && !this.clearing) {
      if (this.launching) return true;
      const group = this.preview.placeTapGroup(this.plan.zones, point);
      if (typeof group === 'string') this.fail(group);
      else {
        this.plan.zones.push(group);
        this.find('[data-error]').hidden = true;
        this.show(false);
      }
      return true;
    }
    if (!point) return false;
    if (!this.justTap && level.spawnMode === 'choice') {
      const reach = presetDeployReach(this.army.soldiers.length);
      const zone = level.zones.findIndex(start => { const c = this.world(start); return Math.hypot(c.x - point.x, c.z - point.z) <= reach; });
      if (zone >= 0 && zone !== this.plan.zone) { this.choose(zone); return true; }
      return false;
    }
    if (!this.drawsGroups || !this.clearing || this.launching) return false;
    let index = this.plan.zones.length - 1;
    for (; index >= 0; index--) { const zone = this.plan.zones[index], c = this.world(zone); if (Math.hypot(c.x - point.x, c.z - point.z) <= zone.radius) break; }
    if (index < 0) { this.refresh(this.justTap ? 'Tap a group to remove it.' : 'Tap inside a spawn zone to clear it.'); return true; }
    const [removed] = this.plan.zones.splice(index, 1);
    this.clearing = false;
    this.show();
    this.refresh(`${removed.count} soldiers returned to the reserve.`);
    return true;
  }

  /** A still press became a hold on the ground. */
  holdStart(point: GroundPoint) {
    this.startDraft(point, performance.now());
  }
  scaleStart(point: GroundPoint) {
    const hold = this.startDraft(point);
    if (!hold) return;
    this.refresh(this.freeHint());
    return hold.limit;
  }
  private startDraft(point: GroundPoint, at?: number) {
    const { level } = this.mission;
    if (level.spawnMode !== 'free') return;
    if (this.clearing) { this.refresh('Tap a spawn zone to clear it, or press Clear zone again to stop.'); return; }
    if (!this.reserve()) { this.refresh('Every soldier is deployed. Clear a zone to free some.'); return; }
    // The zone may not grow into an enemy ring.
    const limit = Math.min(...this.circles.map(c => { const w = this.world(c); return Math.hypot(w.x - point.x, w.z - point.z) - c.radius; }), Math.hypot(level.width, level.length));
    if (limit <= 0) { this.refresh('Too close to the enemy. Draw zones outside the red rings.'); return; }
    this.hold = { x: point.x, z: point.z, at, radius: 0, count: 0, limit, claimed: claimZones(level, this.preview.freeNodes, this.plan.zones) };
    if (at !== undefined) this.holdLabel = this.pin('0', 'zone', point);
    return this.hold;
  }
  scaleRadius(radius: number) {
    const hold = this.hold;
    if (!hold) return 0;
    const before = hold.count;
    hold.radius = radius;
    hold.count = Math.min(this.reserve(), zoneCapacity(this.preview.freeNodes, hold.x, hold.z, radius, hold.claimed));
    if (hold.count !== before) this.show();
    if (hold.count && !before) this.find('[data-hint]').textContent = this.freeHint();
    return hold.count;
  }
  scaleCommit() {
    if (!this.hold?.count) { this.find('[data-hint]').textContent = 'Resize the zone to fit at least one soldier.'; return false; }
    this.holdEnd(true);
    return true;
  }
  holdEnd(commit: boolean) {
    const hold = this.hold;
    if (!hold) return;
    if (commit && hold.at !== undefined) this.grow(hold, hold.at, performance.now());
    this.hold = undefined;
    this.renderer.setZone(null);
    if (commit && hold.count > 0) {
      this.plan.zones.push(this.zoneOf(hold));
      this.show();
      this.refresh(`Zone of ${hold.count} soldiers placed.`);
    } else {
      this.show();
      if (commit) this.refresh('No open ground there. Try another spot.');
      else if (hold.at === undefined) this.refresh(this.freeHint());
    }
  }
  private grow(hold: Hold, at: number, now: number) {
    const target = Math.min(hold.limit, growth((now - at) / 1000 * this.mission.sim.tuning.zoneSpeed)), left = this.reserve(), before = hold.count;
    // Grow toward the target in small steps, stopping where the zone first holds the whole reserve.
    while (hold.radius < target && hold.count < left) {
      hold.radius = Math.min(target, hold.radius + .1);
      hold.count = Math.min(left, zoneCapacity(this.preview.freeNodes, hold.x, hold.z, hold.radius, hold.claimed));
    }
    if (hold.count !== before) {
      this.show();
      this.holdLabel = this.pin(String(hold.count), 'zone', hold);
    }
  }

  /** Per animation frame: grows a zone being drawn and keeps labels over the battlefield. */
  frame(now: number) {
    if (this.hold) {
      if (this.hold.at !== undefined) this.grow(this.hold, this.hold.at, now);
      this.renderer.setZone({ x: this.hold.x, y: 0, z: this.hold.z }, Math.max(.3, this.hold.radius), '#f4ffe6');
    }
    const terrain = this.mission.sim.terrain;
    for (const label of this.holdLabel ? [...this.labelPins, this.holdLabel] : this.labelPins) {
      const screen = this.renderer.worldScreen(label.x, terrain.heightAt(label.x, label.z) + 2.6, label.z);
      label.element.hidden = !screen;
      if (screen) label.element.style.transform = `translate(${Math.round(screen.x)}px, ${Math.round(screen.y)}px) translate(-50%, -100%)`;
    }
  }

  dispose() {
    this.panel.remove(); this.labels.remove();
    this.renderer.setRings([]); this.renderer.setZone(null);
  }
}
