import type { GroundPoint } from './battle-input.ts';
import type { Position } from './content.ts';
import { clampRank, type GameSettings, type TouchControlStyle } from './game-settings.ts';
import { JUST_TAP_DEPLOY_HINT } from './just-tap.ts';
import { ArmyPreview, claimZones, deployedCount, enemyClearance, formationReach, insideClearance, presetDeployReach, startPositions, zoneCapacity,
  type CountedSpawn, type MissionArmy, type PreparedMission, type SpawnZone } from './mission.ts';
import type { BattleRenderer, GroundRing } from './renderer.ts';

export interface DeployPlan { zones: SpawnZone[]; zone: number; counts?: number[] }

export const SCALE_ZONE_HINT = 'Tap open ground to start a zone. Pinch or scroll to resize, then tap inside it to place.';

export class DeployPhase {
  readonly preview: ArmyPreview;
  tap?: (point: GroundPoint | null) => boolean;
  private readonly panel: HTMLElement;
  private readonly labels: HTMLElement;
  private readonly starts: Position[];
  private readonly circles: ReturnType<typeof enemyClearance>;
  private pins: { element: HTMLElement; point: GroundPoint }[] = [];
  private draft?: { point: GroundPoint; at?: number; limit: number; claimed: Set<number>; zone?: SpawnZone };
  private saving = false;
  private savingPlan?: Promise<boolean>;
  private pendingPlan?: DeployPlan;
  private launching = false;
  private disposed = false;

  constructor(host: HTMLElement, private renderer: BattleRenderer, private mission: PreparedMission, private army: MissionArmy,
    private plan: DeployPlan, private settings: GameSettings, private controlStyle: TouchControlStyle, private start: (spawn: CountedSpawn) => void,
    private onPlan?: (plan: DeployPlan) => Promise<void>) {
    const { level } = mission;
    this.preview = new ArmyPreview(mission, army);
    this.starts = startPositions(level);
    this.circles = enemyClearance(level);
    if (plan.counts?.length !== this.starts.length) {
      plan.counts = this.starts.map(() => 0);
      if (controlStyle !== 'just-tap' && this.starts.length && !plan.zones.length) {
        const first = Math.min(this.starts.length - 1, Math.max(0, plan.zone));
        const total = army.soldiers.length;
        plan.counts[first] = this.starts.length === 1 ? total : Math.ceil(total * .60);
        const second = this.starts.findIndex((_, index) => index !== first);
        if (second >= 0) plan.counts[second] = Math.min(total - plan.counts[first], Math.floor(total * .26));
        if (this.preview.show(this.spawn()) < deployedCount(this.spawn(), total)) {
          plan.counts.fill(0);
          for (const index of [first, ...this.starts.keys()].filter((value, i) => i === 0 || value !== first)) {
            let count = total;
            while (count > 0) {
              plan.counts[index] = count;
              const placed = this.preview.show(this.spawn());
              if (placed === count) break;
              count = placed;
            }
            plan.counts[index] = count;
            if (count) break;
          }
        }
      }
    }
    this.labels = document.createElement('div');
    this.labels.className = 'deploy-labels';
    host.querySelector('#viewport')!.append(this.labels);
    this.panel = document.createElement('section');
    this.panel.className = 'deploy-panel';
    this.panel.setAttribute('aria-label', 'Deploy army');
    this.panel.innerHTML = `<div class="deploy-heading"><h2>Starting positions</h2><span data-reserve></span></div>
      <div class="deploy-rows" data-zones></div>
      <p class="mission-muted" data-deploy-hint></p>
      <p class="deploy-error" role="alert" data-error hidden></p>
      <div class="deploy-actions"><button type="button" data-clear-all>Clear All</button><button type="button" class="primary" data-deploy></button></div>`;
    host.append(this.panel);
    this.panel.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button');
      if (!button || this.saving) return;
      if (button.hasAttribute('data-deploy')) { void this.launch(); return; }
      if (button.hasAttribute('data-clear-all')) {
        this.draft = undefined;
        this.renderer.setZone(null);
        this.plan.zones.length = 0;
        this.plan.counts!.fill(0);
        void this.changed();
        return;
      }
      if (button.dataset.zone !== undefined) {
        const index = Number(button.dataset.zone), delta = Number(button.dataset.delta);
        this.plan.counts![index] = Math.max(0, this.plan.counts![index] + (delta > 0 ? Math.min(delta, this.reserve()) : delta));
        void this.changed().then(() => this.panel.querySelector<HTMLButtonElement>(`[data-zone="${index}"][data-delta="${delta}"]:enabled`)?.focus());
      }
    });
    this.configureControlStyle();
    this.show();
  }

  private find<T extends HTMLElement = HTMLElement>(selector: string) { return this.panel.querySelector<T>(selector)!; }
  private spawn(): CountedSpawn { return { counts: [...this.plan.counts!], zones: this.plan.zones.map(zone => ({ ...zone })) }; }
  private reserve() { return this.army.soldiers.length - deployedCount(this.spawn(), this.army.soldiers.length); }
  private world(point: Position): GroundPoint {
    const { level, sim } = this.mission, x = (point.x / 50 - 1) * level.width / 2, z = (point.z / 50 - 1) * level.length / 2;
    return { x, z, y: sim.terrain.heightAt(x, z) };
  }
  private show(rebuild = true) {
    if (rebuild) this.preview.show(this.spawn());
    this.renderer.setSoldierRanks(this.mission.sim, id => {
      const soldier = this.preview.records.get(id);
      return soldier ? clampRank(this.settings, soldier.level) : 0;
    });
    this.drawPins();
    this.refresh();
  }
  private refresh() {
    const reserve = this.reserve(), count = this.army.soldiers.length - reserve;
    const locked = this.saving || (!!this.draft && this.draft.at === undefined);
    this.find('[data-reserve]').textContent = `${reserve} in reserve`;
    this.find('[data-zones]').innerHTML = this.controlStyle === 'just-tap' ? '' : this.plan.counts!.map((count, index) => {
      const label = String.fromCharCode(65 + index);
      return `<div class="deploy-row"><strong>Zone ${label}</strong><div class="deploy-stepper">
        <button type="button" data-zone="${index}" data-delta="-5" aria-label="Remove soldiers from zone ${label}" ${!count || locked ? 'disabled' : ''}>−</button>
        <output>${count}</output><button type="button" data-zone="${index}" data-delta="5" aria-label="Add soldiers to zone ${label}" ${reserve <= 0 || locked ? 'disabled' : ''}>+</button></div></div>`;
    }).join('');
    for (const button of this.labels.querySelectorAll<HTMLButtonElement>('.deploy-remove')) button.disabled = locked;
    this.find<HTMLButtonElement>('[data-clear-all]').disabled = locked || (!this.plan.zones.length && !this.plan.counts!.some(count => count > 0));
    const launch = this.find<HTMLButtonElement>('[data-deploy]');
    launch.disabled = locked || count < 1 || !!this.preview.failure;
    launch.textContent = this.saving ? 'Saving deployment…' : `Deploy ${count} ${count === 1 ? 'soldier' : 'soldiers'}`;
    this.fail(this.preview.failure ?? '');
  }
  private drawPins() {
    const { level } = this.mission, rings: GroundRing[] = [];
    this.labels.replaceChildren();
    this.pins = [];
    const addPin = (element: HTMLElement, point: Position) => {
      element.hidden = true;
      this.labels.append(element);
      this.pins.push({ element, point: this.world(point) });
    };
    const pin = (text: string, point: Position, kind: string) => {
      const element = document.createElement('span');
      element.className = `deploy-label ${kind}`;
      element.textContent = text;
      element.setAttribute('aria-hidden', 'true');
      addPin(element, point);
    };
    // Repeated taps can put several groups at the same point. Give each its own button in the marker.
    const removePins = new Map<string, HTMLElement>();
    const removePin = (point: Position, label: string, aboveLabel: boolean, remove: () => void) => {
      const key = `${point.x},${point.z}`;
      let marker = removePins.get(key);
      if (!marker) {
        marker = document.createElement('div');
        marker.className = 'deploy-remove-pins';
        removePins.set(key, marker);
        addPin(marker, point);
      }
      if (aboveLabel) marker.classList.add('above-label');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'deploy-remove';
      button.setAttribute('aria-label', label);
      button.innerHTML = '<span aria-hidden="true">×</span>';
      button.addEventListener('click', () => {
        remove();
        void this.changed();
      });
      marker.append(button);
    };
    for (const group of level.groups) pin(`${group.name} · ${group.count}`, group.position, 'enemy');
    const justTap = this.controlStyle === 'just-tap';
    if (level.spawnMode === 'free' || justTap) for (const circle of this.circles) rings.push({ ...this.world(circle), radius: circle.radius, color: '#ff8a6a', fill: .7 });
    this.starts.forEach((point, index) => {
      const count = this.plan.counts![index];
      const label = String.fromCharCode(65 + index);
      rings.push({ ...this.world(point), radius: justTap ? presetDeployReach(this.army.soldiers.length) : formationReach(count), color: '#c9ef97', fill: count ? 1.2 : .35 });
      pin(`${label} · ${count}`, point, 'zone');
      if (count) removePin(point, `Remove all soldiers from zone ${label}`, true, () => { this.plan.counts![index] = 0; });
    });
    this.plan.zones.forEach((zone, index) => {
      if (!justTap) {
        rings.push({ ...this.world(zone), radius: zone.radius, color: '#c9ef97', fill: 1.2 });
        pin(`Field ${index + 1} · ${zone.count}`, zone, 'zone');
      }
      removePin(zone, `Remove ${justTap ? 'group' : 'field zone'} ${index + 1}`, !justTap, () => { this.plan.zones.splice(index, 1); });
    });
    this.renderer.setRings(rings);
  }

  fail(message: string) {
    const error = this.find('[data-error]');
    error.textContent = message;
    error.hidden = !message;
  }
  setControlStyle(style: TouchControlStyle) {
    this.controlStyle = style;
    this.configureControlStyle();
    this.drawPins();
    this.refresh();
  }
  private configureControlStyle() {
    const justTap = this.controlStyle === 'just-tap';
    this.tap = justTap ? point => this.placeTapGroup(point) : undefined;
    this.find('[data-deploy-hint]').textContent = justTap ? JUST_TAP_DEPLOY_HINT : this.mission.level.spawnMode !== 'free'
      ? 'The army assigns soldiers to each zone.' : this.controlStyle === 'tap-to-scale' ? SCALE_ZONE_HINT : 'Hold open ground to draw a deployment zone.';
  }
  private async changed() {
    this.show();
    if (!this.preview.failure) await this.save();
  }
  /** Keep accepting taps while the checkpoint is saving, and write the latest plan in order. */
  private save() {
    this.pendingPlan = structuredClone(this.plan);
    return this.savingPlan ??= this.savePending();
  }
  private async savePending() {
    this.saving = true;
    this.refresh();
    await Promise.resolve();
    let error = '';
    while (this.pendingPlan) {
      const plan = this.pendingPlan;
      this.pendingPlan = undefined;
      try { await this.onPlan?.(plan); error = ''; }
      catch (reason) { error = reason instanceof Error ? reason.message : String(reason); }
    }
    this.saving = false;
    this.savingPlan = undefined;
    if (!this.disposed) { this.refresh(); if (error) this.fail(error); }
    return !error;
  }
  private async launch() {
    if (this.find<HTMLButtonElement>('[data-deploy]').disabled) return;
    this.launching = true;
    const saved = await this.save();
    this.launching = false;
    if (saved && !this.disposed) this.start(this.spawn());
  }

  private placeTapGroup(point: GroundPoint | null) {
    if (this.launching) return true;
    const group = this.preview.placeTapGroup(this.spawn(), point);
    if (typeof group === 'string') this.fail(group);
    else {
      this.plan.zones.push(group);
      this.show(false);
      void this.save();
    }
    return true;
  }

  private draftZone(point: GroundPoint, at?: number) {
    const { level } = this.mission;
    if (this.saving || level.spawnMode !== 'free' || !this.reserve() || this.preview.failure) return;
    if (insideClearance(level, point.x, point.z, this.circles)) { this.fail('Choose ground outside the enemy formations.'); return; }
    const limit = Math.min(...this.circles.map(circle => {
      const center = this.world(circle);
      return Math.hypot(point.x - center.x, point.z - center.z) - circle.radius;
    }), Math.hypot(level.width, level.length));
    const occupiedZones = this.starts.map((start, index) => ({ ...start, count: this.plan.counts![index], radius: formationReach(this.plan.counts![index]) }));
    return { point, at, limit, claimed: claimZones(level, this.preview.freeNodes, [...occupiedZones, ...this.plan.zones]) };
  }
  holdStart(point: GroundPoint) {
    this.draft = this.draftZone(point, performance.now());
  }
  scaleStart(point: GroundPoint) {
    const draft = this.draftZone(point);
    if (!draft) return;
    if (draft.limit <= 0) { this.fail('Choose ground outside the enemy formations.'); return; }
    this.draft = draft;
    this.refresh();
    return draft.limit;
  }
  scaleRadius(radius: number) {
    const draft = this.draft;
    if (!draft) return 0;
    const { level } = this.mission, { point, claimed } = draft;
    const count = Math.min(this.reserve(), zoneCapacity(this.preview.freeNodes, point.x, point.z, radius, claimed));
    draft.zone = { x: (point.x / (level.width / 2) + 1) * 50, z: (point.z / (level.length / 2) + 1) * 50, radius, count };
    this.renderer.setZone(point, radius, '#c9ef97');
    if (draft.at === undefined && count) this.fail('');
    return count;
  }
  scaleCommit() {
    if (!this.draft?.zone?.count) { this.fail('Resize the zone to fit at least one soldier.'); return false; }
    this.holdEnd(true);
    return true;
  }
  holdEnd(commit: boolean) {
    const draft = this.draft, zone = draft?.zone;
    this.draft = undefined;
    this.renderer.setZone(null);
    if (commit && zone?.count) { this.plan.zones.push(zone); void this.changed(); }
    else if (draft && draft.at === undefined) this.refresh();
  }
  frame(now: number) {
    const draft = this.draft;
    if (draft?.at !== undefined) {
      const seconds = (now - draft.at) / 1000 * this.mission.sim.tuning.zoneSpeed;
      this.scaleRadius(Math.min(draft.limit, .8 + 2.5 * seconds + seconds * seconds));
    }
    for (const { element, point } of this.pins) {
      const screen = this.renderer.worldScreen(point.x, point.y + 1.8, point.z);
      element.hidden = !screen;
      if (screen) element.style.transform = `translate(${screen.x}px, ${screen.y}px) translate(-50%, -100%)`;
    }
  }
  dispose() {
    this.disposed = true;
    this.panel.remove(); this.labels.remove();
    this.renderer.setRings([]); this.renderer.setZone(null);
  }
}
