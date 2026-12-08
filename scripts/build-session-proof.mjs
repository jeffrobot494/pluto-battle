import { spawnSync } from 'node:child_process';
// npm supplies npm_execpath; use Node directly so Windows needs no shell interpolation.
const result = spawnSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], {
  stdio: 'inherit', env: { ...process.env, VITE_PLAYER_SESSION_PROOF: '1' },
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
