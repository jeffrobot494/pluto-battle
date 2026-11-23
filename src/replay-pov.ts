/**
 * Soldier's-eye replays: picks the soldier who saw the most action and lived, so the replay can be watched through
 * their eyes. The pick comes from a headless re-run of the replay after the battle (prototype: if the view works out,
 * these stats can be counted during the live battle instead, so there is no wait).
 */
import { CONFIG } from './config.ts';
import { openBattleReplay } from './ai/flag.ts';
import type { Replay } from './replay.ts';
import type { Team } from './simulation.ts';

export interface PovStats {
  id: number; team: Team; score: number;
  kills: number; damageDealt: number; damageTaken: number;
  /** Seconds an enemy was aiming at this soldier. */
  targetedSeconds: number;
  /** Ticks with an enemy bolt passing within NEAR_MISS units. */
  closeCalls: number;
  /** Explosions that went off within twice their radius. */
  blastsNear: number;
  shots: number;
}
export interface PovPick { best: PovStats | null; ranked: PovStats[]; desyncTick: number | null; ms: number }

/** Score weights. Damage counts in fractions of a full health bar, so the score holds at any health tuning. */
const WEIGHT = { kill: 20, dealt: 10, taken: 15, targeted: 1, closeCall: 0.3, blast: 4, shot: 0.1 };
const NEAR_MISS = 1.2;
const scoreOf = (s: PovStats, health: number) => s.kills * WEIGHT.kill + s.damageDealt / health * WEIGHT.dealt + s.damageTaken / health * WEIGHT.taken
  + s.targetedSeconds * WEIGHT.targeted + s.closeCalls * WEIGHT.closeCall + s.blastsNear * WEIGHT.blast + s.shots * WEIGHT.shot;

/**
 * Re-runs `replay` without rendering and ranks the soldiers of `team` who survived. Yields to the page every ~25 ms so the
 * UI stays responsive; `progress` gets 0–1.
 */
export async function pickPovSoldier(replay: Replay, team: Team = 0, progress?: (fraction: number) => void): Promise<PovPick> {
  const started = performance.now();
  const { sim, player } = openBattleReplay(replay);
  const stats = new Map<number, PovStats>();
  const statsOf = (slot: number) => {
    const id = sim.id[slot];
    let s = stats.get(id);
    if (!s) stats.set(id, s = { id, team: sim.team[slot] as Team, score: 0, kills: 0, damageDealt: 0, damageTaken: 0, targetedSeconds: 0, closeCalls: 0, blastsNear: 0, shots: 0 });
    return s;
  };
  // Who last hurt each soldier (by id), so a death credits the kill.
  const lastShooter = new Map<number, number>();
  sim.infantryObserver = {
    event(_sim, slot, kind) {
      if (kind !== 'died') return;
      const shooter = lastShooter.get(sim.id[slot]), j = shooter === undefined ? undefined : sim.byId.get(shooter);
      if (j !== undefined) statsOf(j).kills++;
    },
    hit(_sim, shooter, victim, damage) {
      statsOf(victim).damageTaken += damage;
      if (shooter >= 0) { statsOf(shooter).damageDealt += damage; lastShooter.set(sim.id[victim], sim.id[shooter]); }
    },
  };
  const nearStamp = new Int32Array(sim.capacity).fill(-1);
  const lastFire = new Float64Array(sim.capacity).fill(-Infinity), blastSeen = new Float64Array(sim.explosions.capacity).fill(-Infinity);
  let slice = performance.now();
  while (sim.tick < player.endTick) {
    sim.step();
    const dt = CONFIG.step;
    for (let i = 0; i < sim.used; i++) {
      if (sim.hp[i] <= 0) continue;
      if (sim.lastFire[i] !== lastFire[i] && Number.isFinite(sim.lastFire[i])) { lastFire[i] = sim.lastFire[i]; statsOf(i).shots++; }
      const target = sim.target[i], j = target ? sim.byId.get(target) : undefined;
      if (j !== undefined && sim.team[j] !== sim.team[i] && sim.hp[j] > 0) statsOf(j).targetedSeconds += dt;
    }
    // Enemy bolts flying close by, through the spatial grid (3×3 cells around each bolt).
    const p = sim.projectiles, g = sim.grid;
    for (let n = 0; n < p.count; n++) {
      const bx = p.x[n], by = p.y[n], bz = p.z[n], c0 = g.column(bx), r0 = g.row(bz);
      for (let r = Math.max(0, r0 - 1); r <= Math.min(g.rows - 1, r0 + 1); r++) for (let c = Math.max(0, c0 - 1); c <= Math.min(g.columns - 1, c0 + 1); c++) {
        for (let i = g.heads[r * g.columns + c]; i >= 0; i = g.next[i]) {
          if (sim.team[i] === p.team[n] || sim.hp[i] <= 0 || nearStamp[i] === sim.tick) continue;
          if ((sim.x[i] - bx) ** 2 + (sim.y[i] + 0.6 - by) ** 2 + (sim.z[i] - bz) ** 2 > NEAR_MISS ** 2) continue;
          nearStamp[i] = sim.tick; statsOf(i).closeCalls++;
        }
      }
    }
    const e = sim.explosions;
    for (let n = 0; n < e.capacity; n++) {
      if (e.at[n] === blastSeen[n] || !Number.isFinite(e.at[n])) continue;
      blastSeen[n] = e.at[n];
      const reach = (e.radius[n] * 2) ** 2;
      for (let i = 0; i < sim.used; i++) if (sim.hp[i] > 0 && (sim.x[i] - e.x[n]) ** 2 + (sim.z[i] - e.z[n]) ** 2 <= reach) statsOf(i).blastsNear++;
    }
    if (performance.now() - slice > 25) {
      progress?.(sim.tick / player.endTick);
      await new Promise(resolve => setTimeout(resolve, 0));
      slice = performance.now();
    }
  }
  const health = sim.tuning.health || 1;
  const ranked: PovStats[] = [];
  for (const s of stats.values()) {
    const slot = sim.byId.get(s.id);
    if (s.team !== team || slot === undefined || sim.hp[slot] <= 0) continue;
    s.score = scoreOf(s, health); ranked.push(s);
  }
  // Survivors nothing happened to still qualify (score 0), so any surviving soldier can be watched.
  for (let i = 0; i < sim.used; i++) if (sim.team[i] === team && sim.hp[i] > 0 && !stats.has(sim.id[i])) ranked.push({ ...statsOf(i) });
  ranked.sort((a, b) => b.score - a.score || a.id - b.id);
  progress?.(1);
  return { best: ranked[0] ?? null, ranked, desyncTick: player.desyncTick, ms: performance.now() - started };
}
