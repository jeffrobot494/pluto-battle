import { WEAPONS } from './config.ts';
import { TURRET_RANGE_ERROR } from './tuning.ts';
import { TARGET_KEY, UPGRADE_TARGETS, UPGRADES, type AbilityUpgrade, type Upgrade, type UpgradeId, type UpgradeTarget, type UpgradeTargetId } from './upgrades.ts';

/**
 * Mutually exclusive upgrade toggles. Pressing the active one turns it off.
 * A segmented switch picks which army a held zone upgrades.
 */
export class UpgradeMenu {
  readonly element: HTMLElement;
  private readonly status: HTMLElement;
  private current: Upgrade | null = null;
  private currentTarget: UpgradeTarget = UPGRADE_TARGETS[0];
  private truckRange: number | null = null;
  private statusTimer = 0;

  constructor(host: HTMLElement, private readonly onChange: (upgrade: Upgrade | null) => void,
    private readonly allowed: (id: UpgradeId) => boolean = () => true, mission = false) {
    const tile = (u: Upgrade) => `<button class="upgrade-button" data-upgrade="${u.id}" aria-pressed="false" style="--upgrade: ${u.color}" title="${u.kind === 'weapon' ? `${u.name}: ${WEAPONS[u.weapon].range} range` : u.name} (${u.key})" ${allowed(u.id) ? '' : 'disabled'}>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${u.icon}</svg>
      <span>${u.label}</span><small>${allowed(u.id) ? u.kind === 'weapon' ? `RNG ${WEAPONS[u.weapon].range}` : u.kind === 'ability' ? 'READY' : 'CREW 1–3' : 'Locked'}</small><kbd aria-hidden="true">${u.key}</kbd></button>`;
    host.insertAdjacentHTML('beforeend', `
      <div class="upgrade-controls">
        <div id="upgrade-menu" class="${mission ? 'mission-upgrades' : 'upgrade-menu'}">
          ${mission ? `<nav class="mission-equipment" aria-label="Equipment purchases">${UPGRADES.filter(u => u.kind !== 'ability').map(tile).join('')}</nav>
          <nav class="mission-abilities" aria-label="Activated abilities">${UPGRADES.filter(u => u.kind === 'ability').map(tile).join('')}</nav>` : `<span class="upgrade-title">UPGRADE</span>
          <div class="upgrade-target" role="radiogroup" aria-label="Zone upgrades (${TARGET_KEY})" title="Army a held zone upgrades (${TARGET_KEY})">
            ${UPGRADE_TARGETS.map(t => `<button role="radio" data-target="${t.id}" aria-checked="${t === this.currentTarget}" style="--target: ${t.color}" title="Zone upgrades ${t.name} (${TARGET_KEY})">${t.label}</button>`).join('')}
          </div>
          ${UPGRADES.map(tile).join('')}`}
        </div>
        <p id="upgrade-status" class="upgrade-status" role="status" aria-live="polite"></p>
      </div>`);
    this.element = host.querySelector('#upgrade-menu')!;
    this.status = host.querySelector('#upgrade-status')!;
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
    this.say(this.current ? this.armedMessage() : `Zone upgrades ${next.name}`);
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
    const unavailable = this.truckRange === null;
    this.truckRange = conflict ? null : range;
    const button = this.element.querySelector<HTMLButtonElement>('[data-upgrade="truck"]')!;
    if (!this.allowed('truck')) return;
    button.title = this.truckRange === null ? TURRET_RANGE_ERROR : `Armored truck · turret range ${this.truckRange.toFixed(2)} u (4)`;
    button.querySelector('small')!.textContent = this.truckRange === null ? 'CHECK RANGE' : `RNG ${this.truckRange.toFixed(1)}`;
    if (this.current?.id === 'truck' && (conflict || unavailable)) this.say(this.armedMessage(), 7);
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
  private armedMessage() {
    if (this.current?.kind === 'ability') return `${this.current.name} for ${this.currentTarget.name}: hold to paint the zone`;
    if (this.current?.id === 'truck') return this.truckRange === null ? TURRET_RANGE_ERROR : `Truck → ${this.currentTarget.name}: hold to paint a crew`;
    return `${this.current!.name} → ${this.currentTarget.name}: hold to upgrade an area, or tap a soldier`;
  }
  toggle(id: UpgradeId) { this.select(this.current?.id === id ? null : id); }
  select(id: UpgradeId | null) {
    if (id && (!this.allowed(id) || this.element.querySelector<HTMLButtonElement>(`[data-upgrade="${id}"]`)?.disabled)) return;
    const next = UPGRADES.find(u => u.id === id) ?? null;
    if (next === this.current) return;
    this.current = next;
    for (const button of this.element.querySelectorAll<HTMLButtonElement>('[data-upgrade]')) button.setAttribute('aria-pressed', String(button.dataset.upgrade === id));
    this.element.style.setProperty('--active-upgrade', next?.color ?? 'transparent');
    this.say(next ? this.armedMessage() : '');
    this.onChange(next);
  }
  /** Shows a short message near the controls; it fades after a few seconds. */
  say(message: string, seconds = 4) {
    clearTimeout(this.statusTimer);
    this.status.textContent = message; this.status.classList.toggle('visible', !!message);
    if (message) this.statusTimer = window.setTimeout(() => this.status.classList.remove('visible'), seconds * 1000);
  }
  dispose() { clearTimeout(this.statusTimer); }
}
