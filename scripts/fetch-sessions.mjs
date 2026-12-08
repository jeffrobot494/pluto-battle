import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { JOURNEY_STORAGE_KEY, JOURNEY_DISCOVERY_MODE, parseJourneyBundle } from '../src/journey-storage.ts';

const root = resolve(import.meta.dirname, '..');
const digest = value => createHash('sha256').update(value).digest('hex');
function atomicJson(path, value) {
  writeFileSync(`${path}.tmp`, JSON.stringify(value, null, 2) + '\n');
  renameSync(`${path}.tmp`, path);
}
export function runCli(args) {
  const result = spawnSync(process.platform === 'win32' ? 'rundot.exe' : 'rundot', args,
    { cwd: root, encoding: 'utf8', timeout: 30_000 });
  if (result.error || result.status !== 0) throw new Error(`Run CLI failed: ${args.slice(0, 2).join(' ')}. Check creator login/access and network.`);
}

/** Read-only creator commands; only the proof key is downloaded, never a whole player save. */
export function fetchSessions({ gameId, output, players = [], limit = 50 }, run = runCli) {
  if (typeof gameId !== 'string' || !gameId) throw new Error('A game ID is required');
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error('Limit must be 1–500');
  mkdirSync(output, { recursive: true });
  const manifest = { fetchedAtUtc: new Date().toISOString(), gameId, discovery: players.length ? 'explicit-player-ids' : 'leaderboard',
    limit, possiblyTruncated: false, players: [], failures: [] };
  if (!players.length) {
    const configPath = resolve(output, 'discovery-config.json');
    run(['leaderboard', 'config', '--game-id', gameId, '--save', configPath]);
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const instance = config.instances?.find(i => i.mode === JOURNEY_DISCOVERY_MODE && i.period === 'alltime');
    // CLI config resolves the public release even when the proof is deployed privately. The fixed mode's instance
    // naming was confirmed against the real private guest test; query it without changing any release/config.
    const boardId = instance?.leaderboardId ?? `${gameId}_${JOURNEY_DISCOVERY_MODE}_alltime`;
    if (!instance?.leaderboardId) manifest.discovery = 'private-board-fallback';
    const scoresPath = resolve(output, 'discovery-scores.json');
    run(['leaderboard', 'scores', boardId, '--game-id', gameId, '--limit', String(limit), '--include-shadow-banned', '--save', scoresPath]);
    const scores = JSON.parse(readFileSync(scoresPath, 'utf8'));
    if (!Array.isArray(scores.entries) || (scores.shadowBannedEntries != null && !Array.isArray(scores.shadowBannedEntries))) throw new Error('Unsupported leaderboard JSON shape');
    const entries = [...scores.entries, ...(scores.shadowBannedEntries ?? [])].filter(e => !e.isSeed);
    if (!instance?.leaderboardId && entries.length === 0) throw new Error('Public config has no proof board and the private-board lookup found no players. Verify deployment or use --player <id>.');
    if (entries.some(e => typeof e.profileId !== 'string' || !e.profileId)) throw new Error('Leaderboard entries lack profileId; cannot discover players');
    players = entries.map(e => e.profileId);
    manifest.possiblyTruncated = scores.entries.length >= limit;
  }
  for (const playerId of new Set(players)) {
    try {
      if (typeof playerId !== 'string' || !playerId || playerId === 'unknown-user') throw new Error('Invalid player ID');
      const rawPath = resolve(output, `${digest(playerId)}-source.json`);
      run(['storage', 'get', playerId, JOURNEY_STORAGE_KEY, '--game-id', gameId, '--scope', 'app', '--format', 'raw', '--save', rawPath]);
      const bundle = parseJourneyBundle(readFileSync(rawPath, 'utf8'));
      if (bundle.sessions.some(s => s.playerId !== playerId)) throw new Error('Downloaded record belongs to another player');
      const files = bundle.sessions.map(session => {
        const file = `${digest(playerId + ':' + session.sessionId)}.json`;
        atomicJson(resolve(output, file), { schemaVersion: session.eventSchemaVersion ?? 1, ...session });
        return file;
      });
      manifest.players.push({ playerId, sessions: files });
    } catch (error) { manifest.failures.push({ playerId, reason: error.message }); }
  }
  atomicJson(resolve(output, 'manifest.json'), manifest);
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const options = { gameId: JSON.parse(readFileSync(resolve(root, 'game.config.prod.json'), 'utf8')).gameId,
      output: resolve(root, 'artifacts/player-sessions/proof'), players: [], limit: 50 };
    const args = process.argv.slice(2);
    if (args.includes('--help')) {
      console.log('npm run sessions:fetch -- [--game-id ID] [--player ID (repeatable)] [--limit 1..500] [--out DIRECTORY]');
    } else {
      for (let i = 0; i < args.length; i += 2) {
        const flag = args[i], value = args[i + 1];
        if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
        if (flag === '--player') options.players.push(value);
        else if (flag === '--game-id') options.gameId = value;
        else if (flag === '--limit') options.limit = Number(value);
        else if (flag === '--out') options.output = resolve(value);
        else throw new Error(`Unknown option ${flag}`);
      }
      const manifest = fetchSessions(options);
      console.log(`Downloaded ${manifest.players.length} players; ${manifest.failures.length} failures. ${resolve(options.output, 'manifest.json')}`);
      if (manifest.possiblyTruncated) console.warn('Discovery reached the requested limit; this is not a complete player census.');
      if (manifest.failures.length) process.exitCode = 1;
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
