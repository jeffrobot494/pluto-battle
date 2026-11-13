/**
 * Army sweep (see ai/README.md): generated-map army battles over a set of maps, each map from both sides, one line per
 * run and a tally at the end. This is the evidence behind "14-2 over 8 maps x both sides" claims for weights and skills.
 *
 *   node --experimental-strip-types --no-warnings scripts/ai-sweep.ts --weights ai/weights/v4.json
 *   ... --weights ai/weights/v5.json --opponent ai/weights/v4.json          head-to-head
 *   ... --weights ai/weights/v4.json --opponent self --skills rocket-crowd --weapons rocket --train cand
 *   ... --weights ai/weights/v4.json --opponent self --save before.json     then --compare before.json after a code change
 *
 * Flags:
 *   --weights <path|legacy>    the candidate side (required)
 *   --skills <a,b>             skills attached to --weights
 *   --opponent <legacy|self|path.json>  the other side (default legacy). self = the candidate's own controller on both
 *                              sides: a mirror, where wins only mean something when training differs between sides
 *   --opponent-skills <a,b>    skills attached to --opponent weights
 *   --maps <set|list>          tune (default, 8 maps), quick (first 4 of tune), validation (craters:3, the army-craters
 *                              map: don't tune against it), holdout (archetypes tune never uses), all, skill-reports
 *                              (reproduces the README's skill numbers), or a list like craters:5,canyon:23
 *   --per-team <n>             soldiers per side (default 30)
 *   --time <s>                 time limit in seconds (default 90)
 *   --seed <n>                 simulation seed (default 201)
 *   --one-side                 skip the swapped run (by default every map runs from both sides)
 *   --weapons <a,b>            extra weapons for specialists (every army soldier already has the laser rifle)
 *   --every <n>                every nth soldier per side is a specialist (default 1 = everyone; needs --weapons)
 *   --specialists <both|cand>  which sides get specialists (default both)
 *   --train <cand|both|none>   which sides' specialists are trained in --weapons (default cand)
 *   --wounded <hp>             a soldier that ever drops below this is "wounded" for saved/lost counts (default 40)
 *   --filter <text>            only runs whose label contains this
 *   --save <path>              write every run and the tally as JSON
 *   --compare <path>           compare digests with a saved sweep: the same digest means the same fight, bit for bit
 *   --quiet                    tally only
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ScenarioRun, type Scenario, type Role, type WeaponName } from '../src/ai/scenario.ts';
import { loadModel, readJson } from '../src/ai/model-file.ts';
import { ModelController } from '../src/ai/model-controller.ts';
import { CONFIG, WEAPON_ID } from '../src/config.ts';

const MAP_SETS: Record<string, [string, number][]> = {
  // The maps v3, v4 and both skills were tuned and reported on. craters:3 is left out: it is the validation army map.
  tune: [['craters', 5], ['badlands', 7], ['mesas', 11], ['craters', 13], ['badlands', 17], ['mesas', 19], ['canyon', 23], ['fortress', 29]],
  validation: [['craters', 3]],
  // Archetypes no weights were tuned on, for a generalisation check.
  holdout: [['terraces', 31], ['valley', 37], ['blades', 41], ['escarpment', 43], ['ice', 47], ['massif', 53]],
  // The set the rocket-crowd and sniper-range results in ai/README.md were measured on (craters:3 instead of craters:13).
  // Kept only to reproduce those numbers; new work reports on tune.
  'skill-reports': [['craters', 3], ['craters', 5], ['badlands', 7], ['mesas', 11], ['badlands', 17], ['mesas', 19], ['canyon', 23], ['fortress', 29]],
};
MAP_SETS.quick = MAP_SETS.tune.slice(0, 4);
MAP_SETS.all = [...MAP_SETS.tune, ...MAP_SETS.validation, ...MAP_SETS.holdout];

interface Options {
  weights?: string; skills: string[]; opponent: string; opponentSkills: string[]; maps: string; perTeam: number; time: number; seed: number;
  oneSide: boolean; weapons: WeaponName[]; every: number; specialists: 'both' | 'cand'; train: 'cand' | 'both' | 'none'; wounded: number;
  filter: string; save?: string; compare?: string; quiet: boolean;
}

function parse(argv: string[]): Options {
  const o: Options = { skills: [], opponent: 'legacy', opponentSkills: [], maps: 'tune', perTeam: 30, time: 90, seed: 201, oneSide: false,
    weapons: [], every: 1, specialists: 'both', train: 'cand', wounded: 40, filter: '', quiet: false };
  const list = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean);
  for (let n = 0; n < argv.length; n++) {
    const a = argv[n], v = () => { const x = argv[++n]; if (x === undefined) throw new Error(`${a} needs a value`); return x; };
    if (a === '--weights') o.weights = v();
    else if (a === '--skills') o.skills = list(v());
    else if (a === '--opponent') o.opponent = v();
    else if (a === '--opponent-skills') o.opponentSkills = list(v());
    else if (a === '--maps') o.maps = v();
    else if (a === '--per-team') o.perTeam = Number(v());
    else if (a === '--time') o.time = Number(v());
    else if (a === '--seed') o.seed = Number(v());
    else if (a === '--one-side') o.oneSide = true;
    else if (a === '--weapons') o.weapons = list(v()) as WeaponName[];
    else if (a === '--every') o.every = Number(v());
    else if (a === '--specialists') o.specialists = oneOf(v(), ['both', 'cand'] as const, a);
    else if (a === '--train') o.train = oneOf(v(), ['cand', 'both', 'none'] as const, a);
    else if (a === '--wounded') o.wounded = Number(v());
    else if (a === '--filter') o.filter = v();
    else if (a === '--save') o.save = v();
    else if (a === '--compare') o.compare = v();
    else if (a === '--quiet') o.quiet = true;
    else throw new Error(`Unknown flag ${a}`);
  }
  if (!o.weights) throw new Error('Pass --weights <path|legacy>.');
  for (const w of o.weapons) if (!(w in WEAPON_ID)) throw new Error(`Unknown weapon ${w}`);
  if (!(o.every >= 1) || !Number.isInteger(o.every)) throw new Error('--every must be a positive integer');
  return o;
}
function oneOf<T extends string>(v: string, options: readonly T[], flag: string): T {
  if (!options.includes(v as T)) throw new Error(`${flag} must be one of ${options.join(', ')} (got ${v})`);
  return v as T;
}

function maps(spec: string): [string, number][] {
  if (MAP_SETS[spec]) return MAP_SETS[spec];
  return spec.split(',').map(m => {
    const [archetype, seed] = m.split(':');
    if (!archetype || !Number.isInteger(Number(seed))) throw new Error(`Map ${m}: use archetype:seed, or one of ${Object.keys(MAP_SETS).join(', ')}`);
    return [archetype, Number(seed)];
  });
}

interface RunResult {
  label: string; archetype: string; terrainSeed: number; swapped: boolean; result: string; seconds: number; firstDeath: number | null; digest: string;
  candidate: SideStats; opponent: SideStats;
}
interface SideStats { soldiers: number; survivors: number; dead: number; woundedSaved: number; woundedLost: number; friendlyHits: number; specialists: number; specialistsDead: number; damageDealt: number }

async function main() {
  const o = parse(process.argv.slice(2));
  const candidateModel = o.weights === 'legacy' ? undefined : await loadModel(o.weights!, o.skills);
  const mirror = o.opponent === 'self', opponentLegacy = o.opponent === 'legacy';
  const opponentModel = mirror || opponentLegacy ? undefined : await loadModel(o.opponent, o.opponentSkills);
  if (mirror && !candidateModel) throw new Error('--opponent self needs model weights (for legacy vs legacy use --weights legacy --opponent legacy).');
  const mask = o.weapons.reduce((m, w) => m | (1 << WEAPON_ID[w]), 0);
  const name = (m: typeof candidateModel) => m ? `${m.name} ${m.hash.slice(0, 8)}` : 'legacy'; // withSkills puts skill names in m.name
  const header = `${name(candidateModel)} vs ${mirror ? 'itself' : opponentLegacy ? 'legacy' : name(opponentModel)}, ${o.perTeam} v ${o.perTeam}, maps ${o.maps}` +
    (o.weapons.length ? `, every ${o.every === 1 ? '' : o.every + 'th '}soldier (${o.specialists}) carries ${o.weapons}, trained: ${o.train}` : '');
  console.log(header);

  const results: RunResult[] = [];
  for (const [archetype, terrainSeed] of maps(o.maps)) for (const swapped of o.oneSide ? [false] : [false, true]) {
    const label = `${archetype}:${terrainSeed}${swapped ? ' swapped' : ''}`;
    if (o.filter && !label.includes(o.filter)) continue;
    const roles: [Role, Role] = swapped ? ['opponent', 'candidate'] : ['candidate', 'opponent'];
    const scenario: Scenario = {
      version: 1, name: `sweep-${archetype}-${terrainSeed}`, seed: o.seed, terrain: { kind: 'generated', seed: terrainSeed, archetype },
      controllers: { candidate: candidateModel ? 'model' : 'legacy', opponent: opponentLegacy ? 'legacy' : 'model' },
      army: { perTeam: o.perTeam, roles }, soldiers: [], timeLimit: o.time, checks: [],
    };
    const controller = candidateModel ? new ModelController(candidateModel) : undefined;
    const run = new ScenarioRun(scenario, scenario.controllers, { model: controller, opponentModel: opponentModel ? new ModelController(opponentModel) : undefined });
    const sim = run.sim, roleOf = (slot: number) => run.roleOf.get(sim.id[slot])!;

    // Specialists: every nth army soldier per side gets --weapons, and training per --train.
    const specialist = new Set<number>(), count = [0, 0];
    if (mask) for (let i = 0; i < sim.used; i++) {
      const role = roleOf(i);
      if (o.specialists === 'cand' && role !== 'candidate') continue;
      if (count[sim.team[i]]++ % o.every) continue;
      sim.inventory[i] |= mask; specialist.add(sim.id[i]);
      if (o.train === 'both' || (o.train === 'cand' && role === 'candidate')) sim.skills[i] |= mask;
    }

    const wounded = new Set<number>(), total = sim.used;
    let firstDeath: number | null = null;
    while (!run.done) {
      run.beforeStep(); sim.step(); run.afterStep();
      for (let i = 0; i < sim.used; i++) if (sim.hp[i] > 0 && sim.hp[i] < o.wounded) wounded.add(sim.id[i]);
      if (firstDeath === null && sim.alive[0] + sim.alive[1] < total) firstDeath = +(sim.tick * CONFIG.step).toFixed(1);
    }
    const card = run.scorecard();
    const side = (role: Role): SideStats => {
      const list = card.soldiers.filter(m => m.role === role);
      return {
        soldiers: list.length, survivors: list.filter(m => m.alive).length, dead: list.filter(m => !m.alive).length,
        woundedSaved: list.filter(m => wounded.has(m.id) && m.alive).length, woundedLost: list.filter(m => wounded.has(m.id) && !m.alive).length,
        friendlyHits: run.log.filter(e => e.kind === 'hit' && typeof e.detail === 'number' && e.other !== undefined && run.roleOf.get(e.id) === role && run.roleOf.get(e.other) === role).length,
        specialists: list.filter(m => specialist.has(m.id)).length, specialistsDead: list.filter(m => specialist.has(m.id) && !m.alive).length,
        damageDealt: card.sides[role].damageDealt,
      };
    };
    const r: RunResult = { label, archetype, terrainSeed, swapped, result: card.result, seconds: card.seconds, firstDeath, digest: card.digest, candidate: side('candidate'), opponent: side('opponent') };
    results.push(r);
    if (!o.quiet) {
      const c = r.candidate, p = r.opponent, pad = (n: number | string, w = 2) => String(n).padStart(w);
      const spec = mask ? `  specialists dead ${pad(c.specialistsDead)}/${c.specialists} vs ${pad(p.specialistsDead)}/${p.specialists}` : '';
      console.log(`${label.padEnd(22)} survivors ${pad(c.survivors)} v ${pad(p.survivors)}  wounded saved ${pad(c.woundedSaved)} lost ${pad(c.woundedLost)}  friendly hits ${pad(c.friendlyHits, 3)} v ${pad(p.friendlyHits, 3)}${spec}  first death ${firstDeath === null ? '   -' : pad(firstDeath.toFixed(1), 4)}s  ${card.result} ${card.seconds}s  ${card.digest}`);
    }
  }
  if (!results.length) throw new Error('No runs matched.');

  const sum = (f: (r: RunResult) => number) => results.reduce((a, r) => a + f(r), 0);
  const tally = {
    runs: results.length,
    wins: results.filter(r => r.candidate.survivors > r.opponent.survivors).length,
    losses: results.filter(r => r.candidate.survivors < r.opponent.survivors).length,
    draws: results.filter(r => r.candidate.survivors === r.opponent.survivors).length,
    candidateDead: sum(r => r.candidate.dead), opponentDead: sum(r => r.opponent.dead),
    woundedSaved: sum(r => r.candidate.woundedSaved), woundedLost: sum(r => r.candidate.woundedLost),
    opponentWoundedSaved: sum(r => r.opponent.woundedSaved), opponentWoundedLost: sum(r => r.opponent.woundedLost),
    candidateFriendlyHits: sum(r => r.candidate.friendlyHits), opponentFriendlyHits: sum(r => r.opponent.friendlyHits),
    candidateSpecialists: `${sum(r => r.candidate.specialistsDead)}/${sum(r => r.candidate.specialists)}`, opponentSpecialists: `${sum(r => r.opponent.specialistsDead)}/${sum(r => r.opponent.specialists)}`,
    meanSeconds: +(sum(r => r.seconds) / results.length).toFixed(1),
  };
  console.log(`\n${tally.runs} runs: ${tally.wins}-${tally.losses}${tally.draws ? ` (${tally.draws} drawn)` : ''} on survivors` + (mirror && o.train !== 'cand' ? ' (a symmetric mirror: expect about even)' : ''));
  console.log(`  dead ${tally.candidateDead} vs ${tally.opponentDead}; wounded saved/lost ${tally.woundedSaved}/${tally.woundedLost} vs ${tally.opponentWoundedSaved}/${tally.opponentWoundedLost}; friendly hits ${tally.candidateFriendlyHits} vs ${tally.opponentFriendlyHits}` +
    (mask ? `; specialists dead ${tally.candidateSpecialists} vs ${tally.opponentSpecialists}` : '') + `; mean ${tally.meanSeconds}s`);

  if (o.compare) {
    const before = await readJson(o.compare) as { header: string; runs: RunResult[] };
    const old = new Map(before.runs.map(r => [r.label, r]));
    const changed = results.filter(r => old.has(r.label) && old.get(r.label)!.digest !== r.digest), missing = results.filter(r => !old.has(r.label));
    console.log(`\nCompared with ${o.compare} (${before.header}):`);
    console.log(changed.length ? `  ${changed.length} of ${results.length - missing.length} runs CHANGED: ${changed.map(r => `${r.label} ${old.get(r.label)!.digest}->${r.digest}`).join(', ')}` : `  all ${results.length - missing.length} digests identical`);
    if (missing.length) console.log(`  not in the saved sweep: ${missing.map(r => r.label).join(', ')}`);
    if (changed.length) process.exitCode = 1;
  }
  if (o.save) {
    await mkdir(dirname(o.save), { recursive: true });
    await writeFile(o.save, JSON.stringify({ header, options: o, tally, runs: results }, null, 2));
    console.log(`wrote ${o.save}`);
  }
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
