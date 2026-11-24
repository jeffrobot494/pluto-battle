import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Shipped content files the editor reads and saves, by endpoint. */
const CONTENT_FILES: Record<string, string> = {
  '/api/library': path.resolve(import.meta.dirname, 'content/library.json'),
  '/api/game-settings': path.resolve(import.meta.dirname, 'content/game-settings.json'),
  // Written by the sandbox's "Save to defaults" button (vite.config.ts); the editor only reads it.
  '/api/tuning-defaults': path.resolve(import.meta.dirname, 'content/tuning-defaults.json'),
};

/** Dev-only endpoints the editor uses to read and save the shipped content files. */
function contentLibrary(): Plugin {
  return {
    name: 'pluto-content-library',
    configureServer(server) {
      for (const [endpoint, file] of Object.entries(CONTENT_FILES)) server.middlewares.use(endpoint, async (request, response) => {
        try {
          if (request.method === 'GET') {
            response.setHeader('Content-Type', 'application/json');
            response.end(await readFile(file, 'utf8'));
          } else if (request.method === 'PUT') {
            const chunks: Buffer[] = [];
            for await (const chunk of request) chunks.push(chunk as Buffer);
            const body = Buffer.concat(chunks).toString('utf8');
            JSON.parse(body); // Refuse to write anything that is not JSON.
            await writeFile(file, body, 'utf8');
            response.statusCode = 204;
            response.end();
          } else {
            response.statusCode = 405;
            response.end('Use GET or PUT.');
          }
        } catch (error) {
          response.statusCode = 500;
          response.end(error instanceof Error ? error.message : String(error));
        }
      });
    },
  };
}

// The level editor is a separate app from the game: `npm run editor`. It is never part of `npm run build`.
// It listens on localhost only, because its endpoint writes files in the repo.
export default defineConfig({
  root: path.resolve(import.meta.dirname, 'editor'),
  publicDir: path.resolve(import.meta.dirname, 'public'),
  plugins: [contentLibrary()],
  esbuild: { target: 'es2022' },
  optimizeDeps: { esbuildOptions: { target: 'es2022' } },
  // The editor entry point uses top-level await, like the game entry point.
  build: { target: 'es2022' },
  server: { host: 'localhost', port: 5182, strictPort: true },
});
