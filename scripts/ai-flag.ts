/**
 * Turns a flagged moment from the game (⚑ on the soldier card) into a scenario.
 *
 *   node --experimental-strip-types --no-warnings scripts/ai-flag.ts <pluto-flag-....json> [--back 2] [--radius 25]
 *       [--allies 8] [--enemies 16] [--seconds 8] [--name my-scenario] [--out ai/scenarios/flags] [--run]
 *
 * Re-runs the battle replay inside the flag to `--back` seconds before the flagged tick, keeps the flagged soldier
 * ("subject") and everyone on foot within `--radius`, and writes ai/scenarios/flags/<name>.json with placeholder
 * checks. If the battle used weights that are not in ai/weights, they are written next to the scenario.
 * `--run` then runs the scenario with those weights, like ai-test.
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { extractScenario, isFlag } from '../src/ai/flag.ts';
import { CONFIG } from '../src/config.ts';
import { parseModel } from '../src/ai/model.ts';

const args = process.argv.slice(2);
const value = (name: string) => { const n = args.indexOf(`--${name}`); return n >= 0 ? args[n + 1] : undefined; };
const number = (name: string) => { const v = value(name); return v === undefined ? undefined : Number(v); };
const valued = new Set(['--back', '--radius', '--allies', '--enemies', '--seconds', '--name', '--out']);
const file = args.find((a, n) => !a.startsWith('--') && !valued.has(args[n - 1]));
if (!file) { console.error('Usage: ai-flag.ts <flag.json> [--back s] [--radius u] [--allies n] [--enemies n] [--seconds s] [--name x] [--out dir] [--run]'); process.exit(1); }

const flag: unknown = JSON.parse(await readFile(file, 'utf8'));
if (!isFlag(flag)) throw new Error(`${file} is not a Pluto Battle flag file (⚑ on the soldier card saves one).`);
const out = value('out') ?? 'ai/scenarios/flags';
const { scenario, notes, reproduced, models } = extractScenario(flag, { back: number('back'), radius: number('radius'), allies: number('allies'), enemies: number('enemies'), seconds: number('seconds'), name: value('name') });
await mkdir(out, { recursive: true });
const path = join(out, `${scenario.name}.json`);
await writeFile(path, JSON.stringify(scenario, null, 2) + '\n');

// Weights: the model the battle used (a bundled file with the same hash, else the replay's copy saved beside the
// scenario); if the battle had no model, the newest bundled weights.
const team = flag.soldier.team, model = models[team] ?? models[1 - team];
const bundled = (await readdir('ai/weights')).filter(n => n.endsWith('.json')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
let weights: string | null = null;
if (model) {
  for (const name of bundled) {
    if (parseModel(JSON.parse(await readFile(join('ai/weights', name), 'utf8')), name).hash === model.hash) { weights = join('ai/weights', name); break; }
  }
  if (!weights) { weights = join(out, `${scenario.name}.weights.json`); await writeFile(weights, JSON.stringify(model.file, null, 2) + '\n'); }
} else if (bundled.length) {
  weights = join('ai/weights', bundled[bundled.length - 1]);
  notes.push(`The battle had no model; using the newest bundled weights, ${weights}.`);
}

const subject = scenario.soldiers[0], allies = scenario.soldiers.filter(s => s.name.startsWith('ally')), enemies = scenario.soldiers.filter(s => s.name.startsWith('enemy'));
const near = enemies.map(e => `${e.name} ${Math.hypot(e.x - subject.x, e.z - subject.z).toFixed(1)}u`).slice(0, 6).join(', ');
console.log(`Flag: soldier #${flag.soldierId} at ${(flag.tick * CONFIG.step).toFixed(1)}s — "${flag.note || '(no note)'}"`);
console.log(`Re-run ${reproduced ? 'matches the recorded battle' : 'DOES NOT match the recorded battle'}.`);
console.log(`Wrote ${path}: subject (${subject.weapons?.[0] ?? 'rifle'}, ${subject.hp ?? 'full'} hp) + ${allies.length} allies + ${enemies.length} enemies; ${scenario.timeLimit}s.`);
if (enemies.length) console.log(`Nearest enemies: ${near}`);
for (const n of notes) console.log(`- ${n}`);
const command = ['--experimental-strip-types', '--no-warnings', 'scripts/ai-test.ts', '--scenario', path, ...(weights ? ['--weights', weights] : []), '--baseline', 'legacy'];
console.log(`\nNext: edit the checks to say what "subject" should have done, then:\n  node ${command.join(' ')}`);
if (args.includes('--run')) {
  console.log('');
  try { execFileSync(process.execPath, command, { stdio: 'inherit' }); }
  catch (error) { process.exitCode = (error as { status?: number }).status ?? 1; }
}
