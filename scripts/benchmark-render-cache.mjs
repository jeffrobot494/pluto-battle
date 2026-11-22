import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, symlinkSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve, join, dirname, relative, isAbsolute, sep } from 'node:path';
const project = resolve(import.meta.dirname, '..'), revision = '58d2419';
const output = join(project, 'artifacts/render-cache-benchmark');
mkdirSync(output, { recursive: true });
const baseline = join(output, 'before-' + revision);
if (!existsSync(join(baseline, '.snapshot-complete'))) {
  const names = execFileSync('git', ['ls-tree', '-r', '--name-only', revision, '--', 'src', 'content', 'ai/weights', 'ai/skills', 'index.html', 'package.json', 'vite.config.ts', 'tsconfig.json'], { cwd: project, encoding: 'utf8' }).trim().split(/\r?\n/);
  for (const name of names) {
    const target = resolve(baseline, name), within = relative(baseline, target);
    if (isAbsolute(within) || within === '..' || within.startsWith('..' + sep)) throw new Error('Invalid baseline snapshot path');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, execFileSync('git', ['show', revision + ':' + name], { cwd: project, maxBuffer: 8 * 1024 * 1024 }));
  }
  writeFileSync(join(baseline, '.snapshot-complete'), revision);
}
for (const folder of ['node_modules', 'public']) if (!existsSync(join(baseline, folder))) symlinkSync(join(project, folder), join(baseline, folder), 'junction');
const runs = Math.max(1, Number(process.env.COMPARE_RUNS ?? 3));
const count = Number(process.env.BATTLE_COUNT ?? 500);
if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error('BATTLE_COUNT must be 1–500 soldiers per team.');
const query = process.env.BATTLE_QUERY ?? '?sandbox=1&flat=1';
const sides = [{ key: 'before', source: baseline }, { key: 'after', source: project }];
const report = { baseline: revision, candidate: 'working tree', countPerTeam: count, query, runs, fixedResolution: true, uncapped: true, before: [], after: [] };
for (let run = 0; run < runs; run++) for (const side of run % 2 ? sides.slice().reverse() : sides) {
  const file = join(output, side.key + '-' + run + '.json');
  execFileSync(process.execPath, [join(project, 'scripts/terrain-benchmark.mjs')], { cwd: project, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, BATTLE_SOURCE: side.source, BATTLE_REPORT: file, BATTLE_COUNT: String(count), BATTLE_QUERY: query, BATTLE_UNCAPPED: '1', BATTLE_FIXED_RESOLUTION: '1' } });
  const data = JSON.parse(readFileSync(file, 'utf8')); report[side.key].push(data);
  console.log((run + 1) + '/' + runs + ' ' + side.key + ': ' + data.fps.toFixed(1) + ' FPS, render ' + data.renderMs.toFixed(3) + ' ms, p95 ' + data.p95.toFixed(2) + ' ms');
}
const median = values => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
report.summary = ['fps', 'p95', 'p99', 'renderMs', 'simulationMs', 'simulationRate', 'droppedSimulationSecondsDuringCapture'].map(key => {
  const before = report.before.map(r => r[key]), after = report.after.map(r => r[key]);
  const a = median(before), b = median(after);
  return { metric: key, before: a, after: b, changePercent: a ? (b / a - 1) * 100 : 0,
    beforeRange: [Math.min(...before), Math.max(...before)], afterRange: [Math.min(...after), Math.max(...after)],
    rangesOverlap: Math.min(...before) <= Math.max(...after) && Math.min(...after) <= Math.max(...before) };
});
await writeFile(join(output, 'comparison.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.summary, null, 2));
