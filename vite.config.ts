import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { rundotGameLibrariesPlugin } from '@series-inc/rundot-game-sdk/vite';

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

export default defineConfig(({ mode }) => ({
  // RUN hosts games under a versioned subpath, so asset URLs must be relative.
  base: './',
  // The RUN host provides three as a shared library; this externalizes it from the bundle.
  plugins: mode === 'browser-test' ? [saveFiles()] : [rundotGameLibrariesPlugin(), saveFiles()],
  resolve: {
    alias: {
      // three doesn't expose ./package.json in its exports map; the libraries plugin reads it to detect the version.
      'three/package.json': path.resolve(import.meta.dirname, 'node_modules/three/package.json'),
    },
  },
  // The RUN SDK uses top-level await.
  esbuild: { target: 'es2022' },
  optimizeDeps: { esbuildOptions: { target: 'es2022' } },
  server: { host: '0.0.0.0', port: 5181, strictPort: true },
  preview: { host: '0.0.0.0', port: 4181, strictPort: true },
  build: { target: 'es2022' },
}));
