/**
 * Headless soldier-AI runner (see ai/README.md).
 *
 *   npm run ai:test -- --scenario wounded-shotgunner --weights ai/weights/v1.json --trace shotgunner
 *   npm run ai:test -- --suite practice --weights ai/weights/v1.json --baseline legacy
 *
 * Flags:
 *   --scenario <name|path>   one scenario (repeatable); names resolve to ai/scenarios/<name>.json
 *   --suite <practice|validation>  every scenario in that suite (ai/scenarios/suites.json)
 *   --weights <path>         model weights for any side using the 'model' controller
 *   --opponent-weights <path>  weights for the opponent role when it is 'model' (head-to-head); default: --weights
 *   --skills <a,b>           attach skills (ai/skills/<name>.json) to --weights; --opponent-skills for --opponent-weights
 *   --candidate <model|legacy|scripted>, --opponent <model|legacy|scripted>   override the scenario's controllers
 *   --baseline <legacy|scripted|path.json>   also run the candidate role with this controller (or weights) and compare
 *   --trace <name,...>       soldiers to trace in full (default: the scenario's watch list); --trace-all for ring buffers on everyone
 *   --repeat <n>             runs per configuration; all must match (default 2 for a single scenario, 1 for suites)
 *   --timeline <ticks>       print a position/line-of-sight timeline for traced soldiers every n ticks
 *   --out <dir>              output folder (default artifacts/ai/runs)
 *   --swap                   army scenarios: also run with the factions swapped
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join, resolve, basename } from 'node:path';
import { ScenarioRun, validateScenario, type ControllerKind, type Scenario, type Scorecard } from '../src/ai/scenario.ts';
import { clearLine } from '../src/ai/scripted.ts';
import { type Model } from '../src/ai/model.ts';
import { loadModel, readJson } from '../src/ai/model-file.ts';
import { ModelController } from '../src/ai/model-controller.ts';
import { DecisionTrace } from '../src/ai/trace.ts';
import { recordScenarioReplay } from '../src/ai/replay-v2.ts';
import { compareCards, formatCard, formatComparison } from '../src/ai/report.ts';

interface Options {
  scenarios: string[]; suite?: string; weights?: string; opponentWeights?: string; skills: string[]; opponentSkills: string[]; candidate?: ControllerKind; opponent?: ControllerKind; baseline?: string;
  trace?: string[]; traceAll: boolean; repeat?: number; timeline?: number; out: string; swap: boolean; quiet: boolean;
}

function parse(argv: string[]): Options {
  const o: Options = { scenarios: [], skills: [], opponentSkills: [], traceAll: false, out: 'artifacts/ai/runs', swap: false, quiet: false };
  for (let n = 0; n < argv.length; n++) {
    const a = argv[n], v = () => { const x = argv[++n]; if (x === undefined) throw new Error(`${a} needs a value`); return x; };
    if (a === '--scenario') o.scenarios.push(v());
    else if (a === '--suite') o.suite = v();
    else if (a === '--weights') o.weights = v();
    else if (a === '--opponent-weights') o.opponentWeights = v();
    else if (a === '--skills') o.skills = v().split(',').filter(Boolean);
    else if (a === '--opponent-skills') o.opponentSkills = v().split(',').filter(Boolean);
    else if (a === '--candidate') o.candidate = kind(v());
    else if (a === '--opponent') o.opponent = kind(v());
    else if (a === '--baseline') o.baseline = v();
    else if (a === '--trace') o.trace = v().split(',').filter(Boolean);
    else if (a === '--trace-all') o.traceAll = true;
    else if (a === '--repeat') o.repeat = Number(v());
    else if (a === '--timeline') o.timeline = Number(v());
    else if (a === '--out') o.out = v();
    else if (a === '--swap') o.swap = true;
    else if (a === '--quiet') o.quiet = true;
    else throw new Error(`Unknown flag ${a}`);
  }
  return o;
}
function kind(v: string): ControllerKind {
  if (v !== 'model' && v !== 'legacy' && v !== 'scripted') throw new Error(`Controller must be model, legacy or scripted (got ${v})`);
  return v;
}

async function loadScenario(ref: string): Promise<Scenario> {
  const path = existsSync(ref) ? ref : join('ai/scenarios', `${ref}.json`);
  const data = await readJson(path);
  validateScenario(data);
  return data;
}

function revision() {
  try {
    const head = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
    const dirty = execSync('git status --porcelain -- src', { encoding: 'utf8' }).trim();
    return dirty ? `${head}+dirty` : head;
  } catch { return 'unknown'; }
}

interface Config { label: string; candidate: ControllerKind; opponent: ControllerKind; model?: Model; opponentModel?: Model; swapped: boolean }

function swapScenario(s: Scenario): Scenario {
  // Mirror the field (z → -z, x → -x) and swap teams so the other faction plays the candidate's side.
  return {
    ...s, name: `${s.name}~swapped`,
    soldiers: s.soldiers.map(u => ({ ...u, team: (1 - u.team) as 0 | 1, x: -u.x, z: -u.z, role: u.role ?? (u.team === 0 ? 'candidate' : 'opponent'),
      script: u.script?.map(st => ({ ...st, moveTo: st.moveTo ? [-st.moveTo[0], -st.moveTo[1]] as [number, number] : undefined })) })),
    army: s.army ? { ...s.army, roles: [s.army.roles[1], s.army.roles[0]] } : undefined,
    checks: s.checks?.map(c => c.type === 'teamSurvives' ? { ...c, team: (1 - c.team) as 0 | 1 } : c),
    terrain: s.terrain.kind === 'flat' ? { ...s.terrain, rocks: s.terrain.rocks?.map(r => ({ ...r, x: -r.x, z: -r.z })) } : s.terrain,
  };
}

function runOnce(scenario: Scenario, config: Config, traced: string[], o: Options) {
  const model = config.model;
  const controller = model ? new ModelController(model) : undefined;
  const opponentController = config.opponentModel ? new ModelController(config.opponentModel) : undefined;
  const run = new ScenarioRun(scenario, { candidate: config.candidate, opponent: config.opponent }, { model: controller, opponentModel: opponentController });
  const trace = new DecisionTrace(run, traced, { ringAll: o.traceAll });
  if (controller) controller.recorder = trace;
  if (opponentController) opponentController.recorder = trace;
  run.listeners.push(trace);
  const timeline: string[] = [];
  const card = run.run(() => {
    if (!o.timeline || run.sim.tick % o.timeline) return;
    const sim = run.sim, parts = [`t${String(sim.tick).padStart(5)}`];
    for (const name of traced) {
      const i = run.slot(name);
      if (i < 0) continue;
      const enemies: string[] = [];
      for (let j = 0; j < sim.used; j++) if (sim.hp[j] > 0 && sim.team[j] !== sim.team[i] && sim.hp[i] > 0) {
        enemies.push(`${run.label(sim.id[j])}@${Math.hypot(sim.x[j] - sim.x[i], sim.z[j] - sim.z[i]).toFixed(1)}${clearLine(sim, i, j) ? ' LOS' : ''}`);
      }
      parts.push(`${name} (${sim.x[i].toFixed(2)},${sim.z[i].toFixed(2)}) hp ${sim.hp[i].toFixed(0)} cd ${Math.max(0, sim.nextFire[i] - sim.time).toFixed(2)} | ${enemies.join(' ')}`);
    }
    timeline.push(parts.join('  '));
  });
  return { run, card, trace, timeline };
}

async function main() {
  const o = parse(process.argv.slice(2));
  const refs = [...o.scenarios];
  if (o.suite) {
    const suites = await readJson('ai/scenarios/suites.json') as Record<string, string[]>;
    if (!suites[o.suite]) throw new Error(`No suite ${o.suite} in ai/scenarios/suites.json`);
    refs.push(...suites[o.suite]);
  }
  if (!refs.length) throw new Error('Pass --scenario <name> or --suite <name>.');
  const model = o.weights ? await loadModel(o.weights, o.skills) : undefined;
  const opponentModel = o.opponentWeights ? await loadModel(o.opponentWeights, o.opponentSkills) : undefined;
  const vs = opponentModel ? `-vs-${opponentModel.name}-${opponentModel.hash.slice(0, 8)}` : '';
  const repeat = o.repeat ?? (refs.length === 1 ? 2 : 1);
  const rev = revision();
  const allCards: { scenario: string; candidate: Scorecard; baseline?: Scorecard }[] = [];
  let mismatch = false;

  for (const ref of refs) {
    const base = await loadScenario(ref);
    const variants = o.swap || (base.army && o.suite) ? [base, swapScenario(base)] : [base];
    for (const scenario of variants) {
      const candidate = o.candidate ?? scenario.controllers?.candidate ?? 'model', opponent = o.opponent ?? scenario.controllers?.opponent ?? 'scripted';
      if ((candidate === 'model' || opponent === 'model') && !model) throw new Error(`${scenario.name} uses the model controller: pass --weights.`);
      const versus = opponent === 'model' ? opponentModel : undefined;
      const configs: Config[] = [{ label: (candidate === 'model' ? `model-${model!.name}-${model!.hash.slice(0, 8)}` : candidate) + (versus ? vs : ''), candidate, opponent, model, opponentModel: versus, swapped: scenario !== base }];
      if (o.baseline) {
        if (o.baseline.endsWith('.json')) {
          const bm = await loadModel(o.baseline);
          configs.push({ label: `model-${bm.name}-${bm.hash.slice(0, 8)}` + (versus ? vs : ''), candidate: 'model', opponent: opponent === 'model' ? 'model' : opponent, model: bm, opponentModel: versus, swapped: false });
        } else configs.push({ label: kind(o.baseline) + (versus ? vs : ''), candidate: kind(o.baseline), opponent, model, opponentModel: versus, swapped: false });
      }
      const traced = o.trace ?? scenario.watch ?? [];
      const cards: Scorecard[] = [];
      for (const config of configs) {
        const runs = [];
        for (let r = 0; r < repeat; r++) runs.push(runOnce(scenario, config, traced, o));
        const first = runs[0];
        const same = runs.every(x => x.card.digest === first.card.digest && x.card.result === first.card.result);
        if (!same) mismatch = true;
        const dir = join(o.out, scenario.name, config.label);
        await mkdir(dir, { recursive: true });
        const card = { ...first.card, revision: rev, controllerLabel: config.label, weights: config.model ? { name: config.model.name, hash: config.model.hash, path: config.model.path } : null,
          opponentWeights: config.opponentModel ? { name: config.opponentModel.name, hash: config.opponentModel.hash, path: config.opponentModel.path } : null,
          settings: first.run.sim.tuning, determinism: { runs: repeat, digests: runs.map(x => x.card.digest), matching: same } };
        const traceData = first.trace.export();
        const replay = recordScenarioReplay(scenario, config, first.run, rev, { trace: traceData, scorecard: card });
        await writeFile(join(dir, 'scorecard.json'), JSON.stringify(card, null, 2));
        await writeFile(join(dir, 'trace.json'), JSON.stringify(traceData, null, 1));
        await writeFile(join(dir, 'replay.json'), JSON.stringify(replay));
        await writeFile(join(dir, 'log.json'), JSON.stringify(first.run.log));
        const text = formatCard(card, first.trace) + (first.timeline.length ? `\nTimeline\n${first.timeline.join('\n')}\n` : '');
        await writeFile(join(dir, 'summary.txt'), text);
        if (!o.quiet) {
          console.log(text);
          console.log(`  determinism: ${repeat} run(s), ${same ? 'matching' : 'MISMATCH'} digest ${runs.map(x => x.card.digest).join(' ')}`);
          console.log(`  wrote ${dir}/{summary.txt,scorecard.json,trace.json,replay.json}\n`);
        }
        cards.push(card);
      }
      allCards.push({ scenario: scenario.name, candidate: cards[0], baseline: cards[1] });
    }
  }
  if (allCards.length > 1 || o.baseline) {
    const comparison = compareCards(allCards);
    const text = formatComparison(comparison);
    console.log(text);
    await mkdir(o.out, { recursive: true });
    const tag = o.suite ?? basename(refs[0]).replace(/\.json$/, '');
    await writeFile(join(o.out, `${tag}-comparison.json`), JSON.stringify({ revision: rev, weights: model ? { name: model.name, hash: model.hash } : null, baseline: o.baseline ?? null, ...comparison }, null, 2));
    await writeFile(join(o.out, `${tag}-comparison.txt`), text);
  }
  if (mismatch) { console.error('Determinism check failed: repeated runs differ.'); process.exitCode = 1; }
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
void resolve;
