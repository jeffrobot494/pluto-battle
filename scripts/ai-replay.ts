/**
 * Replay report (see ai/README.md): re-runs a saved battle replay headlessly and prints what each side did over time, so
 * "why did this side lose?" takes one command. Checks every recorded state hash, so the numbers are the real battle.
 *
 *   node --experimental-strip-types --no-warnings scripts/ai-replay.ts                 newest file in artifacts/replays
 *   ... scripts/ai-replay.ts artifacts/replays/pluto-replay-<time>.json --every 2 --until 20
 *
 * Flags:
 *   <path>         a pluto-replay-*.json, or a pluto-flag-*.json (its replay up to the flag). Default: the newest in
 *                  artifacts/replays
 *   --every <s>    seconds per timeline row (default 3)
 *   --until <s>    stop after this many seconds (default: the whole battle)
 *
 * Timeline columns, per side and per row:
 *   alive, died      soldiers alive at the end of the row; deaths during it
 *   shots            shots fired during the row (every shot that leaves the barrel hits)
 *   reach            alive soldiers with an enemy inside their weapon's range at the row's end: guns in the fight
 *   front 2/5/10     alive soldiers within 2, 5 and 10 u (along the line of advance) of the side's most forward soldier.
 *                    A low 2/5 count against a high one on the other side means arriving piecemeal
 *   D, K             mean predicted danger and kill of the chosen candidates (model sides only)
 *   mix              share of decisions by chosen candidate kind (model sides only)
 */
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readJson } from '../src/ai/model-file.ts';
import { openBattleReplay } from '../src/ai/flag.ts';
import { ModelController } from '../src/ai/model-controller.ts';
import { TeamController } from '../src/ai/game-controllers.ts';
import { CONFIG } from '../src/config.ts';
import { validReplay, type Replay } from '../src/replay.ts';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
const every = Number(flag('--every') ?? 3), until = Number(flag('--until') ?? Infinity);
let path = args[0];
if (!path) {
  const dir = 'artifacts/replays', files = (await readdir(dir).catch(() => [] as string[])).filter(f => /^pluto-(replay|flag)-.*\.json$/.test(f));
  if (!files.length) throw new Error(`No replay given and none in ${dir}`);
  const times = await Promise.all(files.map(async f => ({ f, t: (await stat(join(dir, f))).mtimeMs })));
  path = join(dir, times.sort((a, b) => b.t - a.t)[0].f);
}
const data = await readJson(path) as { format?: string; replay?: Replay; tick?: number; note?: string };
const replay: Replay = data.format === 'pluto-flag' ? data.replay! : data as Replay;
if (!validReplay(replay)) throw new Error(`${path} is not a battle replay`);
const h = replay.header;
const SIDE = ['Plutonians', 'Sectoids'];
const sideName = (t: number) => { const s = h.soldierAi?.[t]; return `${SIDE[t]} (${s ? `${s.name}${s.skills ? '+skills' : ''} ${s.hash.slice(0, 8)}` : 'built-in'})`; };
const weapons = (t: number) => Object.entries(h.equipment[t] ?? {}).filter(([, n]) => n).map(([w, n]) => `${w} ${n}%`).join(' ');

console.log(path);
console.log(`${h.perTeam} v ${h.perTeam}, ${h.flat ? 'flat' : `terrain ${h.archetype ?? '?'} seed ${h.terrainSeed}`}, sim seed ${h.seed}, recorded ${h.recordedAt}`);
for (const t of [0, 1]) console.log(`  team ${t}: ${sideName(t)}; equipment ${weapons(t) || '?'}`);
const commands = replay.events.filter(e => e.kind === 'command').length;
console.log(`  outcome ${replay.outcome} at ${(replay.endTick * CONFIG.step).toFixed(1)}s; ${commands} player commands${data.format === 'pluto-flag' ? `; flag at ${((data.tick ?? 0) * CONFIG.step).toFixed(1)}s: "${data.note}"` : ''}`);

const { sim, player } = openBattleReplay(replay);
type Tally = { died: number; shots: number; decisions: number; danger: number; kill: number; kinds: Map<string, number>; shooters: Set<number> };
const tally = (): Tally[] => [0, 1].map(() => ({ died: 0, shots: 0, decisions: 0, danger: 0, kill: 0, kinds: new Map(), shooters: new Set() }));
let row = tally();
const total = tally();
const both = (t: number, f: (x: Tally) => void) => { f(row[t]); f(total[t]); };

const ctl = (sim as unknown as { infantryController: unknown }).infantryController;
const models = ctl instanceof ModelController ? [ctl]
  : ctl instanceof TeamController ? (ctl as unknown as { controllers: unknown[] }).controllers.filter((c): c is ModelController => c instanceof ModelController) : [];
for (const m of models) m.recorder = { record(r) {
  const c = r.observation.candidates[r.chosen], e = r.evaluations[r.chosen];
  both(r.observation.team, x => { x.decisions++; x.danger += e.danger; x.kill += e.kill; x.kinds.set(c.kind, (x.kinds.get(c.kind) ?? 0) + 1); });
} };
sim.infantryObserver = {
  event(s, slot, kind) {
    const t = s.team[slot];
    if (kind === 'fired') both(t, x => { x.shots++; x.shooters.add(s.id[slot]); });
    else if (kind === 'died') both(t, x => x.died++);
  },
  hit() {}, decided() {},
};

// Line of advance: from each side's starting centre toward the other's.
const centre = [0, 1].map(t => { let x = 0, z = 0, n = 0; for (let i = 0; i < sim.used; i++) if (sim.hp[i] > 0 && sim.team[i] === t) { x += sim.x[i]; z += sim.z[i]; n++; } return { x: x / n, z: z / n }; });
const axis = [0, 1].map(t => { const o = centre[1 - t], c = centre[t], d = Math.hypot(o.x - c.x, o.z - c.z) || 1; return { x: (o.x - c.x) / d, z: (o.z - c.z) / d }; });
const pct = (n: number, d: number) => `${(100 * n / Math.max(1, d)).toFixed(0)}%`;

function line(t: number, x: Tally) {
  const ahead: number[] = []; let reach = 0;
  for (let i = 0; i < sim.used; i++) {
    if (sim.hp[i] <= 0 || sim.team[i] !== t) continue;
    ahead.push(sim.x[i] * axis[t].x + sim.z[i] * axis[t].z);
    const range = sim.weaponFor(sim.weapon[i])?.range ?? sim.tuning.range;
    for (let j = 0; j < sim.used; j++) if (sim.hp[j] > 0 && sim.team[j] !== t && Math.hypot(sim.x[j] - sim.x[i], sim.z[j] - sim.z[i]) <= range) { reach++; break; }
  }
  const front = Math.max(...ahead), band = (d: number) => String(ahead.filter(a => front - a <= d).length).padStart(3);
  const mix = [...x.kinds].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${k} ${pct(n, x.decisions)}`).join(' ');
  const model = x.decisions ? ` D ${(x.danger / x.decisions).toFixed(2)} K ${(x.kill / x.decisions).toFixed(2)}  ${mix}` : '';
  return `T${t} alive ${String(ahead.length).padStart(3)} died ${String(x.died).padStart(3)} shots ${String(x.shots).padStart(4)} reach ${String(reach).padStart(3)} front ${ahead.length ? `${band(2)}/${band(5)}/${band(10)}` : '  -/  -/  -'}${model}`;
}

console.log(`\ntimeline (every ${every}s; see the header of scripts/ai-replay.ts for the columns)`);
const ticks = Math.max(1, Math.round(every / CONFIG.step)), stop = Math.round(until / CONFIG.step);
while (!player.finished && sim.tick < stop) {
  sim.step();
  if (sim.tick % ticks && !player.finished && sim.tick < stop) continue;
  const time = `${(sim.tick * CONFIG.step).toFixed(0).padStart(4)}s`;
  console.log(`${time} ${line(0, row[0])}\n${' '.repeat(time.length)} ${line(1, row[1])}`);
  row = tally();
}

console.log(`\ntotals${sim.tick < replay.endTick ? ` to ${(sim.tick * CONFIG.step).toFixed(0)}s` : ''}`);
for (const t of [0, 1]) {
  const x = total[t];
  const mix = [...x.kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${pct(n, x.decisions)}`).join(' ');
  console.log(`  ${sideName(t)}: died ${x.died}, shots ${x.shots} by ${x.shooters.size} soldiers${x.decisions ? `, ${x.decisions} decisions: ${mix}` : ''}`);
}
console.log(`  hash checks ${player.checkedHashes}, ${player.desyncTick === null ? 'all match' : `DESYNC from ${(player.desyncTick * CONFIG.step).toFixed(1)}s: numbers after that are not the recorded battle`}; result ${sim.result}${sim.tick >= replay.endTick && sim.result !== replay.outcome ? ` (recorded ${replay.outcome})` : ''}`);
