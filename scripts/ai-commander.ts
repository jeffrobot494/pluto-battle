/**
 * A commander timeline for one battle: every second (or --every s), each side's squads with their posture, odds, size
 * and line, whether the side has gone in, and guns in reach. For seeing why a commander-led model stalls or breaks.
 *
 *   node --experimental-strip-types --no-warnings scripts/ai-commander.ts --weights artifacts/ai/exp/v5.json [--opponent self|legacy|path] [--map craters:5] [--swapped] [--every 2] [--kinds]
 *
 * --kinds adds, per squad, its members' mean distance past the line (+ beyond, - short) and their last chosen kinds.
 */
import { loadModel } from '../src/ai/model-file.ts';
import { PLAY_TUNING, runBattle, woundedAt } from '../src/ai/sweep.ts';
import { CONFIG } from '../src/config.ts';
import { CANDIDATE_KIND_LIST } from '../src/ai/observation.ts';

const args = process.argv.slice(2), flag = (n: string, d?: string) => { const k = args.indexOf(`--${n}`); return k >= 0 ? args[k + 1] : d; };
const weights = flag('weights'), opp = flag('opponent', 'self')!, [archetype, seed] = flag('map', 'craters:5')!.split(':');
const every = Number(flag('every', '1')), time = Number(flag('time', '90'));
if (!weights) { console.error('--weights required'); process.exit(1); }
const candidate = await loadModel(weights);
const opponent = opp === 'self' ? 'self' as const : opp === 'legacy' ? null : await loadModel(opp);
const step = Math.round(every / CONFIG.step);
const short: Record<string, string> = { none: '-', approach: 'appr', wait: 'wait', advance: 'ADV', press: 'PRESS', hold: 'hold', fallBack: 'BACK' };

const kinds = args.includes('--kinds');
function detail(c: any, s: { ids: number[]; line: number }) {
  const sim = c.field.sim, cmd = c.field.commander, last: Int8Array = c.memory.lastKind, count: Record<string, number> = {};
  let ahead = 0;
  for (const id of s.ids) {
    const i = sim.byId.get(id); ahead += cmd.lineAhead(i, sim.x[i], sim.z[i]);
    const k = last[i] >= 0 ? CANDIDATE_KIND_LIST[last[i]] : '-'; count[k] = (count[k] ?? 0) + 1;
  }
  return `  past ${(ahead / s.ids.length).toFixed(1)}  ${Object.entries(count).map(([k, n]) => `${k} ${n}`).join(' ')}`;
}

const result = runBattle({
  candidate, opponent, archetype, terrainSeed: Number(seed), swapped: args.includes('--swapped'), perTeam: 30, time, seed: 201,
  weapons: [], every: 1, specialists: 'both', train: 'cand', wounded: woundedAt(PLAY_TUNING.health!), tuning: PLAY_TUNING,
  probe(sim, controllers) {
    if (sim.tick % step) return;
    const parts: string[] = [];
    for (const c of controllers) {
      const cmd = c.field?.commander;
      if (!cmd) continue;
      for (const team of [0, 1]) {
        const squads = cmd.squads.filter(s => s.team === team);
        if (!squads.length) continue;
        let guns = 0;
        for (let i = 0; i < sim.used; i++) {
          if (sim.team[i] !== team || sim.hp[i] <= 0) continue;
          const r = sim.longestRange(i);
          for (let j = 0; j < sim.used; j++) if (sim.hp[j] > 0 && sim.team[j] !== team && Math.hypot(sim.x[j] - sim.x[i], sim.z[j] - sim.z[i]) <= r) { guns++; break; }
        }
        parts.push(`T${team}${cmd.going[team] ? '*' : ' '} alive ${String(sim.alive[team]).padStart(2)} guns ${String(guns).padStart(2)} | ` +
          squads.map(s => `${short[s.posture]} ${s.ids.length} ${(s.odds * 100).toFixed(0)}% L${Number.isFinite(s.line) ? s.line.toFixed(1) : '∞'} F${s.front.toFixed(1)}${kinds ? detail(c, s) : ''}`).join(kinds ? '\n        ' : ', '));
      }
    }
    if (parts.length) console.log(`${(sim.tick * CONFIG.step).toFixed(0).padStart(3)}s  ${parts.join('\n      ')}`);
  },
});
console.log(`\n${result.label}: ${result.result}, survivors ${result.candidate.survivors} v ${result.opponent.survivors}, first contact ${result.firstContact}s`);
