import { WEAPONS } from './config.ts';
import { JUMPJET_RANGE } from './equipment.ts';
import { TURRET_RANGE_ERROR } from './tuning.ts';
import { VEHICLE_TYPES, vehicleTypeOf, type VehicleKey } from './vehicle-types.ts';
import { TARGET_KEY, UPGRADE_TARGETS, UPGRADES, type AbilityUpgrade, type Upgrade, type UpgradeId, type UpgradeTarget, type UpgradeTargetId } from './upgrades.ts';

/** A vehicle tile's crew readout: a walker needs every seat filled, a ground vehicle takes one soldier or more. */
function crewLabel(id: string) {
  const type = VEHICLE_TYPES[vehicleTypeOf(id as VehicleKey)], seats = type.seats.length;
  return type.controller === 'walker' || seats === 1 ? `CREW ${seats}` : `CREW 1–${seats}`;
}

/**
 * Mutually exclusive upgrade toggles. Pressing the active one turns it off.
 * A segmented switch picks which army a held zone upgrades.
 */
export class UpgradeMenu {
  readonly element: HTMLElement;
  private current: Upgrade | null = null;
  private currentTarget: UpgradeTarget = UPGRADE_TARGETS[0];
  /** A tap or key on a tile that cannot be used now (disabled or aria-disabled). */
  onDenied = () => {};

  constructor(host: HTMLElement, private readonly onChange: (upgrade: Upgrade | null) => void,
    private readonly allowed: (id: UpgradeId) => boolean = () => true, mission = false) {
    const tile = (u: Upgrade) => `<button class="upgrade-button" data-upgrade="${u.id}" aria-pressed="false" style="--upgrade: ${u.color}" title="${u.kind === 'weapon' ? `${u.name}: ${WEAPONS[u.weapon].range} range` : u.name} (${u.key})" ${allowed(u.id) ? '' : mission ? 'disabled hidden' : 'disabled'}>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${u.icon}</svg>
      <span>${u.label}</span><small>${allowed(u.id) ? u.kind === 'weapon' ? `RNG ${WEAPONS[u.weapon].range}` : u.kind === 'ability' ? 'READY'
        : u.kind === 'gear' ? `JUMP ${JUMPJET_RANGE}` : crewLabel(u.id) : 'Locked'}</small><kbd aria-hidden="true">${u.key}</kbd></button>`;
    host.insertAdjacentHTML('beforeend', `
      <div class="upgrade-controls">
        <div id="upgrade-menu" class="${mission ? 'mission-upgrades' : 'upgrade-menu'}">
          ${mission ? `<div class="mission-equipment-panel"><nav class="mission-abilities" aria-label="Activated abilities">${UPGRADES.filter(u => u.kind === 'ability').map(tile).join('')}</nav>
          <nav class="mission-equipment" aria-label="Equipment purchases">${UPGRADES.filter(u => u.kind !== 'ability').map(tile).join('')}</nav></div>` : `<span class="upgrade-title">UPGRADE</span>
          <div class="upgrade-target" role="radiogroup" aria-label="Zone upgrades (${TARGET_KEY})" title="Army a held zone upgrades (${TARGET_KEY})">
            ${UPGRADE_TARGETS.map(t => `<button role="radio" data-target="${t.id}" aria-checked="${t === this.currentTarget}" style="--target: ${t.color}" title="Zone upgrades ${t.name} (${TARGET_KEY})">${t.label}</button>`).join('')}
          </div>
          <div class="sandbox-upgrade-items">${UPGRADES.map(tile).join('')}</div>`}
        </div>
      </div>`);
    this.element = host.querySelector('#upgrade-menu')!;
    this.element.addEventListener('click', event => {
      const target = (event.target as Element).closest<HTMLButtonElement>('[data-target]');
      if (target) { this.setTarget(target.dataset.target as UpgradeTargetId); return; }
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-upgrade]');
      if (button) this.toggle(button.dataset.upgrade as UpgradeId);
    });
    this.paintTarget();
  }

  get selected() { return this.current; }
  get target() { return this.currentTarget; }
  setTarget(id: UpgradeTargetId) {
    const next = UPGRADE_TARGETS.find(t => t.id === id);
    if (!next || next === this.currentTarget) return;
    this.currentTarget = next; this.paintTarget();
  }
  /** Steps to the next target: Plutonians → Sectoids → both → Plutonians. */
  cycleTarget() {
    const index = UPGRADE_TARGETS.indexOf(this.currentTarget);
    this.setTarget(UPGRADE_TARGETS[(index + 1) % UPGRADE_TARGETS.length].id);
  }
  private paintTarget() {
    for (const button of this.element.querySelectorAll<HTMLButtonElement>('[data-target]')) button.setAttribute('aria-checked', String(button.dataset.target === this.currentTarget.id));
    this.element.style.setProperty('--zone-target', this.currentTarget.color);
  }
  setTruckRange(range: number | null, conflict = range === null) {
    const truckRange = conflict ? null : range;
    for (const kind of VEHICLE_TYPES) {
      if (kind.turret?.range !== 'turret' || !this.allowed(kind.key as UpgradeId)) continue;
      const button = this.element.querySelector<HTMLButtonElement>(`[data-upgrade="${kind.key}"]`);
      if (!button) continue;
      button.title = truckRange === null ? TURRET_RANGE_ERROR : `${kind.name} · turret range ${truckRange.toFixed(2)} u`;
      button.querySelector('small')!.textContent = truckRange === null ? 'CHECK RANGE' : `RNG ${truckRange.toFixed(1)}`;
    }
  }
  /** Ability buttons' readout: seconds left on the cooldown, or `ready(u)` once castable. Cheap to call every HUD tick. */
  setAbilityCooldowns(remaining: (u: AbilityUpgrade) => number, ready: (u: AbilityUpgrade) => string = () => 'READY') {
    for (const u of UPGRADES) {
      if (u.kind !== 'ability') continue;
      const button = this.element.querySelector<HTMLButtonElement>(`[data-upgrade="${u.id}"]`);
      if (!button || button.hidden || !this.allowed(u.id)) continue;
      const left = remaining(u), text = left > 0 ? `${Math.ceil(left)}s` : ready(u), small = button.querySelector('small')!;
      if (small.textContent !== text) small.textContent = text;
      button.classList.toggle('cooling', left > 0);
    }
  }
  toggle(id: UpgradeId) { this.select(this.current?.id === id ? null : id); }
  select(id: UpgradeId | null) {
    const button = id ? this.element.querySelector<HTMLButtonElement>(`[data-upgrade="${id}"]`) : null;
    if (id && (!this.allowed(id) || button?.disabled || button?.getAttribute('aria-disabled') === 'true')) { this.onDenied(); return; }
    const next = UPGRADES.find(u => u.id === id) ?? null;
    if (next === this.current) return;
    this.current = next;
    for (const button of this.element.querySelectorAll<HTMLButtonElement>('[data-upgrade]')) button.setAttribute('aria-pressed', String(button.dataset.upgrade === id));
    this.element.style.setProperty('--active-upgrade', next?.color ?? 'transparent');
    this.onChange(next);
  }
}
