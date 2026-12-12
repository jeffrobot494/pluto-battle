import { VEHICLE_TYPES, vehicleTypeOf } from './vehicle-types.ts';
import { crewSizeOk } from './vehicle-crew.ts';
import { ownedVehicles, crewAssignmentIssue } from './owned-vehicles.ts';
import { playDeniedSound } from './ui-sounds.ts';
import type { GroundPoint } from './battle-input.ts';
import type { Position } from './content.ts';
import { clampRank, type GameSettings, type TouchControlStyle } from './game-settings.ts';
import { ArmyPreview, claimZones, deployedCount, enemyClearance, formationReach, insideClearance, startPositions, zoneCapacity,
  type CountedSpawn, type MissionArmy, type PreparedMission, type PreviewPlacement, type SpawnZone } from './mission.ts';
import { deploymentClusters, type DeploymentCluster } from './deployment-clusters.ts';
import { MAX_SLOPE } from './terrain.ts';
import type { BattleRenderer, GroundRing } from './renderer.ts';
import type { SquadRecord } from './squads.ts';
import { JUST_TAP } from './just-tap.ts';
import { squadGoButton } from './squad-go-button.ts';
import { hints } from './hints.ts';
import { defaultDeployCategory, soldiersByCategory, unlockedDeployCategories, type DeployCategory } from './deploy-categories.ts';
import { soldierTypeIconSvg } from './ui-icons.ts';
import type { UpgradeId } from './upgrades.ts';
import type { DeployRamp } from './deploy-ramp.ts';

/** Seconds per lap of the ?ramp prototype's gunship orbit around the level. */
const GUNSHIP_LAP = 90;

export interface DeployPlan { zones: SpawnZone[]; zone: number; counts?: number[] }

export const SCALE_ZONE_HINT = 'Tap open ground to start a zone. Pinch or scroll to resize, then tap inside it to place.';

export class DeployPhase {
  readonly preview: ArmyPreview;
  readonly tap = (point: GroundPoint | null) => this.placeTapGroup(point);
  private readonly panel: HTMLElement;
  private readonly header: HTMLElement;
  private readonly labels: HTMLElement;
  private readonly squadPanel: HTMLElement;
  /** Soldier type buttons (deploy-categories.ts): taps and drawn zones deploy only the selected type. */
  private readonly categoryBar: HTMLElement;
  private readonly categories: DeployCategory[];
  private category?: string;
  private selectedSquad?: string;
  private pins: { element: HTMLElement; point: GroundPoint; offset?: number }[] = [];
  /** Connected clusters of deployed placements, each with one shared remove button (recomputed on every deployment change). */
  clusters: DeploymentCluster<PreviewPlacement>[] = [];
  private readonly starts: Position[];
  private readonly circles: ReturnType<typeof enemyClearance>;
  private draft?: { point: GroundPoint; at?: number; limit: number; claimed: Set<number>; zone?: SpawnZone };
  private saving = false;
  private savingPlan?: Promise<boolean>;
  private pendingPlan?: DeployPlan;
  private launching = false;
  private disposed = false;
  private placementObserved = false;
  /** Extra ground rings drawn with the enemy clearance circles (queued deploy orders). */
  private markers: readonly GroundRing[] = [];
  /** Dev-only visual prototype (?ramp): the dropship's open rear ramp in the foreground, for this screen only. */
  private ramp?: DeployRamp;

  constructor(host: HTMLElement, private renderer: BattleRenderer, private mission: PreparedMission, private army: MissionArmy,
    private plan: DeployPlan, private settings: GameSettings, _controlStyle: TouchControlStyle, private start: (spawn: CountedSpawn) => void,
    private onPlan?: (plan: DeployPlan) => Promise<void>, private squads: readonly SquadRecord[] = [],
    private observe?: { placed(count: number): void; deployClicked(): void; cleared?(): void },
    unlocked: (id: UpgradeId) => boolean = () => true) {
    const { level } = mission;
    // Vite drops this branch, the module and its GLB from release builds (import.meta.env.DEV is false there).
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('ramp')) void import('./deploy-ramp.ts').then(({ DeployRamp }) => {
      if (this.disposed) return;
      this.ramp = new DeployRamp(); renderer.foreground = this.ramp;
      // Gunship view: the battlefield camera slowly circles the level's centre, banking left (counterclockwise seen from
      // above, as an AC-130 orbits), one lap per GUNSHIP_LAP seconds. Dragging still works; the orbit resumes after.
      renderer.resetCamera();
      renderer.controls.autoRotate = true; renderer.controls.autoRotateSpeed = -60 / GUNSHIP_LAP;
    });
    if (settings.squadGoOrders !== false) for (const zone of plan.zones) if (zone.squadId) zone.go ??= false;
    this.preview = new ArmyPreview(mission, army);
    this.starts = startPositions(level);
    this.circles = enemyClearance(level);
    if (plan.counts?.length !== this.starts.length) plan.counts = this.starts.map(() => 0);
    this.labels = document.createElement('div');
    this.labels.className = 'deploy-labels';
    host.querySelector('#viewport')!.append(this.labels);
    this.panel = document.createElement('section');
    this.panel.className = 'deploy-panel';
    this.panel.setAttribute('aria-label', 'Deploy army');
    // Idle walkers are stock (crews are formed in the squad hangar) and stay out of battle, so only crewed ones are listed.
    const walkers = ownedVehicles(army).filter(v => VEHICLE_TYPES[vehicleTypeOf(v.type)].crew.full && v.crew.length);
    const issues = walkers.map(v => crewAssignmentIssue(army, v, v.crew, { ...mission.sim.tuning, walkerMinCrewRank: mission.sim.vehicles.walkerMinCrewRank })).filter(Boolean);
    this.panel.innerHTML = `<p data-walker-status role="status">${walkers.length ? `${walkers.length} walkers · ${walkers.filter(v => crewSizeOk(vehicleTypeOf(v.type), v.crew.length)).length * 2} assigned operators` : ''}${issues.length ? ' · ' + issues.join(' ') : ''}</p><p class="deploy-error" role="alert" data-error hidden></p>
      <div class="deploy-actions"><button type="button" data-clear-all>Clear All</button><button type="button" class="primary" data-deploy>Deploy</button></div>`;
    host.append(this.panel);
    // Top bar: Back on the left (the battle handles it, since it owns leaving), the reserve count in the middle; the audio
    // button covers the right corner.
    this.header = document.createElement('div');
    this.header.className = 'deploy-header';
    this.header.innerHTML = `<button type="button" class="deploy-back" data-deploy-back>Back</button>
      <p class="deploy-remaining" role="status">Soldiers remaining: <strong data-remaining></strong></p>`;
    host.append(this.header);
    this.squadPanel = document.createElement('section');
    this.squadPanel.className = 'deploy-squads'; this.squadPanel.setAttribute('aria-label', 'Squads');
    const heading = document.createElement('h2'); heading.textContent = 'Squads'; this.squadPanel.append(heading);
    const roster = document.createElement('div'); roster.className = 'deploy-squad-buttons'; this.squadPanel.append(roster);
    for (const squad of squads) {
      const button = document.createElement('button'); button.type = 'button'; button.dataset.squad = squad.id;
      button.setAttribute('aria-label', squad.name); button.setAttribute('aria-pressed', 'false');
      const name = document.createElement('span'); name.textContent = squad.name;
      const count = document.createElement('small'); count.textContent = `${squad.members.length} soldiers`;
      button.append(name, count); roster.append(button);
    }
    // Hidden for now: the squads panel is coming back in a different spot. Until then a tap places any soldier, squad or not.
    this.squadPanel.hidden = true; host.append(this.squadPanel);
    // Soldier types, bottom-left: a button per unlocked type, counting who of that type is still undeployed.
    this.categories = unlockedDeployCategories(unlocked);
    this.categoryBar = document.createElement('nav');
    this.categoryBar.className = 'deploy-categories'; this.categoryBar.setAttribute('aria-label', 'Soldier types');
    // Laser rifles get no button (hidden for now): they stay the default type, and tapping the selected type returns to it.
    for (const category of this.categories) {
      if (category.id === 'rifle') continue;
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.category = category.id; button.title = category.name;
      button.setAttribute('aria-pressed', 'false');
      button.innerHTML = `${soldierTypeIconSvg(category.icon)}<strong data-count></strong>`;
      this.categoryBar.append(button);
    }
    host.append(this.categoryBar);
    this.categoryBar.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button[data-category]');
      if (!button || button.disabled || this.launching) return;
      this.category = this.category === button.dataset.category
        ? defaultDeployCategory(this.categories.filter(c => c.id !== button.dataset.category),this.categoryCounts())
        : button.dataset.category;
      this.fail(''); this.refresh();
    });
    this.squadPanel.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button[data-squad]');
      if (!button || button.disabled || this.launching) return;
      this.selectedSquad = this.selectedSquad === button.dataset.squad ? undefined : button.dataset.squad;
      this.draft = undefined; this.renderer.setZone(null); this.fail(''); this.refresh();
    });
    this.panel.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button');
      if (!button || this.saving) return;
      if (button.hasAttribute('data-deploy')) { void this.launch(); return; }
      if (button.hasAttribute('data-clear-all')) {
        this.selectedSquad = undefined;
        this.draft = undefined;
        this.renderer.setZone(null);
        this.plan.zones.length = 0;
        this.plan.counts!.fill(0);
        this.observe?.cleared?.();
        void this.changed();
        return;
      }
    });
    this.show();
    this.pinZones();
    this.category = defaultDeployCategory(this.categories, this.categoryCounts());
    this.refresh();
    hints.screenShown('Deploy', {}, level.id);
  }

  private find<T extends HTMLElement = HTMLElement>(selector: string) { return this.panel.querySelector<T>(selector)!; }
  private spawn(): CountedSpawn { return { counts: [...this.plan.counts!], zones: this.plan.zones.map(zone => ({ ...zone })) }; }
  private reserve() { return this.army.soldiers.length - deployedCount(this.spawn(), this.army.soldiers.length); }
  /** Each soldier type's undeployed soldiers (squad members held back while the squads panel shows). */
  private undeployed() {
    const assigned = new Set(this.squadPanel.hidden ? [] : this.squads.flatMap(q => q.members)), placed = new Set([...this.preview.records.values()].map(s => s.id));
    return soldiersByCategory(this.army.soldiers.filter(s => !assigned.has(s.id) && !placed.has(s.id)), this.categories);
  }
  private categoryCounts() { return new Map([...this.undeployed()].map(([id, soldiers]) => [id, soldiers.length])); }
  /** The selected type's undeployed soldiers, the next to deploy first. */
  private selectedPool() { return this.category ? this.undeployed().get(this.category) ?? [] : []; }
  /**
   * Plans saved before soldier types name no soldiers in their zones, so their picks would shift whenever another group
   * names its own. Pins each such zone to the soldiers it shows now; the next save keeps them.
   */
  private pinZones() {
    if (this.preview.failure) return;
    for (const key of this.preview.placements) {
      const zone = key.kind === 'zone' ? this.plan.zones[key.index] : undefined;
      if (!zone || zone.soldierIds || key.simIds.length !== zone.count) continue;
      zone.soldierIds = key.simIds.map(id => this.preview.records.get(id)!.id);
    }
  }
  private world(point: Position): GroundPoint {
    const { level, sim } = this.mission, x = (point.x / 50 - 1) * level.width / 2, z = (point.z / 50 - 1) * level.length / 2;
    return { x, z, y: sim.terrain.heightAt(x, z) };
  }
  private show(rebuild = true) {
    if (rebuild) this.preview.show(this.spawn());
    this.renderer.setSoldierRanks(this.mission.sim, id => {
      const soldier = this.preview.records.get(id);
      if (soldier) this.mission.sim.vehicles.crewRank[this.mission.sim.byId.get(id)!] = clampRank(this.settings, soldier.level);
      return soldier ? clampRank(this.settings, soldier.level) : 0;
    });
    this.drawEnemyInfo();
    this.refresh();
  }
  private drawEnemyInfo() {
    this.drawRings();
    this.labels.replaceChildren();
    this.pins = this.mission.level.groups.map(group => {
      const element = document.createElement('span');
      element.className = 'deploy-label enemy';
      element.setAttribute('aria-hidden', 'true');
      element.textContent = `${group.name} · ${group.count}`;
      element.hidden = true;
      this.labels.append(element);
      return { element, point: this.world(group.position) };
    });
    this.clusters = this.deploymentClusters();
    const goOrders = this.settings.squadGoOrders !== false, arrows: typeof this.pins = [];
    for (const cluster of this.clusters) {
      const marker = document.createElement('div');
      marker.className = 'deploy-remove-pins';
      marker.hidden = true;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'deploy-remove';
      button.setAttribute('aria-label', `Remove connected group, ${cluster.soldiers} ${cluster.soldiers === 1 ? 'soldier' : 'soldiers'}`);
      button.innerHTML = '<span aria-hidden="true">×</span>';
      button.addEventListener('click', () => {
        if (this.saving || this.launching) return;
        this.removeCluster(cluster.keys);
      });
      marker.append(button);
      this.labels.append(marker);
      this.pins.push({ element: marker, point: cluster.center });
      if (!goOrders) continue;
      // Each squad keeps its own Go arrow beside its own soldiers; the shared X stays on the cluster's center.
      for (const key of cluster.keys) {
        const zone = key.kind === 'zone' ? this.plan.zones[key.index] : undefined;
        if (!zone?.squadId) continue;
        const name = this.squads.find(s => s.id === zone.squadId)?.name ?? 'squad';
        const go = squadGoButton(`Go ${name}`);
        go.setAttribute('aria-pressed', String(zone.go === true));
        go.addEventListener('click', () => {
          if (this.saving || this.launching) return;
          zone.go = !zone.go;
          void this.changed();
        });
        const pin = document.createElement('div');
        pin.className = 'deploy-remove-pins deploy-go-pin';
        pin.hidden = true;
        pin.append(go);
        this.labels.append(pin);
        arrows.push({ element: pin, point: this.placementCenter(key) ?? this.world(zone), offset: 44 });
      }
    }
    // After every X, so arrows step around all of them.
    this.pins.push(...arrows);
  }
  /** Average position of a placement's soldiers, or undefined when none stand. */
  private placementCenter(key: PreviewPlacement) {
    const { sim } = this.mission;
    let x = 0, y = 0, z = 0, n = 0;
    for (const id of key.simIds) {
      const slot = sim.byId.get(id);
      if (slot === undefined) continue;
      x += sim.x[slot]; y += sim.y[slot]; z += sim.z[slot]; n++;
    }
    return n ? { x: x / n, y: y / n, z: z / n } : undefined;
  }
  private deploymentClusters() {
    const { sim } = this.mission, placements = this.preview.placements.filter(key =>
      key.kind === 'zone' ? key.index < this.plan.zones.length : !!this.plan.counts![key.index]);
    return deploymentClusters(placements.map(key => ({
      key,
      soldiers: key.simIds.flatMap(id => { const slot = sim.byId.get(id); return slot === undefined ? [] : [{ x: sim.x[slot], y: sim.y[slot], z: sim.z[slot] }]; }),
      anchor: this.world(key.kind === 'zone' ? this.plan.zones[key.index] : this.starts[key.index]),
    })), { dx: sim.terrain.dx, dz: sim.terrain.dz, maxSlope: MAX_SLOPE });
  }
  /** Removes every placement of a cluster, then rebuilds and saves once. */
  private removeCluster(keys: readonly PreviewPlacement[]) {
    const zones = new Set(keys.filter(key => key.kind === 'zone').map(key => key.index));
    for (const key of keys) if (key.kind === 'start') this.plan.counts![key.index] = 0;
    const kept = this.plan.zones.filter((_, index) => !zones.has(index));
    this.plan.zones.length = 0; this.plan.zones.push(...kept);
    void this.changed();
  }
  private drawRings() {
    this.renderer.setRings([...this.circles.map(circle => ({ ...this.world(circle), radius: circle.radius, color: '#ff8a6a', fill: .7 })), ...this.markers]);
  }
  /** Shows `rings` on the ground beside the enemy formations' clearance circles. */
  setMarkers(rings: readonly GroundRing[]) { this.markers = rings; this.drawRings(); }
  private refresh() {
    const reserve = this.reserve(), count = this.army.soldiers.length - reserve;
    this.header.querySelector('[data-remaining]')!.textContent = String(reserve);
    const locked = this.saving || (!!this.draft && this.draft.at === undefined);
    for (const button of this.labels.querySelectorAll<HTMLButtonElement>('.deploy-remove, .squad-go')) button.disabled = locked;
    this.panel.hidden = count < 1;
    this.find<HTMLButtonElement>('[data-clear-all]').disabled = locked || (!this.plan.zones.length && !this.plan.counts!.some(count => count > 0));
    const launch = this.find<HTMLButtonElement>('[data-deploy]');
    launch.disabled = locked || count < 1 || !!this.preview.failure;
    launch.textContent = 'Deploy';
    this.fail(this.preview.failure ?? '');
    const counts = this.categoryCounts();
    for (const button of this.categoryBar.querySelectorAll<HTMLButtonElement>('button[data-category]')) {
      const category = this.categories.find(c => c.id === button.dataset.category)!, count = counts.get(category.id) ?? 0;
      button.querySelector('[data-count]')!.textContent = String(count);
      button.disabled = count < 1;
      button.setAttribute('aria-pressed', String(this.category === category.id));
      button.setAttribute('aria-label', `${category.name}, ${count} undeployed`);
    }
    const placed = new Set([...this.preview.records.values()].map(s => s.id));
    for (const button of this.squadPanel.querySelectorAll<HTMLButtonElement>('button[data-squad]')) {
      const squad = this.squads.find(q => q.id === button.dataset.squad)!;
      const used = squad.members.filter(id => placed.has(id)).length;
      button.disabled = this.launching || !squad.members.length || used > 0;
      button.setAttribute('aria-pressed', String(this.selectedSquad === squad.id));
      button.querySelector('small')!.textContent = used === squad.members.length ? 'Placed' : used ? `${used} placed` : `${squad.members.length} soldiers`;
    }
  }

  /** A placement the player tried that cannot happen: show why, with the denied sound. */
  private deny(message: string) {
    this.fail(message);
    playDeniedSound();
  }
  fail(message: string) {
    const error = this.find('[data-error]');
    error.textContent = message;
    error.hidden = !message;
  }
  setControlStyle(_style: TouchControlStyle) {
    this.drawEnemyInfo();
    this.refresh();
  }
  private async changed(placement = false) {
    this.show();
    if (placement) this.observePlacement();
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
    this.observe?.deployClicked();
    this.launching = true;
    const saved = await this.save();
    this.launching = false;
    if (saved && !this.disposed) this.start(this.spawn());
  }

  private placeTapGroup(point: GroundPoint | null) {
    if (this.launching) return true;
    const squad = this.squads.find(q => q.id === this.selectedSquad);
    // A tap deploys up to a batch of the selected soldier type only: a short batch is never topped up with other types.
    const available = this.selectedPool().slice(0, JUST_TAP.deploymentCount).map(s => s.id);
    if (!squad && !available.length) { this.deny('No soldiers of this type are left. Choose another type.'); return true; }
    const group = squad ? this.preview.placeIdentifiedGroup(this.spawn(), point, [...squad.members], squad.id)
      : this.preview.placeIdentifiedGroup(this.spawn(), point, available, undefined, true);
    if (typeof group === 'string') this.deny(group);
    else {
      if (squad && this.settings.squadGoOrders !== false) group.go = false;
      this.plan.zones.push(group);
      this.selectedSquad = undefined;
      this.show(false);
      this.observePlacement();
      void this.save();
      hints.notify('soldier_deployed');
    }
    return true;
  }

  /** A real preview placement, not a tap/zone draft or a restored plan on initial mount. */
  private observePlacement() {
    const count = this.preview.records.size;
    if (this.placementObserved || this.preview.failure || count < 1) return;
    this.placementObserved = true;
    this.observe?.placed(count);
  }

  private draftZone(point: GroundPoint, at?: number) {
    const { level } = this.mission;
    if (this.selectedSquad || this.saving || level.spawnMode !== 'free' || !this.selectedPool().length || this.preview.failure) return;
    if (insideClearance(level, point.x, point.z, this.circles)) { this.deny('Choose ground outside the enemy formations.'); return; }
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
    if (draft.limit <= 0) { this.deny('Choose ground outside the enemy formations.'); return; }
    this.draft = draft;
    this.refresh();
    return draft.limit;
  }
  scaleRadius(radius: number) {
    const draft = this.draft;
    if (!draft) return 0;
    const { level } = this.mission, { point, claimed } = draft;
    const count = Math.min(this.selectedPool().length, zoneCapacity(this.preview.freeNodes, point.x, point.z, radius, claimed));
    draft.zone = { x: (point.x / (level.width / 2) + 1) * 50, z: (point.z / (level.length / 2) + 1) * 50, radius, count };
    this.renderer.setZone(point, radius, '#c9ef97');
    if (draft.at === undefined && count) this.fail('');
    return count;
  }
  scaleCommit() {
    if (!this.draft?.zone?.count) { this.deny('Resize the zone to fit at least one soldier.'); return false; }
    this.holdEnd(true);
    return true;
  }
  holdEnd(commit: boolean) {
    const draft = this.draft, zone = draft?.zone;
    this.draft = undefined;
    this.renderer.setZone(null);
    if (commit && zone?.count) {
      // A drawn zone takes the selected type's next soldiers by name, as a tap does.
      const soldierIds = this.selectedPool().slice(0, zone.count).map(s => s.id);
      if (!soldierIds.length) { this.refresh(); return; }
      this.plan.zones.push({ ...zone, count: soldierIds.length, soldierIds });
      void this.changed(true); hints.notify('soldier_deployed');
    }
    else if (draft && draft.at === undefined) this.refresh();
  }
  frame(now: number) {
    const draft = this.draft;
    if (draft?.at !== undefined) {
      const seconds = (now - draft.at) / 1000 * this.mission.sim.tuning.zoneSpeed;
      this.scaleRadius(Math.min(draft.limit, .8 + 2.5 * seconds + seconds * seconds));
    }
    // Remove buttons hold their cluster centers; a Go arrow beside its squad steps right past any control it would cover.
    const taken: { x: number; y: number }[] = [];
    for (const { element, point, offset } of this.pins) {
      const screen = this.renderer.worldScreen(point.x, point.y + 1.8, point.z);
      element.hidden = !screen;
      if (!screen) continue;
      let x = screen.x + (offset ?? 0);
      // Each step moves strictly right, past the blocker's far edge, so the loop ends.
      for (let blocker; offset !== undefined && (blocker = taken.find(t => Math.abs(t.x - x) < 43.5 && Math.abs(t.y - screen.y) < 43.5));) x = blocker.x + 44;
      if (element.classList.contains('deploy-remove-pins')) taken.push({ x, y: screen.y });
      element.style.transform = `translate(${x}px, ${screen.y}px) translate(-50%, -100%)`;
    }
  }
  /** Navigation waits for every queued placement, including the latest rapid tap. */
  flush() { return this.savingPlan ?? Promise.resolve(true); }
  dispose() {
    this.disposed = true;
    hints.screenHidden('Deploy');
    this.panel.remove(); this.header.remove(); this.labels.remove(); this.squadPanel.remove(); this.categoryBar.remove();
    this.renderer.setRings([]); this.renderer.setZone(null);
    if (this.ramp) {
      if (this.renderer.foreground === this.ramp) this.renderer.foreground = null;
      this.renderer.controls.autoRotate = false; this.ramp.dispose();
    }
  }
}
