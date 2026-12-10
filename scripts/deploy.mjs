// `npm run deploy`: builds the session-proof release, deploys it with `rundot deploy --json`, then appends the build ID
// baked into that bundle (dist/build-id.txt, see vite.config.ts) and the version Run assigned it to analytics/builds.json.
// That log is the only link between a stored session's build ID and Run's game_version. Commit it after each deploy.
// Extra arguments go to rundot deploy: npm run deploy -- --bump Patch --changelog "..."
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
export const BUILD_LOG = resolve(root, 'analytics/builds.json');

/** The result line `rundot deploy --json` prints; throws unless it reports a successful deploy with a version. */
export function parseDeployResult(stdout) {
  const lines = stdout.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('{'));
  for (const line of lines.reverse()) {
    let result;
    try { result = JSON.parse(line); } catch { continue; }
    if (result.success === false) throw new Error(`rundot deploy reported failure: ${line}`);
    if (typeof result.version === 'string' && result.version) return result;
  }
  throw new Error('rundot deploy printed no JSON result with a version');
}

/** Adds one deploy to the log (a JSON array, oldest first). A rerun of the same build and version is not added twice. */
export function appendBuildLog(path, entry) {
  const log = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
  if (!Array.isArray(log)) throw new Error(`${path} is not a JSON array`);
  if (!log.some(e => e.buildId === entry.buildId && e.runVersion === entry.runVersion)) log.push(entry);
  writeFileSync(path, JSON.stringify(log, null, 2) + '\n', 'utf8');
  return log;
}

function main() {
  // npm supplies npm_execpath; use Node directly so Windows needs no shell interpolation.
  const build = spawnSync(process.execPath, [process.env.npm_execpath, 'run', 'build:session-proof'], { stdio: 'inherit' });
  if (build.error) throw build.error;
  if (build.status !== 0) process.exit(build.status ?? 1);
  const buildId = readFileSync(resolve(root, 'dist/build-id.txt'), 'utf8').trim();
  if (!buildId) throw new Error('dist/build-id.txt is empty');

  // stdin and stderr stay on the terminal for any prompt; stdout is captured for the result line and echoed.
  const deploy = spawnSync('rundot', ['deploy', '--json', ...process.argv.slice(2)],
    { cwd: root, stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8', windowsHide: true });
  if (deploy.error) throw deploy.error;
  process.stdout.write(deploy.stdout ?? '');
  if (deploy.status !== 0) process.exit(deploy.status ?? 1);
  let result;
  try { result = parseDeployResult(deploy.stdout ?? ''); } catch (error) {
    throw new Error(`${error.message}. The deploy may have gone through: add {"runVersion": "<version>", "buildId": "${buildId}"} to analytics/builds.json by hand`);
  }
  appendBuildLog(BUILD_LOG, { runVersion: result.version, buildId, gameId: result.gameId ?? null,
    deployedAtUtc: new Date().toISOString() });
  console.log(`Logged ${result.version} = ${buildId} in analytics/builds.json; commit it.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) { console.error(`Deploy: ${error.message}`); process.exit(1); }
}
