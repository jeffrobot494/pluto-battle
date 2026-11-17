import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const { gameId } = JSON.parse(readFileSync(resolve(root, 'game.config.prod.json'), 'utf8'));
const directory = resolve(root, 'artifacts/analytics', new Date().toISOString().replace(/[:.]/g, '-'));
mkdirSync(directory, { recursive: true });
const reports = [
  ['funnel_steps_30d', 'funnel.csv'],
  ['session_end_summary_30d', 'exits.csv'],
  ['top_custom_events_30d', 'events.csv'],
  ['custom_event_metrics_30d', 'timings.csv'],
];
for (const [query, filename] of reports) {
  const result = spawnSync(process.platform === 'win32' ? 'rundot.exe' : 'rundot',
    ['analytics', 'export', query, '--game-id', gameId, '--output', resolve(directory, filename)],
    { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`Mission entry reports saved to ${directory}`);
