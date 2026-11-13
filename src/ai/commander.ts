/**
 * The commander layer: coordination above the individual soldier. Each side is split into squads; twice a second every
 * squad measures its local odds and sets a *line*, a depth from the enemy front its soldiers should not pass. Soldiers
 * read the line and the squad's posture as features (lineAhead, squadOdds, order*), so the commander decides when and
 * where to fight while each soldier's model still decides how.
 *
 * Postures:
 *   approach  the line walks toward a standoff just outside enemy reach, never more than `slack` ahead of the squad's
 *             stragglers, so the squad arrives together
 *   wait      at the standoff, until enough of the army is in place (or `commitAfter` passes): then the side goes in
 *   advance   going in: the line moves to inside own reach, still paced by the stragglers
 *   press     engaged with the odds in our favour: the line moves closer still
 *   hold      engaged at even odds: the line stays
 *   fallBack  engaged and outgunned: the line drops back to the standoff, unpaced
 *
 * A weight file opts in with a `commander` block (any subset of CommanderConfig; the rest default). Models without one
 * never build a commander, so they play exactly as before. Deterministic: no randomness, fixed iteration order.
 */
import type { BattleSimulation } from '../simulation.ts';
import { CONFIG } from '../config.ts';
import { dpsFor } from './observation.ts';

export interface CommanderConfig {
  /** Soldiers per squad when squads form. */
  squadSize: number;
  /** Ticks between commander updates. */
  refreshTicks: number;
  /** The standoff: this many units outside the enemy's reach. */
  margin: number;
  /** The line may run at most this far ahead of the squad's stragglers (the 80th percentile soldier). */
  slack: number;
  /** A soldier within this of the line is in place. */
  tolerance: number;
  /** Share of the side in place at the standoff before it goes in. */
  assembled: number;
  /** Seconds after the first squad reaches the standoff when the side goes in anyway (so two cautious sides still fight). */
  commitAfter: number;
  /** Squad odds (square-law share) at or above which an engaged squad presses. */
  pressAbove: number;
  /** Squad odds below which an engaged squad falls back. */
  fallBackBelow: number;
  /** Going in: the line's depth as a share of own reach. */
  goDepth: number;
  /** Pressing: the line's depth as a share of own reach. */
  pressDepth: number;
}
export const COMMANDER_DEFAULTS: CommanderConfig = {
  squadSize: 8, refreshTicks: 30, margin: 2, slack: 2, tolerance: 1.5, assembled: 0.75, commitAfter: 4,
  pressAbove: 0.6, fallBackBelow: 0.4, goDepth: 0.85, pressDepth: 0.55,
};
/** Reads a weight file's `commander` block; throws on a bad value. */
export function commanderConfig(block: unknown): CommanderConfig {
  if (!block || typeof block !== 'object') throw new Error('commander must be an object');
  const out = { ...COMMANDER_DEFAULTS };
  for (const [k, v] of Object.entries(block)) {
    if (!(k in COMMANDER_DEFAULTS)) throw new Error(`commander: unknown setting "${k}"`);
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`commander.${k} must be a non-negative number`);
    (out as Record<string, number>)[k] = v;
  }
  if (out.squadSize < 1 || out.refreshTicks < 1) throw new Error('commander: squadSize and refreshTicks must be at least 1');
  return out;
}

export const POSTURES = ['none', 'approach', 'wait', 'advance', 'press', 'hold', 'fallBack'] as const;
export type Posture = typeof POSTURES[number];

export interface Squad {
  team: number; ids: number[];
  /** Centre and unit axis toward the enemies nearest it; `front` is the nearest of them along the axis, from the centre. */
  cx: number; cz: number; ux: number; uz: number; front: number;
  /** Depth (distance short of the enemy front, along the axis) the soldiers should not pass. Infinity: no line. */
  line: number;
  posture: Posture; odds: number; engaged: boolean;
}

const LEAD = 2;

export class Commander {
  readonly sim: BattleSimulation;
  readonly config: CommanderConfig;
  squads: Squad[] = [];
  /** Squad index per slot (-1: none). */
  private readonly squadOf: Int32Array;
  /** Per team: the side has gone in; the tick the first squad reached its standoff (-1: not yet). */
  readonly going: [boolean, boolean] = [false, false];
  private readonly waitingSince: [number, number] = [-1, -1];
  private refreshedAt = -Infinity;

  constructor(sim: BattleSimulation, config: CommanderConfig) {
    this.sim = sim; this.config = config;
    this.squadOf = new Int32Array(sim.hp.length).fill(-1);
  }

  /** Called at every tick boundary; does work every `refreshTicks`. */
  refresh() {
    const sim = this.sim;
    if (sim.tick - this.refreshedAt < this.config.refreshTicks) return;
    this.refreshedAt = sim.tick;
    if (!this.squads.length) this.form();
    this.assign();
    for (const s of this.squads) this.update(s);
    for (const team of [0, 1]) this.coordinate(team);
  }

  /** Squads: each side's soldiers sorted across the line of advance and cut into even chunks, so squads stand side by side. */
  private form() {
    const sim = this.sim, centre = [0, 1].map(t => this.centroid(t));
    for (const team of [0, 1]) {
      const own = centre[team], them = centre[1 - team];
      if (!own || !them) continue;
      const ax = them.x - own.x, az = them.z - own.z, l = Math.hypot(ax, az) || 1;
      const slots: number[] = [];
      for (let i = 0; i < sim.used; i++) if (sim.hp[i] > 0 && sim.team[i] === team) slots.push(i);
      slots.sort((a, b) => ((sim.x[a] - own.x) * -az + (sim.z[a] - own.z) * ax) / l - ((sim.x[b] - own.x) * -az + (sim.z[b] - own.z) * ax) / l || sim.id[a] - sim.id[b]);
      const count = Math.max(1, Math.round(slots.length / this.config.squadSize));
      for (let n = 0; n < count; n++) {
        const ids = slots.slice(Math.floor(n * slots.length / count), Math.floor((n + 1) * slots.length / count)).map(i => sim.id[i]);
        this.squads.push({ team, ids, cx: 0, cz: 0, ux: 0, uz: 0, front: 0, line: Infinity, posture: 'none', odds: 0.5, engaged: false });
      }
    }
  }

  /** Drops the dead, folds squads that have shrunk to a remnant into their nearest neighbour, and places newcomers. */
  private assign() {
    const sim = this.sim, cfg = this.config;
    this.squadOf.fill(-1);
    for (const s of this.squads) {
      s.ids = s.ids.filter(id => { const i = sim.byId.get(id); return i !== undefined && sim.hp[i] > 0; });
      this.centre(s);
    }
    const remnant = Math.max(2, Math.floor(cfg.squadSize / 3));
    for (const s of this.squads) {
      if (!s.ids.length || s.ids.length >= remnant) continue;
      const other = this.nearestSquad(s.team, s.cx, s.cz, s);
      if (!other) continue;
      other.ids.push(...s.ids); s.ids = [];
      this.centre(other);
    }
    this.squads = this.squads.filter(s => s.ids.length);
    this.squads.forEach((s, n) => { for (const id of s.ids) this.squadOf[sim.byId.get(id)!] = n; });
    for (let i = 0; i < sim.used; i++) {
      if (sim.hp[i] <= 0 || this.squadOf[i] >= 0) continue;
      const s = this.nearestSquad(sim.team[i], sim.x[i], sim.z[i]);
      if (!s) continue;
      s.ids.push(sim.id[i]); this.squadOf[i] = this.squads.indexOf(s);
    }
  }

  private update(s: Squad) {
    const sim = this.sim, cfg = this.config, members = s.ids.map(id => sim.byId.get(id)!);
    this.centre(s);
    // The enemies nearest the squad set its axis and front.
    const enemies: { j: number; d: number }[] = [];
    for (let j = 0; j < sim.used; j++) if (sim.hp[j] > 0 && sim.team[j] !== s.team) enemies.push({ j, d: Math.hypot(sim.x[j] - s.cx, sim.z[j] - s.cz) });
    if (!enemies.length) { s.posture = 'none'; s.line = Infinity; s.engaged = false; return; }
    enemies.sort((a, b) => a.d - b.d || a.j - b.j);
    const near = enemies.slice(0, Math.max(4, members.length));
    let mx = 0, mz = 0, enemyReach = 0;
    for (const { j } of near) { mx += sim.x[j]; mz += sim.z[j]; enemyReach = Math.max(enemyReach, sim.longestRange(j)); }
    mx /= near.length; mz /= near.length;
    const l = Math.hypot(mx - s.cx, mz - s.cz) || 1;
    s.ux = (mx - s.cx) / l; s.uz = (mz - s.cz) / l;
    s.front = Math.min(...near.map(({ j }) => (sim.x[j] - s.cx) * s.ux + (sim.z[j] - s.cz) * s.uz));

    // Engaged: any member has an enemy in its reach. Odds: square-law strength of everyone near the squad.
    const reaches = members.map(i => sim.longestRange(i)).sort((a, b) => a - b), ownReach = reaches[reaches.length >> 1] || 0;
    let spread = 0;
    for (const i of members) spread = Math.max(spread, Math.hypot(sim.x[i] - s.cx, sim.z[i] - s.cz));
    const radius = Math.min(spread, 10) + Math.max(ownReach, enemyReach) + sim.tuning.speed * LEAD;
    let engaged = false;
    for (const i of members) {
      const r = sim.longestRange(i);
      for (const { j } of enemies) { if (enemies.length && Math.hypot(sim.x[j] - sim.x[i], sim.z[j] - sim.z[i]) <= Math.max(r, sim.longestRange(j))) { engaged = true; break; } }
      if (engaged) break;
    }
    const strength = [[0, 0], [0, 0]];
    for (let k = 0; k < sim.used; k++) {
      if (sim.hp[k] <= 0 || Math.hypot(sim.x[k] - s.cx, sim.z[k] - s.cz) > radius) continue;
      const side = sim.team[k] === s.team ? 0 : 1;
      strength[side][0] += dpsFor(sim, k, sim.longestRange(k)); strength[side][1] += sim.hp[k];
    }
    const own = strength[0][0] * strength[0][1], them = strength[1][0] * strength[1][1];
    s.odds = own + them > 0 ? own / (own + them) : 0.5;
    s.engaged = engaged || this.going[s.team] && s.front < ownReach;

    // The line, as a depth short of the enemy front. Paced lines never run more than `slack` ahead of the stragglers.
    const depths = members.map(i => this.depthOf(s, sim.x[i], sim.z[i])).sort((a, b) => a - b);
    const straggler = depths[Math.min(depths.length - 1, Math.floor(depths.length * 0.8))], paced = (target: number) => Math.max(target, straggler - cfg.slack);
    const standoff = enemyReach + cfg.margin;
    if (engaged) {
      if (s.odds >= cfg.pressAbove) { s.posture = 'press'; s.line = paced(ownReach * cfg.pressDepth); }
      else if (s.odds < cfg.fallBackBelow) { s.posture = 'fallBack'; s.line = standoff; }
      else { s.posture = 'hold'; s.line = Math.min(Number.isFinite(s.line) ? s.line : standoff, paced(ownReach * cfg.goDepth)); }
    } else if (this.going[s.team]) { s.posture = 'advance'; s.line = paced(ownReach * cfg.goDepth); }
    else { s.line = paced(standoff); s.posture = s.line <= standoff + 1e-6 ? 'wait' : 'approach'; }
  }

  /** The side goes in once enough of it is in place at the standoff, after `commitAfter` seconds of waiting, or when any squad is engaged. */
  private coordinate(team: number) {
    if (this.going[team]) return;
    const sim = this.sim, cfg = this.config;
    let alive = 0, inPlace = 0, waiting = false, engaged = false;
    for (const s of this.squads) {
      if (s.team !== team) continue;
      alive += s.ids.length;
      if (s.engaged) engaged = true;
      if (s.posture !== 'wait') continue;
      waiting = true;
      for (const id of s.ids) { const i = sim.byId.get(id)!; if (Math.abs(this.depthOf(s, sim.x[i], sim.z[i]) - s.line) <= cfg.tolerance) inPlace++; }
    }
    if (waiting && this.waitingSince[team] < 0) this.waitingSince[team] = sim.tick;
    const waited = this.waitingSince[team] >= 0 ? (sim.tick - this.waitingSince[team]) * CONFIG.step : 0;
    if (engaged || (alive && inPlace / alive >= cfg.assembled) || waited >= cfg.commitAfter) this.going[team] = true;
  }

  // ---- What soldiers read ----
  squadFor(i: number): Squad | null { const n = this.squadOf[i]; return n >= 0 ? this.squads[n] ?? null : null; }
  /** Distance short of the squad's enemy front along its axis. */
  depthOf(s: Squad, x: number, z: number) { return s.front - ((x - s.cx) * s.ux + (z - s.cz) * s.uz); }
  /** How far the point is beyond soldier i's squad line, toward the enemy (negative: behind it). 0 without a line. */
  lineAhead(i: number, x: number, z: number) {
    const s = this.squadFor(i);
    return s && Number.isFinite(s.line) ? s.line - this.depthOf(s, x, z) : 0;
  }

  private centroid(team: number) {
    const sim = this.sim;
    let x = 0, z = 0, n = 0;
    for (let i = 0; i < sim.used; i++) if (sim.hp[i] > 0 && sim.team[i] === team) { x += sim.x[i]; z += sim.z[i]; n++; }
    return n ? { x: x / n, z: z / n } : null;
  }
  private centre(s: Squad) {
    const sim = this.sim;
    let x = 0, z = 0, n = 0;
    for (const id of s.ids) { const i = sim.byId.get(id); if (i === undefined) continue; x += sim.x[i]; z += sim.z[i]; n++; }
    if (n) { s.cx = x / n; s.cz = z / n; }
  }
  private nearestSquad(team: number, x: number, z: number, not?: Squad) {
    let best: Squad | null = null, bestD = Infinity;
    for (const s of this.squads) {
      if (s === not || s.team !== team || !s.ids.length) continue;
      const d = Math.hypot(s.cx - x, s.cz - z);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }
}
