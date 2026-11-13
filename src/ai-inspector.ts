/**
 * Decision inspector for v2 scenario replays: pick a soldier, jump to a flagged moment, step tick by tick, and read
 * the decision in force — chosen waypoint, target and outcome — with the top alternatives and both model scores.
 * The game view gets an overlay: dashed line to the chosen waypoint, red line to the target.
 * A replay tool, not a setting, so it docks beside the replay bar rather than living in the tuning panel.
 */
import { CONFIG } from './config.ts';
import type { BattleSimulation } from './simulation.ts';
import type { ScenarioAnalysis, ScenarioPlayback, LoggedDecision, Flag } from './ai/playback.ts';

export interface InspectorActions {
  seek(tick: number): void;
  step(ticks: number): void;
  togglePause(): void;
  select(id: number): void;
}
interface Projector { project(x: number, y: number, z: number): { x: number; y: number; z: number } }

const BAND_NAMES = ['safe', 'low', 'some', 'high'];
const SHOWN_ALTERNATIVES = 6;
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const fmt = (v: number, d = 2) => (Math.abs(v) < 1e-9 ? '0' : v.toFixed(d));
const seconds = (tick: number) => `${(tick * CONFIG.step).toFixed(2)}s`;

export class DecisionInspector {
  readonly element: HTMLElement;
  private readonly overlay: SVGSVGElement;
  private readonly body: HTMLElement;
  private readonly status: HTMLElement;
  private readonly soldierSelect: HTMLSelectElement;
  private readonly flagList: HTMLElement;
  private readonly pauseButton: HTMLButtonElement;
  private analysis: ScenarioAnalysis | null = null;
  private playback: ScenarioPlayback | null = null;
  private renderedKey = '';
  private flagsKey = '';
  private shownId = 0;

  constructor(host: HTMLElement, private readonly actions: InspectorActions) {
    host.insertAdjacentHTML('beforeend', `
      <svg id="decision-overlay" class="decision-overlay" aria-hidden="true"></svg>
      <section id="decision-inspector" class="decision-inspector" hidden aria-label="Decision inspector">
        <header><span>DECISION INSPECTOR</span><small id="inspector-title"></small><button type="button" id="inspector-collapse" aria-expanded="true" aria-label="Collapse inspector">–</button></header>
        <div class="inspector-content">
          <p id="inspector-status" class="inspector-status" role="status"></p>
          <label class="inspector-row">Soldier <select id="inspector-soldier"></select></label>
          <div class="inspector-row inspector-steps">
            <button type="button" data-step="prev" title="Previous decision of this soldier">◀ decision</button>
            <button type="button" id="inspector-pause">Pause</button>
            <button type="button" data-step="1" title="Step one tick">+1 tick</button>
            <button type="button" data-step="12" title="Step one decision interval">+12</button>
            <button type="button" data-step="next" title="Next decision of this soldier">decision ▶</button>
          </div>
          <div id="inspector-flags" class="inspector-flags" aria-label="Jump to"></div>
          <div id="inspector-body" class="inspector-body"></div>
        </div>
      </section>`);
    this.element = host.querySelector('#decision-inspector')!;
    this.overlay = host.querySelector('#decision-overlay')!;
    this.body = this.element.querySelector('#inspector-body')!;
    this.status = this.element.querySelector('#inspector-status')!;
    this.soldierSelect = this.element.querySelector('#inspector-soldier')!;
    this.flagList = this.element.querySelector('#inspector-flags')!;
    this.pauseButton = this.element.querySelector('#inspector-pause')!;
    this.soldierSelect.addEventListener('change', () => this.actions.select(Number(this.soldierSelect.value)));
    this.pauseButton.addEventListener('click', () => this.actions.togglePause());
    this.flagList.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-tick]');
      if (!button) return;
      if (button.dataset.id && Number(button.dataset.id)) this.actions.select(Number(button.dataset.id));
      this.actions.seek(Number(button.dataset.tick));
    });
    for (const button of this.element.querySelectorAll<HTMLButtonElement>('[data-step]')) button.addEventListener('click', () => {
      const step = button.dataset.step!;
      if (step === 'prev' || step === 'next') this.jumpDecision(step === 'next' ? 1 : -1);
      else this.actions.step(Number(step));
    });
    const collapse = this.element.querySelector<HTMLButtonElement>('#inspector-collapse')!;
    collapse.addEventListener('click', () => {
      const open = this.element.classList.toggle('collapsed') === false;
      collapse.setAttribute('aria-expanded', String(open)); collapse.textContent = open ? '–' : '+';
    });
  }

  get open() { return !this.element.hidden; }

  show(analysis: ScenarioAnalysis, playback: ScenarioPlayback) {
    const first = this.analysis !== analysis;
    this.analysis = analysis; this.playback = playback;
    this.element.hidden = false; this.renderedKey = '';
    if (!first) return;
    this.flagsKey = '';
    const { replay } = analysis.playback.opened, run = playback.run;
    this.element.querySelector('#inspector-title')!.textContent = replay.scenario.name;
    // Named scenario soldiers first; army soldiers are reachable by tapping them on the map.
    this.soldierSelect.innerHTML = replay.scenario.soldiers.map(s => {
      const id = run.ids.get(s.name) ?? 0;
      return `<option value="${id}">${esc(s.name)} · ${s.team === 0 ? 'Plutonian' : 'Sectoid'} · ${run.controllerOf.get(id) ?? 'legacy'}</option>`;
    }).join('') + '<option value="0">(tap a soldier on the map)</option>';
  }

  hide() { this.element.hidden = true; this.analysis = this.playback = null; this.overlay.replaceChildren(); }

  /** The soldier the inspector follows: the map selection, else the first watched soldier. */
  defaultSoldier() {
    if (!this.analysis || !this.playback) return 0;
    const s = this.analysis.playback.opened.replay.scenario, name = s.watch?.[0] ?? s.soldiers[0]?.name;
    return name ? this.playback.run.ids.get(name) ?? 0 : 0;
  }

  /** Called every frame: redraws the overlay, and the panel when anything it shows changed. */
  update(sim: BattleSimulation, selectedId: number, paused: boolean, view: Projector, canvas: HTMLElement) {
    if (!this.analysis || !this.playback || this.element.hidden) return;
    const a = this.analysis, id = selectedId, log = a.log, tick = sim.tick;
    this.pauseButton.textContent = paused ? 'Play' : 'Pause';
    if (this.shownId !== id) { this.shownId = id; this.soldierSelect.value = [...this.soldierSelect.options].some(o => o.value === String(id)) ? String(id) : '0'; }
    const known = log.decisionAt(id, tick);
    this.drawOverlay(sim, id, known?.decision ?? null, view, canvas);
    const key = `${tick}|${id}|${a.tick}|${a.traceMismatch?.tick ?? ''}|${this.playback.desyncTick ?? ''}|${this.playback.checkedHashes}`;
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.renderStatus();
    this.renderFlags(id);
    this.renderDecision(sim, id, known);
  }

  private renderStatus() {
    const a = this.analysis!, p = this.playback!, { replay, warnings } = a.playback.opened;
    const parts: string[] = [];
    parts.push(replay.weights ? `${esc(replay.weights.name)} · ${replay.weights.hash.slice(0, 8)}` : 'no weights');
    parts.push(`candidate ${replay.controllers.candidate} · opponent ${replay.controllers.opponent}`);
    parts.push(`rev ${esc(replay.revision)}`);
    const sync = p.desyncTick !== null ? `<b class="bad">playback diverges at checkpoint ${seconds(p.desyncTick)}</b>` : p.checkedHashes ? `<b class="good">playback matches ${p.checkedHashes} checkpoints</b>` : 'no checkpoint reached yet';
    const analysed = a.done ? (a.playback.desyncTick !== null ? `<b class="bad">re-run diverges at ${seconds(a.playback.desyncTick)}</b>` : `<b class="good">re-run reproduces all ${a.playback.checkedHashes} checkpoints</b>`) : `analysing ${Math.round(a.tick / Math.max(1, a.playback.endTick) * 100)}%`;
    const trace = !replay.trace ? 'no embedded trace' : a.traceMismatch ? `<b class="bad">trace differs at ${seconds(a.traceMismatch.tick)} (${esc(a.traceMismatch.name)}): ${esc(a.traceMismatch.detail)}</b>` : `trace ${a.traceChecked} decisions match`;
    this.status.innerHTML = `${parts.join(' · ')}<br>${sync} · ${analysed}<br>${trace}${a.log.truncated ? ' · <b class="bad">army log full; later army decisions not kept</b>' : ''}${warnings.map(w => `<br><b class="bad">${esc(w)}</b>`).join('')}`;
  }

  private renderFlags(id: number) {
    const a = this.analysis!, flags: Flag[] = [...a.checkFlags(), ...(id ? a.log.flags(id) : [])];
    if (a.traceMismatch) flags.push({ tick: Math.max(0, a.traceMismatch.tick), id: this.playback!.run.ids.get(a.traceMismatch.name) ?? 0, label: 'trace mismatch', kind: 'mismatch' });
    flags.sort((x, y) => x.tick - y.tick);
    const key = `${id}|${a.done}|${flags.length}`;
    if (key === this.flagsKey) return;
    this.flagsKey = key;
    // Flags point at decision ticks; the decision is in force from the tick after it.
    this.flagList.innerHTML = flags.length ? flags.map(f => `<button type="button" class="flag-${f.kind}" data-tick="${f.tick + 1}" data-id="${f.id}" title="Jump to ${seconds(f.tick)}">${seconds(f.tick)} ${esc(f.label)}</button>`).join('') : '<small>No flagged moments yet.</small>';
  }

  private renderDecision(sim: BattleSimulation, id: number, known: { decision: LoggedDecision; index: number } | null) {
    const a = this.analysis!, run = this.playback!.run, tick = sim.tick;
    if (!id) { this.body.innerHTML = '<p class="inspector-empty">Select a soldier: use the list above or tap one on the map.</p>'; return; }
    const s = a.log.soldiers.get(id), name = run.label(id), slot = sim.byId.get(id);
    const now = slot === undefined ? '' : ` · now hp ${fmt(sim.hp[slot], 0)}${sim.hp[slot] <= 0 ? ' (dead)' : ''}`;
    const head = `<p class="inspector-head"><b>${esc(name)}</b> · ${run.controllerOf.get(id) ?? 'legacy'} · ${seconds(tick)} (tick ${tick})${now}</p>`;
    if (!known) {
      const pending = !a.done && a.tick <= tick ? 'Analysis has not reached this tick yet.' : !s ? 'No decisions logged (legacy soldiers decide inside the game).' : 'No decision yet at this tick.';
      this.body.innerHTML = `${head}<p class="inspector-empty">${pending}</p>`; return;
    }
    const d = known.decision, list = s!.decisions, next = list[known.index + 1];
    const until = next ? next.tick : tick + 1;
    const events = a.log.eventsBetween(id, d.tick, Math.min(until, tick + 1)).filter(e => e.kind !== 'cleared');
    const label = (other?: number) => other ? esc(run.label(other)) : 'blast';
    const outcome = events.length ? events.map(e => {
      const t = seconds(e.tick);
      if (e.kind === 'hit') return `${t} hit ${label(e.other)} for ${fmt(e.detail ?? 0, 0)}`;
      if (e.kind === 'hitBy') return `${t} <span class="bad">hit by ${label(e.other)} for ${fmt(e.detail ?? 0, 0)}</span>`;
      if (e.kind === 'damaged' || e.kind === 'died') return `${t} <span class="bad">${e.kind}${e.detail ? ` ${fmt(e.detail, 0)}` : ''}</span>`;
      return `${t} ${e.kind}`;
    }).join('<br>') : 'nothing yet';
    const target = d.intent.aimAt ? esc(run.label(d.intent.aimAt)) : 'none';
    const where = d.intent.moveTo ? `walk to (${fmt(d.intent.moveTo[0])}, ${fmt(d.intent.moveTo[1])})` : 'hold position';
    const chosen = d.candidates[d.chosen];
    let table = '';
    if (d.chosen >= 0) {
      const net = d.candidates.some(c => c.score !== undefined);
      const rows = d.candidates.slice(0, SHOWN_ALTERNATIVES).map((c, n) => `<tr class="${n === d.chosen ? 'chosen' : ''}"><td>${n === d.chosen ? '▶' : n + 1}</td><td>${esc(c.kind)}<small>${esc(c.note)}</small></td><td class="band-${c.band}">${BAND_NAMES[c.band] ?? c.band}</td><td>${fmt(c.danger)}</td><td>${fmt(c.kill)}</td>${net ? `<td>${fmt(c.score ?? 0)}</td>` : ''}</tr>`).join('');
      const more = d.considered - Math.min(SHOWN_ALTERNATIVES, d.candidates.length);
      table = `<table class="inspector-table"><thead><tr><th></th><th>candidate</th><th>band</th><th>danger</th><th>kill</th>${net ? '<th>score</th>' : ''}</tr></thead><tbody>${rows}</tbody></table>
        <p class="inspector-note">Rule: ${net ? 'highest score (kill minus weighted danger)' : 'lowest danger band first, then highest kill'}.${more > 0 ? ` ${more} more candidate${more === 1 ? '' : 's'} not shown${s!.named ? '' : ' (army soldiers keep the top 3)'}.` : ''}</p>
        ${d.ruledOut.length ? `<p class="inspector-note">Ruled out: ${d.ruledOut.map(r => `${esc(r.kind)} (${esc(r.reason)})`).join(', ')}</p>` : ''}
        ${chosen?.features ? `<details><summary>Features of the chosen candidate</summary><dl class="inspector-features">${Object.entries(chosen.features).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${fmt(v, 3)}</dd>`).join('')}</dl></details>` : ''}`;
    } else table = '<p class="inspector-note">Scripted soldier: intent only.</p>';
    this.body.innerHTML = `${head}
      <p class="inspector-decision">Decision ${known.index + 1}/${list.length} at ${seconds(d.tick)} · hp ${fmt(d.hp, 0)} · ${d.enemies} enemies seen</p>
      <p class="inspector-choice"><b>${chosen ? `${esc(chosen.kind)} ${esc(chosen.note)}` : 'scripted'}</b><br>${where} · aim at ${target} · ${d.intent.fire ? 'fire' : 'hold fire'}</p>
      <p class="inspector-outcome"><span>Outcome${next ? ` until ${seconds(next.tick)}` : ''}:</span><br>${outcome}</p>
      ${table}`;
  }

  private jumpDecision(direction: 1 | -1) {
    const id = this.shownId, sim = this.playback?.sim, list = this.analysis?.log.soldiers.get(id)?.decisions;
    if (!sim || !list?.length) return;
    // Decisions are in force from the tick after they are made.
    const current = this.analysis!.log.decisionAt(id, sim.tick);
    const index = current ? current.index + direction : direction > 0 ? 0 : -1;
    if (index >= 0 && index < list.length) this.actions.seek(list[index].tick + 1);
  }

  private drawOverlay(sim: BattleSimulation, id: number, d: LoggedDecision | null, view: Projector, canvas: HTMLElement) {
    const slot = sim.byId.get(id);
    if (!d || slot === undefined || sim.hp[slot] <= 0) { if (this.overlay.childElementCount) this.overlay.replaceChildren(); return; }
    const w = canvas.clientWidth, h = canvas.clientHeight, lift = CONFIG.soldier.height * 0.5;
    const screen = (x: number, z: number) => { const p = view.project(x, sim.terrain.heightAt(x, z) + lift, z); return p.z > 1 ? null : [(p.x + 1) / 2 * w, (1 - p.y) / 2 * h]; };
    const me = screen(sim.x[slot], sim.z[slot]);
    if (!me) { this.overlay.replaceChildren(); return; }
    let svg = '';
    if (d.intent.moveTo) {
      const to = screen(d.intent.moveTo[0], d.intent.moveTo[1]);
      if (to) svg += `<line class="waypoint" x1="${me[0]}" y1="${me[1]}" x2="${to[0]}" y2="${to[1]}"/><circle class="waypoint" cx="${to[0]}" cy="${to[1]}" r="6"/>`;
    }
    const target = sim.byId.get(d.intent.aimAt);
    if (target !== undefined && sim.hp[target] > 0) {
      const to = screen(sim.x[target], sim.z[target]);
      if (to) svg += `<line class="target${d.intent.fire ? ' firing' : ''}" x1="${me[0]}" y1="${me[1]}" x2="${to[0]}" y2="${to[1]}"/><circle class="target" cx="${to[0]}" cy="${to[1]}" r="9"/>`;
    }
    this.overlay.setAttribute('viewBox', `0 0 ${w} ${h}`);
    this.overlay.innerHTML = svg;
  }
}
