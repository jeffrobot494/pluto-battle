/**
 * Keeps the results library current (see ai/README.md): watches ai/weights and src/, and whenever something changes
 * runs scripts/ai-results.ts, which reruns only the cells that are out of date. A change during a refresh restarts it;
 * finished cells are already saved, so little is lost. Leave it running in a terminal:
 *
 *   npm run ai:watch
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { watch } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const DEBOUNCE = 3000;
let child: ChildProcess | null = null, timer: NodeJS.Timeout | null = null, again = false;

const stamp = () => new Date().toTimeString().slice(0, 8);
function refresh() {
  if (child) { again = true; child.kill(); return; }
  console.log(`${stamp()} refreshing results`);
  child = spawn(process.execPath, [...process.execArgv, join(ROOT, 'scripts/ai-results.ts')], { cwd: ROOT, stdio: 'inherit' });
  child.on('exit', code => {
    child = null;
    if (again) { again = false; refresh(); return; }
    console.log(`${stamp()} ${code === 0 ? 'up to date' : `refresh stopped (exit ${code})`}; watching`);
  });
}
const changed = (what: string) => { if (timer) clearTimeout(timer); timer = setTimeout(() => { console.log(`${stamp()} changed: ${what}`); refresh(); }, DEBOUNCE); };

watch(join(ROOT, 'ai/weights'), (_, f) => { if (f?.endsWith('.json')) changed(`ai/weights/${f}`); });
// ai-results works out which source files matter; anything under src/ may, so let it decide.
watch(join(ROOT, 'src'), { recursive: true }, (_, f) => { if (f?.endsWith('.ts')) changed(`src/${f.replace(/\\/g, '/')}`); });
watch(join(ROOT, 'scripts'), (_, f) => { if (f === 'ai-results.ts' || f === 'ai-results-worker.ts') changed(`scripts/${f}`); });
process.on('SIGINT', () => { child?.kill(); process.exit(0); });
refresh();
