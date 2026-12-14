import { isWalker } from '../vehicle-types.ts';
/**
 * The commander layer: coordination above the individual soldier. Each side is split into squads; twice a second every
 * squad measures its local odds and sets a *line*, a depth from the enemy front its soldiers should not pass. Soldiers
 * read the line and the squad's posture as features (lineAhead, squadOdds, order*), so the commander decides when and
 * where to fight while each soldier's model still decides how.
 *
 * Postures:
 *   approach  the line walks toward a standoff just outside enemy reach, never more than `slack` ahead of the squad's
 *             pacing soldier, so the squad arrives together
 *   wait      at the standoff, until enough of the army is in place (or `commitAfter` passes): then the side goes in
 *   advance   going in: the line moves to inside own reach, still paced (by the median soldier, by default)
 *   press     gone in with the odds in our favour (engaged or not: seek the fight): the line moves closer still
 *   hold      engaged at even odds: the line stays inside own reach. If no squad on the side presses, the hold or
 *             advance squad with the best odds (at least `spearheadAbove`) presses instead: the spearhead
 *   fallBack  outgunned (engaged, or gone in but not yet in reach): the line drops back to the standoff, unpaced, so
 *             the stronger side has to come to it
 *
 * Squads by weapon (`byWeapon`, v6): soldiers squad with others of the same reach, so one line suits every soldier in a
 * squad (in v5 a squad half snipers took the snipers' line and its rifles stood out of range). Weapons other than the
 * side's most common one form small support teams (`supportSize`) that stay in one sector of the front, and with
 * `follow` they take the nearest main squad's press or fall back, each to its own line.
 *
 * A weight file opts in with a `commander` block (any subset of CommanderConfig; the rest default). Models without one
 * never build a commander, so they play exactly as before. Deterministic: no randomness, fixed iteration order.
 */
import type { BattleSimulation } from '../simulation.ts';
import { CONFIG } from '../config.ts';
import { expectedDpsFor } from './observation.ts';

export interface CommanderConfig {
  /** Soldiers per squad when squads form. */
  squadSize: number;
  /** A side with fewer soldiers alive has no squads: a skirmish is the soldiers' own business. */
  minSide: number;
  /** Ticks between commander updates. */
  refreshTicks: number;
  /** The standoff: this many units outside the enemy's reach. */
  margin: number;
  /** The line may run at most this far ahead of the pacing soldier. */
  slack: number;
  /** Which soldier paces the line, as a share from the front (0.5: the median; 1: the last). Wounded soldiers who hang
   *  back on purpose should not hold the whole squad, so not too near 1. */
  paceBy: number;
  /** A soldier within this of the line is in place. */
  tolerance: number;
  /** Share of the side in place at the standoff before it goes in. */
  assembled: number;
  /** Seconds after the first squad reaches the standoff when the side goes in anyway (so two cautious sides still fight). */
  commitAfter: number;
  /** Squad odds (square-law share) at or above which an engaged squad presses. */
  pressAbove: number;
  /** Seeking the advantage: once a side has gone in and none of its squads presses, its best-placed squad presses if its
   *  odds are at least this (a spearhead), so even lines do not settle into a standoff. 1 (default) = never: at 0.45 v5 went 11-5 on v4 instead of 13-3. */
  spearheadAbove: number;
  /** Squad odds below which an engaged squad falls back. */
  fallBackBelow: number;
  /** Going in: the line's depth as a share of own reach. */
  goDepth: number;
  /** Pressing: the line's depth as a share of own reach. */
  pressDepth: number;
  /** 1 = squads form by weapon: soldiers with the same reach squad together (snipers with snipers), so every squad's line
   *  suits all its soldiers. 0 (default) = mixed squads: a squad half snipers took the snipers' line and its rifles stood
   *  out of range (v5). */
  byWeapon: number;
  /** 1 = a squad whose weapon outranges the side's main weapon (support: snipers) follows the nearest main squad: when
   *  it presses the support presses to its own press line, when it falls back so does the support. 0 (default) = no. */
  follow: number;
  /** With byWeapon: soldiers per squad for weapons other than the side's most common one (0 = squadSize). Small support
   *  teams stay in one sector of the front instead of stretching across it. */
  supportSize: number;
}
export const COMMANDER_DEFAULTS: CommanderConfig = {
  squadSize: 8, minSide: 6, refreshTicks: 30, margin: 2, slack: 2, paceBy: 0.5, tolerance: 1.5, assembled: 0.75, commitAfter: 4,
  pressAbove: 0.6, spearheadAbove: 1, fallBackBelow: 0.3, goDepth: 0.85, pressDepth: 0.55,
  byWeapon: 0, follow: 0, supportSize: 0,
};
/** Settings added after v5 shipped: they join a weight file's hash only when non-zero, so older files keep their hashes. */
const LATE_SETTINGS = ['byWeapon', 'follow', 'supportSize'] as const;
/** The settings as hashed: everything, minus late settings that are off. */
export function commanderHashed(c: CommanderConfig): Partial<CommanderConfig> {
  const out: Partial<CommanderConfig> = { ...c };
  for (const k of LATE_SETTINGS) if (!c[k]) delete out[k];
  return out;
}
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
  /** Where the line would be if the squad pressed (for the spearhead), and where it falls back to. */
  pressLine: number; standoff: number;
  /** Weapon class (reach, in tenths of a unit) when squads form by weapon; 0 otherwise. */
  kind: number;
}

const LEAD = 2;

export class Commander {
  readonly sim: BattleSimulation;
  readonly config: CommanderConfig;
  squads: Squad[] = [];
  /** Squad index per slot (-1: none). */
  private readonly squadOf: Int32Array;
  /** Per slot, measured once per refresh: longest range, and DPS at that range (0 for the dead). */
  private readonly reach: Float64Array;
  private readonly dps: Float64Array;
  private maxReach = 0;
  /** Per team: the side has gone in; the tick the first squad reached its standoff (-1: not yet). */
  readonly going: [boolean, boolean] = [false, false];
  private readonly waitingSince: [number, number] = [-1, -1];
  private refreshedAt = -Infinity;

  constructor(sim: BattleSimulation, config: CommanderConfig) {
    this.sim = sim; this.config = config;
    this.squadOf = new Int32Array(sim.hp.length).fill(-1);
    this.reach = new Float64Array(sim.hp.length); this.dps = new Float64Array(sim.hp.length);
  }

  /** Called at every tick boundary; does work every `refreshTicks`. */
  refresh() {
    const sim = this.sim;
    if (sim.tick - this.refreshedAt < this.config.refreshTicks) return;
    this.refreshedAt = sim.tick;
    this.maxReach = 0;
    for (let i = 0; i < sim.used; i++) {
      const alive = sim.hp[i] > 0;
      this.reach[i] = alive && sim.vehicles.onFoot(i) ? sim.longestRange(i) : 0;
      this.dps[i] = alive ? expectedDpsFor(sim, i, this.reach[i]) : 0;
      this.maxReach = Math.max(this.maxReach, this.reach[i]);
    }
    this.form();
    this.assign();
    for (const s of this.squads) this.update(s);
    for (const team of [0, 1]) this.coordinate(team);
    if (this.config.follow) for (const team of [0, 1]) this.follow(team);
  }

  private aliveOn(team: number) {
    let n = 0;
    for (let i = 0; i < this.sim.used; i++) if (this.sim.hp[i] > 0 && this.sim.team[i] === team) n++;
    return n;
  }

  /** Squads (for a side that has none and is big enough): its soldiers sorted across the line of advance and cut into even chunks, so squads stand side by side. */
  private form() {
    const sim = this.sim, centre = [0, 1].map(t => this.centroid(t));
    for (const team of [0, 1]) {
      const own = centre[team], them = centre[1 - team];
      if (!own || !them || this.squads.some(s => s.team === team) || this.aliveOn(team) < this.config.minSide) continue;
      const ax = them.x - own.x, az = them.z - own.z, l = Math.hypot(ax, az) || 1;
      const slots: number[] = [];
      for (let i = 0; i < sim.used; i++) if (sim.hp[i] > 0 && sim.team[i] === team) slots.push(i);
      slots.sort((a, b) => ((sim.x[a] - own.x) * -az + (sim.z[a] - own.z) * ax) / l - ((sim.x[b] - own.x) * -az + (sim.z[b] - own.z) * ax) / l || sim.id[a] - sim.id[b]);
      // By weapon: each weapon class is cut across the line on its own (classes in reach order).
      const groups = new Map<number, number[]>();
      for (const i of slots) { const kind = this.kindOf(i), g = groups.get(kind); if (g) g.push(i); else groups.set(kind, [i]); }
      const sorted = [...groups].sort((a, b) => a[0] - b[0]);
      let main = -1, most = 0;
      for (const [kind, group] of sorted) if (group.length > most) { most = group.length; main = kind; }
      for (const [kind, group] of sorted) {
        const size = kind !== main && this.config.supportSize ? this.config.supportSize : this.config.squadSize;
        const count = Math.max(1, Math.round(group.length / size));
        for (let n = 0; n < count; n++) {
          const ids = group.slice(Math.floor(n * group.length / count), Math.floor((n + 1) * group.length / count)).map(i => sim.id[i]);
          this.squads.push({ team, ids, cx: 0, cz: 0, ux: 0, uz: 0, front: 0, line: Infinity, posture: 'none', odds: 0.5, engaged: false, pressLine: Infinity, standoff: Infinity, kind });
        }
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
      const other = this.nearestSquad(s.team, s.cx, s.cz, s, s.kind);
      if (!other) continue;
      other.ids.push(...s.ids); s.ids = [];
      this.centre(other);
    }
    const small = [0, 1].map(t => this.aliveOn(t) < cfg.minSide);
    this.squads = this.squads.filter(s => s.ids.length && !small[s.team]);
    this.squads.forEach((s, n) => { for (const id of s.ids) this.squadOf[sim.byId.get(id)!] = n; });
    for (let i = 0; i < sim.used; i++) {
      if (sim.hp[i] <= 0 || this.squadOf[i] >= 0) continue;
      const s = this.nearestSquad(sim.team[i], sim.x[i], sim.z[i], undefined, this.kindOf(i));
      if (!s) continue;
      s.ids.push(sim.id[i]); this.squadOf[i] = this.squads.indexOf(s);
    }
  }

  private update(s: Squad) {
    const sim = this.sim, cfg = this.config, members = s.ids.map(id => sim.byId.get(id)!);
    this.centre(s);
    // The enemies nearest the squad set its axis and front.
    // The nearest k enemies, kept sorted by insertion (ties: lower slot first, as scan order gives).
    const k = Math.max(4, members.length), near: { j: number; d: number }[] = [];
    let anyEnemy = false;
    for (let j = 0; j < sim.used; j++) {
      if (sim.hp[j] <= 0 || sim.team[j] === s.team) continue;
      anyEnemy = true;
      const d = Math.hypot(sim.x[j] - s.cx, sim.z[j] - s.cz);
      if (near.length === k && d >= near[k - 1].d) continue;
      let at = near.length;
      while (at > 0 && near[at - 1].d > d) at--;
      near.splice(at, 0, { j, d });
      if (near.length > k) near.pop();
    }
    if (!anyEnemy) { s.posture = 'none'; s.line = Infinity; s.engaged = false; return; }
    let mx = 0, mz = 0, enemyReach = 0;
    for (const { j } of near) { mx += sim.x[j]; mz += sim.z[j]; enemyReach = Math.max(enemyReach, this.reach[j]); }
    mx /= near.length; mz /= near.length;
    const l = Math.hypot(mx - s.cx, mz - s.cz) || 1;
    s.ux = (mx - s.cx) / l; s.uz = (mz - s.cz) / l;
    s.front = Math.min(...near.map(({ j }) => (sim.x[j] - s.cx) * s.ux + (sim.z[j] - s.cz) * s.uz));

    // Engaged: any member has an enemy in its reach. Odds: square-law strength of everyone near the squad.
    const reaches = members.map(i => this.reach[i]).sort((a, b) => a - b), ownReach = reaches[reaches.length >> 1] || 0;
    let spread = 0;
    for (const i of members) spread = Math.max(spread, Math.hypot(sim.x[i] - s.cx, sim.z[i] - s.cz));
    const radius = Math.min(spread, 10) + Math.max(ownReach, enemyReach) + sim.tuning.speed * sim.movementScale * LEAD;
    // No enemy farther from the centre than spread + the longest reach on the field can be in anyone's reach.
    let engaged = false;
    const beyond = spread + this.maxReach;
    for (let j = 0; j < sim.used && !engaged; j++) {
      if (sim.hp[j] <= 0 || sim.team[j] === s.team || Math.hypot(sim.x[j] - s.cx, sim.z[j] - s.cz) > beyond) continue;
      for (const i of members) if (Math.hypot(sim.x[j] - sim.x[i], sim.z[j] - sim.z[i]) <= Math.max(this.reach[i], this.reach[j])) { engaged = true; break; }
      if (engaged) break;
    }
    const strength = [[0, 0], [0, 0]];
    for (let k = 0; k < sim.used; k++) {
      if (sim.hp[k] <= 0 || !sim.vehicles.onFoot(k) || Math.hypot(sim.x[k] - s.cx, sim.z[k] - s.cz) > radius) continue;
      const side = sim.team[k] === s.team ? 0 : 1;
      strength[side][0] += this.dps[k]; strength[side][1] += sim.hp[k];
    }
    const fleet = sim.vehicles;
    for (let n = 0; n < fleet.count; n++) {
      const v = fleet.active[n]; if (!isWalker(fleet.type[v]) || fleet.team[v] > 1 || Math.hypot(fleet.x[v] - s.cx, fleet.z[v] - s.cz) > radius) continue;
      const side = fleet.team[v] === s.team ? 0 : 1;
      strength[side][0] += sim.tuning.walkerCannonDamage / sim.tuning.walkerCannonInterval; strength[side][1] += fleet.hp[v];
    }
    const own = strength[0][0] * strength[0][1], them = strength[1][0] * strength[1][1];
    s.odds = own + them > 0 ? own / (own + them) : 0.5;
    s.engaged = engaged || this.going[s.team] && s.front < ownReach;

    // The line, as a depth short of the enemy front. Paced lines never run more than `slack` ahead of the stragglers.
    const depths = members.map(i => this.depthOf(s, sim.x[i], sim.z[i])).sort((a, b) => a - b);
    const straggler = depths[Math.min(depths.length - 1, Math.floor(depths.length * cfg.paceBy))], paced = (target: number) => Math.max(target, straggler - cfg.slack);
    const standoff = enemyReach + cfg.margin;
    s.pressLine = paced(ownReach * cfg.pressDepth); s.standoff = standoff;
    if (engaged) {
      if (s.odds >= cfg.pressAbove) { s.posture = 'press'; s.line = paced(ownReach * cfg.pressDepth); }
      else if (s.odds < cfg.fallBackBelow) { s.posture = 'fallBack'; s.line = standoff; }
      else { s.posture = 'hold'; s.line = Math.min(Number.isFinite(s.line) ? s.line : standoff, paced(ownReach * cfg.goDepth)); }
    } else if (this.going[s.team] && s.odds < cfg.fallBackBelow) { s.posture = 'fallBack'; s.line = standoff; }
    else if (this.going[s.team] && s.odds >= cfg.pressAbove) { s.posture = 'press'; s.line = paced(ownReach * cfg.pressDepth); }
    else if (this.going[s.team]) { s.posture = 'advance'; s.line = paced(ownReach * cfg.goDepth); }
    else { s.line = paced(standoff); s.posture = s.line <= standoff + 1e-6 ? 'wait' : 'approach'; }
  }

  /** The side goes in once enough of it is in place at the standoff, after `commitAfter` seconds of waiting, or when any squad is engaged. */
  private coordinate(team: number) {
    const sim = this.sim, cfg = this.config;
    if (this.going[team]) {
      let best: Squad | null = null;
      for (const s of this.squads) {
        if (s.team !== team) continue;
        if (s.posture === 'press') return;
        if ((s.posture === 'hold' || s.posture === 'advance') && s.odds >= cfg.spearheadAbove && (!best || s.odds > best.odds)) best = s;
      }
      if (best) { best.posture = 'press'; best.line = Math.min(best.line, best.pressLine); }
      return;
    }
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

  /** Support squads (outranging the side's main weapon) take their nearest main squad's press or fall back. */
  private follow(team: number) {
    const count = new Map<number, number>();
    for (const s of this.squads) if (s.team === team) count.set(s.kind, (count.get(s.kind) ?? 0) + s.ids.length);
    let main = -1, most = 0;
    for (const [kind, n] of [...count].sort((a, b) => a[0] - b[0])) if (n > most) { most = n; main = kind; }
    for (const s of this.squads) {
      if (s.team !== team || s.kind <= main) continue;
      let lead: Squad | null = null, best = Infinity;
      for (const o of this.squads) {
        if (o.team !== team || o.kind !== main) continue;
        const d = Math.hypot(o.cx - s.cx, o.cz - s.cz);
        if (d < best) { best = d; lead = o; }
      }
      if (!lead) continue;
      if (lead.posture === 'fallBack' && s.posture !== 'fallBack') { s.posture = 'fallBack'; s.line = Math.max(s.line, s.standoff); }
      else if (lead.posture === 'press' && s.posture !== 'press' && s.posture !== 'fallBack') { s.posture = 'press'; s.line = Math.min(s.line, s.pressLine); }
    }
  }

  /** Weapon class for squad forming: reach in tenths of a unit, or 0 when squads are mixed. */
  private kindOf(i: number) { return this.config.byWeapon ? Math.round(this.reach[i] * 10) : 0; }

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
  /** The nearest squad on the team, preferring one of weapon class `kind` when there is one. */
  private nearestSquad(team: number, x: number, z: number, not?: Squad, kind = 0) {
    let best: Squad | null = null, bestD = Infinity, same = false;
    for (const s of this.squads) {
      if (s === not || s.team !== team || !s.ids.length) continue;
      const match = s.kind === kind, d = Math.hypot(s.cx - x, s.cz - z);
      if (same && !match) continue;
      if ((match && !same) || d < bestD) { bestD = d; best = s; same = match; }
    }
    return best;
  }
}
