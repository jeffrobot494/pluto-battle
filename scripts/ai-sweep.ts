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
 *   --health <hp>              soldier health (default 20, the play tuning; 100 = code default)
 *   --range <u>                laser rifle range (default 18, the play tuning)
 *   --wounded <hp>             a soldier that ever drops below this is "wounded" for saved/lost counts (default 40% of health)
 *   --filter <text>            only runs whose label contains this
 *   --save <path>              write every run and the tally as JSON
 *   --compare <path>           compare digests with a saved sweep: the same digest means the same fight, bit for bit
 *   --quiet                    tally only
 *   --wall-clock <s>           real-time limit per battle (default 300): a battle past it stops and is reported as timed out
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { WeaponName } from '../src/ai/scenario.ts';
import { loadModel, readJson } from '../src/ai/model-file.ts';
import { INFANTRY_ITEM_ID } from '../src/equipment.ts';
import { PLAY_TUNING, maps, runBattle, tallyRuns, woundedAt, type RunResult } from '../src/ai/sweep.ts';

interface Options {
  weights?: string; skills: string[]; opponent: string; opponentSkills: string[]; maps: string; perTeam: number; time: number; seed: number;
  oneSide: boolean; weapons: WeaponName[]; every: number; specialists: 'both' | 'cand'; train: 'cand' | 'both' | 'none'; wounded: number;
  filter: string; save?: string; compare?: string; quiet: boolean; wallClock: number; health: number; range: number; woundedSet: boolean;
}

function parse(argv: string[]): Options {
  const o: Options = { skills: [], opponent: 'legacy', opponentSkills: [], maps: 'tune', perTeam: 30, time: 90, seed: 201, oneSide: false,
    weapons: [], every: 1, specialists: 'both', train: 'cand', wounded: 0, filter: '', quiet: false, wallClock: 300, health: PLAY_TUNING.health!, range: PLAY_TUNING.range!, woundedSet: false };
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
    else if (a === '--wounded') { o.wounded = Number(v()); o.woundedSet = true; }
    else if (a === '--health') o.health = Number(v());
    else if (a === '--range') o.range = Number(v());
    else if (a === '--filter') o.filter = v();
    else if (a === '--save') o.save = v();
    else if (a === '--compare') o.compare = v();
    else if (a === '--quiet') o.quiet = true;
    else if (a === '--wall-clock') o.wallClock = Number(v());
    else throw new Error(`Unknown flag ${a}`);
  }
  if (!o.weights) throw new Error('Pass --weights <path|legacy>.');
  for (const w of o.weapons) if (!(w in INFANTRY_ITEM_ID)) throw new Error(`Unknown weapon ${w}`);
  if (!(o.every >= 1) || !Number.isInteger(o.every)) throw new Error('--every must be a positive integer');
  if (!o.woundedSet) o.wounded = woundedAt(o.health);
  return o;
}
function oneOf<T extends string>(v: string, options: readonly T[], flag: string): T {
  if (!options.includes(v as T)) throw new Error(`${flag} must be one of ${options.join(', ')} (got ${v})`);
  return v as T;
}

async function main() {
  const o = parse(process.argv.slice(2));
  const candidateModel = o.weights === 'legacy' ? null : await loadModel(o.weights!, o.skills);
  const mirror = o.opponent === 'self', opponentLegacy = o.opponent === 'legacy';
  const opponentModel = mirror || opponentLegacy ? null : await loadModel(o.opponent, o.opponentSkills);
  if (mirror && !candidateModel) throw new Error('--opponent self needs model weights (for legacy vs legacy use --weights legacy --opponent legacy).');
  const mask = o.weapons.reduce((m, w) => m | (1 << INFANTRY_ITEM_ID[w]), 0);
  const name = (m: typeof candidateModel) => m ? `${m.name} ${m.hash.slice(0, 8)}` : 'legacy'; // withSkills puts skill names in m.name
  const header = `${name(candidateModel)} vs ${mirror ? 'itself' : opponentLegacy ? 'legacy' : name(opponentModel)}, ${o.perTeam} v ${o.perTeam}, maps ${o.maps}` +
    (o.weapons.length ? `, every ${o.every === 1 ? '' : o.every + 'th '}soldier (${o.specialists}) carries ${o.weapons}, trained: ${o.train}` : '');
  console.log(header);

  const results: RunResult[] = [];
  for (const [archetype, terrainSeed] of maps(o.maps)) for (const swapped of o.oneSide ? [false] : [false, true]) {
    const label = `${archetype}:${terrainSeed}${swapped ? ' swapped' : ''}`;
    if (o.filter && !label.includes(o.filter)) continue;
    const r = runBattle({
      candidate: candidateModel, opponent: mirror ? 'self' : opponentModel, archetype, terrainSeed, swapped, perTeam: o.perTeam, time: o.time, seed: o.seed,
      weapons: o.weapons, every: o.every, specialists: o.specialists, train: o.train, wounded: o.wounded, wallClock: o.wallClock, tuning: { health: o.health, range: o.range },
    });
    results.push(r);
    if (!o.quiet) {
      const c = r.candidate, p = r.opponent, pad = (n: number | string, w = 2) => String(n).padStart(w);
      const spec = mask ? `  specialists dead ${pad(c.specialistsDead)}/${c.specialists} vs ${pad(p.specialistsDead)}/${p.specialists}` : '';
      console.log(`${label.padEnd(22)} survivors ${pad(c.survivors)} v ${pad(p.survivors)}  wounded saved ${pad(c.woundedSaved)} lost ${pad(c.woundedLost)}  friendly hits ${pad(c.friendlyHits, 3)} v ${pad(p.friendlyHits, 3)}${spec}  first death ${r.firstDeath === null ? '   -' : pad(r.firstDeath.toFixed(1), 4)}s  ${r.result} ${r.seconds}s  ${r.digest}${r.timedOut ? `  TIMED OUT after ${r.wallSeconds}s real time` : ''}`);
    }
  }
  if (!results.length) throw new Error('No runs matched.');

  const tally = tallyRuns(results);
  console.log(`\n${tally.runs} runs: ${tally.wins}-${tally.losses}${tally.draws ? ` (${tally.draws} drawn)` : ''} on survivors` + (tally.timedOut ? `, ${tally.timedOut} TIMED OUT` : '') + (mirror && o.train !== 'cand' ? ' (a symmetric mirror: expect about even)' : ''));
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
