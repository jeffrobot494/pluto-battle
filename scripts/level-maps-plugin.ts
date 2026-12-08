import { spawn } from 'node:child_process';
import path from 'node:path';
import type { Plugin } from 'vite';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts/level-maps.ts');
/** The level maps are drawn from these files; saving either redraws them. */
const SOURCES = ['content/library.json', 'content/tuning-defaults.json'].map(file => path.join(ROOT, file));

/**
 * Dev servers only (game and editor): keeps public/level-maps/ and content/level-maps.json in step with the levels.
 * Runs scripts/level-maps.ts in the background at startup and whenever a level source file changes; it takes a few
 * seconds and only writes maps that changed. `npm run build` runs the script itself.
 */
export function levelMaps(): Plugin {
  let running = false, again = false;
  const run = () => {
    if (running) { again = true; return; }
    running = true; again = false;
    const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', SCRIPT], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
    const done = () => { running = false; if (again) run(); };
    child.on('error', error => { console.warn(`level-maps: ${error.message}`); done(); });
    child.on('exit', done);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    name: 'pluto-level-maps',
    apply: 'serve',
    configureServer(server) {
      run();
      server.watcher.add(SOURCES);
      server.watcher.on('change', file => {
        if (!SOURCES.includes(path.resolve(file))) return;
        clearTimeout(timer); timer = setTimeout(run, 300);
      });
    },
  };
}
