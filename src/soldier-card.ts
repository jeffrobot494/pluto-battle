import { WEAPONS } from './config.ts';
import { JUMPJET_BIT } from './equipment.ts';
import type { BattleSimulation } from './simulation.ts';
import type { BattleRenderer } from './renderer.ts';
import type { SoldierRecord } from './soldiers.ts';
import { statBonus } from './progression.ts';
import { SEAT_COUNT, VEHICLE_TYPES } from './vehicle-types.ts';

const TEAM_NAMES = ['Plutonian', 'Sectoid'];

/** Floating card above the selected soldier: health and the guns he carries. */
export class SoldierCard {
  readonly element: HTMLElement;
  private id = 0;
  private vehicleId = 0;
  private lastContent = '';

  /** Flagging an AI mistake: `canFlag` says whether the current battle can be saved as a flag, `onOpen` runs when the
   * note opens (the host pauses), `onSave` gets the soldier and note. Omit to hide the button. */
  private readonly flag?: { canFlag: () => boolean; onOpen: () => void; onSave: (id: number, note: string) => void };
  private flagging = false;

  /** `record` looks up a soldier's roster entry by simulation id; anonymous soldiers show their number. */
  constructor(host: HTMLElement, private readonly onClose: () => void, private readonly record: (id: number) => SoldierRecord | undefined = () => undefined,
    flag?: { canFlag: () => boolean; onOpen: () => void; onSave: (id: number, note: string) => void }) {
    this.flag = flag;
    host.insertAdjacentHTML('beforeend', `<section id="soldier-card" class="soldier-card" hidden aria-live="polite" aria-label="Selected soldier">
      <div class="soldier-card-body"></div><button class="soldier-card-close" aria-label="Close inspection">×</button>
      <button type="button" class="soldier-flag-open" hidden title="Save this moment so the soldier AI can be tested on it">⚑ Flag AI mistake</button>
      <form class="soldier-flag-form" hidden><textarea rows="3" maxlength="600" placeholder="What should this soldier have done?" aria-label="What went wrong"></textarea>
        <div><button type="submit">Save flag</button><button type="button" class="soldier-flag-cancel">Cancel</button></div></form></section>`);
    this.element = host.querySelector('#soldier-card')!;
    this.element.querySelector('.soldier-card-close')!.addEventListener('click', () => this.onClose());
    const open = this.element.querySelector<HTMLButtonElement>('.soldier-flag-open')!, form = this.element.querySelector<HTMLFormElement>('.soldier-flag-form')!;
    const note = form.querySelector('textarea')!;
    open.addEventListener('click', () => { this.flag?.onOpen(); this.setFlagging(true); note.focus(); });
    form.querySelector('.soldier-flag-cancel')!.addEventListener('click', () => this.setFlagging(false));
    form.addEventListener('submit', event => { event.preventDefault(); this.flag?.onSave(this.id, note.value); note.value = ''; this.setFlagging(false); });
    note.addEventListener('keydown', event => { event.stopPropagation(); if (event.key === 'Escape') this.setFlagging(false); });
  }
  private setFlagging(value: boolean) {
    this.flagging = value;
    this.element.querySelector<HTMLFormElement>('.soldier-flag-form')!.hidden = !value;
    this.syncFlag();
  }
  private syncFlag() {
    const button = this.element.querySelector<HTMLButtonElement>('.soldier-flag-open')!;
    const hidden = !this.flag || !this.id || this.vehicleId > 0 || this.flagging || !this.flag.canFlag();
    if (button.hidden !== hidden) button.hidden = hidden;
  }

  get selectedId() { return this.id; }
  get selectedVehicleId() { return this.vehicleId; }
  show(id: number, vehicleId = 0) {
    if (id !== this.id || vehicleId !== this.vehicleId) this.setFlagging(false);
    this.id = id; this.vehicleId = vehicleId; this.lastContent = ''; this.element.hidden = !id && !vehicleId;
    this.element.setAttribute('aria-label', vehicleId ? 'Selected truck' : 'Selected soldier');
  }

  /** Refreshes text; cheap to call often because unchanged content is not rewritten. */
  update(sim: BattleSimulation) {
    if (this.vehicleId) {
      const f = sim.vehicles, v = f.byId.get(this.vehicleId);
      if (v === undefined) { this.onClose(); return; }
      const type = VEHICLE_TYPES[f.type[v]], hp = Math.ceil(f.hp[v]), max = f.maxHealth(v);
      let occupancy = 0;
      for (let role = 0; role < f.seatCount(v); role++) if (f.seat(v, role) >= 0) occupancy++;
      const content = `<div class="soldier-card-head"><span class="soldier-team team-${f.team[v]}">${TEAM_NAMES[f.team[v]] ?? 'Empty'} ${type.name}</span><b>#${this.vehicleId}</b></div>
        <div class="soldier-hp"><div class="soldier-hp-bar"><i style="width: ${Math.min(100, hp / max * 100)}%"></i></div><span>${hp} / ${max} HP</span></div>
        <ul class="soldier-guns" aria-label="Crew ${occupancy} of ${type.seats.length}">${type.seats.map((seat, role) => {
          const i = f.seat(v, role);
          return `<li class="${i >= 0 ? 'active' : 'unarmed'}"><span>${seat.name}</span><small>${i >= 0 ? '#' + sim.id[i] : f.reservation(v, role) >= 0 ? 'Boarding' : 'Vacant'}</small></li>`;
        }).join('')}</ul>`;
      this.element.classList.remove('dead');
      this.paint(content);
      return;
    }
    if (!this.id) return;
    const i = sim.byId.get(this.id);
    if (i === undefined) { this.onClose(); return; }
    const alive = sim.hp[i] > 0, hp = Math.max(0, Math.ceil(sim.hp[i])), max = Math.round(sim.maxHealth(i));
    // Only the stats a soldier's rank and specialty raised.
    const bonuses = ([['AIM', sim.aimScale[i]], ['SPD', sim.speedScale[i]], ['HP', sim.healthScale[i]]] as const).filter(([, scale]) => scale !== 1);
    const stats = bonuses.length ? `<div class="soldier-stats">${bonuses.map(([label, scale]) => `<span>${label} ${statBonus(scale)}</span>`).join('')}</div>` : '';
    const guns = WEAPONS.map((_, w) => w).filter(w => sim.inventory[i] & (1 << w));
    const jetCooldown = Math.ceil(Math.max(0, sim.jumpjets.readyAt[i] - sim.time));
    const jets = (sim.inventory[i] & JUMPJET_BIT) ? `<li><span>Jumpjets</span><small>${sim.jumpjets.flying.has(i) ? 'In flight' : jetCooldown ? `${jetCooldown}s` : 'Ready'}</small></li>` : '';
    const record = this.record(this.id);
    const content = `<div class="soldier-card-head"><span class="soldier-team team-${sim.team[i]}">${TEAM_NAMES[sim.team[i]]}</span>${record ? `<b>${record.name} <small class="soldier-level">LV ${record.level}</small></b>` : `<b>#${this.id}</b>`}</div>
      ${alive ? `<div class="soldier-hp"><div class="soldier-hp-bar"><i style="width: ${Math.min(100, hp / max * 100)}%"></i></div><span>${hp} / ${max} HP</span></div>${stats}` : '<div class="soldier-kia">KILLED IN ACTION</div>'}
      <ul class="soldier-guns">${guns.length ? guns.map(w => `<li class="${alive && sim.weapon[i] === w ? 'active' : ''}"><span>${sim.weaponFor(w).name}</span><small>${sim.weaponFor(w).range} RNG</small></li>`).join('') : '<li class="unarmed">Unarmed</li>'}${jets}</ul>`;
    this.element.classList.toggle('dead', !alive);
    this.paint(content);
  }
  private paint(content: string) { this.syncFlag(); if (content !== this.lastContent) { this.element.querySelector('.soldier-card-body')!.innerHTML = content; this.lastContent = content; } }

  /** Keeps the card above the soldier on screen, clamped inside the viewport. */
  position(sim: BattleSimulation, renderer: BattleRenderer) {
    if (!this.id && !this.vehicleId) return;
    const i = this.vehicleId ? sim.vehicles.byId.get(this.vehicleId) : sim.byId.get(this.id);
    const point = i === undefined ? null : this.vehicleId ? renderer.vehicleScreen(sim, i) : renderer.soldierScreen(sim, i);
    this.element.classList.toggle('offscreen', !point);
    if (!point) return;
    const host = this.element.offsetParent as HTMLElement | null, width = host?.clientWidth ?? innerWidth, height = host?.clientHeight ?? innerHeight;
    const w = this.element.offsetWidth, h = this.element.offsetHeight, margin = 12;
    const x = Math.max(margin, Math.min(width - w - margin, point.x - w / 2));
    const y = Math.max(margin, Math.min(height - h - margin, point.y - h - 14));
    this.element.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
}
