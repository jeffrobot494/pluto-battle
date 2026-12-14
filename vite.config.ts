import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { defineConfig, type Plugin } from 'vite';
import { rundotGameLibrariesPlugin } from '@series-inc/rundot-game-sdk/vite';
import { levelMaps } from './scripts/level-maps-plugin.ts';
import { playerObservation } from './scripts/player-observation.ts';

/** Where the dev server saves files the game exports (replays, AI flags, traces, benchmark reports). Gitignored. */
const SAVE_DIR = path.resolve(import.meta.dirname, 'artifacts/replays');

/**
 * Dev-only: POST /api/save-file?name=<file>.json writes the body into artifacts/replays, so exports land in the repo
 * (from a phone on the LAN too) instead of a browser's Downloads folder. Production builds don't have it and download.
 */
function saveFiles(): Plugin {
  return {
    name: 'pluto-save-files',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/save-file', async (request, response) => {
        try {
          const name = new URL(request.url ?? '', 'http://x').searchParams.get('name') ?? '';
          if (request.method !== 'POST' || !/^[\w.-]+\.json$/.test(name)) {
            response.statusCode = 400;
            response.end('POST a JSON body with ?name=<file>.json');
            return;
          }
          const chunks: Buffer[] = [];
          for await (const chunk of request) chunks.push(chunk as Buffer);
          const body = Buffer.concat(chunks).toString('utf8');
          JSON.parse(body); // Refuse to write anything that is not JSON.
          await mkdir(SAVE_DIR, { recursive: true });
          await writeFile(path.join(SAVE_DIR, name), body, 'utf8');
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify({ path: `artifacts/replays/${name}` }));
        } catch (error) {
          response.statusCode = 500;
          response.end(error instanceof Error ? error.message : String(error));
        }
      });
    },
  };
}

const TUNING_DEFAULTS = path.resolve(import.meta.dirname, 'content/tuning-defaults.json');

/**
 * Dev-only: POST /api/tuning-defaults with {"values": {...}} merges those values into content/tuning-defaults.json, the
 * shipped tuning defaults that missions use. The sandbox's "Save to defaults" button sends one tuning tab at a time.
 */
function saveTuningDefaults(): Plugin {
  return {
    name: 'pluto-tuning-defaults',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/tuning-defaults', async (request, response) => {
        try {
          if (request.method !== 'POST') {
            response.statusCode = 405;
            response.end('POST {"values": {...}}');
            return;
          }
          const chunks: Buffer[] = [];
          for await (const chunk of request) chunks.push(chunk as Buffer);
          const { values } = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { values?: Record<string, unknown> };
          const entries = Object.entries(values ?? {});
          if (!entries.length || entries.some(([key, value]) => !/^\w+$/.test(key) || typeof value !== 'number' || !Number.isFinite(value))) {
            response.statusCode = 400;
            response.end('values must map setting names to finite numbers');
            return;
          }
          const file = JSON.parse(await readFile(TUNING_DEFAULTS, 'utf8').catch(() => '{}')) as { values?: Record<string, number> };
          const merged = { version: 1, values: { ...file.values, ...Object.fromEntries(entries) } };
          await writeFile(TUNING_DEFAULTS, JSON.stringify(merged, null, 2) + '\n', 'utf8');
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify({ path: 'content/tuning-defaults.json' }));
        } catch (error) {
          response.statusCode = 500;
          response.end(error instanceof Error ? error.message : String(error));
        }
      });
    },
  };
}

const DEV_TOOLS = path.resolve(import.meta.dirname, 'src/dev');

/**
 * Builds only: developer tools (src/dev: the dev console and its save helpers) are replaced with empty modules, so
 * nothing from them reaches a bundle or the RUN SDK's checks. The game only imports them behind import.meta.env.DEV,
 * which is false in builds; scripts/check-release-build.mjs double-checks dist after `npm run build`.
 */
function stripDevTools(): Plugin {
  return {
    name: 'pluto-strip-dev-tools',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      return path.resolve(id.split('?')[0]).startsWith(DEV_TOOLS + path.sep) ? 'export {};' : null;
    },
  };
}

/**
 * The build ID stamped on stored player sessions (src/build-id.ts): UTC build time, short commit, and "-dirty" when
 * tracked files had uncommitted changes, e.g. 2026-12-09T15:30:12Z-3d8552a. Time comes first so IDs sort newest first
 * as plain text. Run's own version label (1.50.0) can't be used: Run assigns it during `rundot deploy`, after the build.
 */
function buildId() {
  const git = (...args: string[]) => {
    try { return execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
  };
  const time = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const commit = git('rev-parse', '--short', 'HEAD') ?? 'nogit';
  return `${time}-${commit}${git('status', '--porcelain', '--untracked-files=no') ? '-dirty' : ''}`;
}

const BUILD_ID = buildId();

/** Builds only: dist/build-id.txt holds the bundle's build ID, so `npm run deploy` can log it against Run's version. */
function writeBuildId(): Plugin {
  return {
    name: 'pluto-build-id',
    apply: 'build',
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'build-id.txt', source: BUILD_ID }); },
  };
}

export default defineConfig(({ mode }) => ({
  // RUN hosts games under a versioned subpath, so asset URLs must be relative.
  base: './',
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  // The RUN host provides three as a shared library; this externalizes it from the bundle.
  plugins: mode === 'browser-test' ? [stripDevTools(), saveFiles(), saveTuningDefaults()] : [stripDevTools(), writeBuildId(), rundotGameLibrariesPlugin(), saveFiles(), saveTuningDefaults(), levelMaps(), playerObservation(import.meta.dirname)],
  resolve: {
    alias: {
      // three doesn't expose ./package.json in its exports map; the libraries plugin reads it to detect the version.
      'three/package.json': path.resolve(import.meta.dirname, 'node_modules/three/package.json'),
    },
  },
  // The RUN SDK uses top-level await.
  esbuild: { target: 'es2022' },
  optimizeDeps: { esbuildOptions: { target: 'es2022' } },
  // 5181 if it's free, otherwise the next free port (Vite prints the one it picked).
  server: { host: '0.0.0.0', port: 5181, strictPort: false },
  preview: { host: '0.0.0.0', port: 4181, strictPort: true },
  build: { target: 'es2022' },
}));
