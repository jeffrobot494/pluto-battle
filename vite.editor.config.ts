import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { levelMaps } from './scripts/level-maps-plugin.ts';

/** Shipped content files the editor reads and saves, by endpoint. */
const CONTENT_FILES: Record<string, string> = {
  '/api/library': path.resolve(import.meta.dirname, 'content/library.json'),
  '/api/game-settings': path.resolve(import.meta.dirname, 'content/game-settings.json'),
  // Written by the sandbox's "Save to defaults" button (vite.config.ts); the editor only reads it.
  '/api/tuning-defaults': path.resolve(import.meta.dirname, 'content/tuning-defaults.json'),
};

/** Campaign preview images live in public/ so the game serves them as plain files (Campaign.preview.image). */
const PREVIEW_DIR = path.resolve(import.meta.dirname, 'public/campaign-previews');
const PREVIEW_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** After the library is saved, delete preview images no campaign uses (replaced or removed uploads). */
async function prunePreviews(library: string) {
  const used = new Set<string>();
  for (const campaign of (JSON.parse(library) as { campaigns?: { preview?: { image?: string } }[] }).campaigns ?? [])
    if (campaign.preview?.image) used.add(path.basename(campaign.preview.image));
  const files = await readdir(PREVIEW_DIR).catch(() => [] as string[]);
  await Promise.all(files.filter(file => /\.(jpg|png|webp)$/.test(file) && !used.has(file)).map(file => unlink(path.join(PREVIEW_DIR, file))));
}

/** Dev-only: POST /api/campaign-preview?id=<campaign id> with an image body saves it and answers {"path": ...}. */
function campaignPreviews(): Plugin {
  return {
    name: 'pluto-campaign-previews',
    configureServer(server) {
      server.middlewares.use('/api/campaign-preview', async (request, response) => {
        try {
          const id = new URL(request.url ?? '', 'http://x').searchParams.get('id') ?? '';
          const extension = PREVIEW_TYPES[String(request.headers['content-type'])];
          if (request.method !== 'POST' || !/^[\w-]{1,80}$/.test(id) || !extension) {
            response.statusCode = 400;
            response.end('POST a JPEG, PNG or WebP body with ?id=<campaign id>');
            return;
          }
          const chunks: Buffer[] = [];
          for await (const chunk of request) chunks.push(chunk as Buffer);
          const body = Buffer.concat(chunks);
          if (!body.length || body.length > 4 * 1024 * 1024) throw new Error('Preview images must be under 4 MB.');
          // The name carries a content hash, so a replaced image never shows from a stale cache.
          const file = `${id}-${createHash('sha256').update(body).digest('hex').slice(0, 10)}.${extension}`;
          await mkdir(PREVIEW_DIR, { recursive: true });
          await writeFile(path.join(PREVIEW_DIR, file), body);
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify({ path: `campaign-previews/${file}` }));
        } catch (error) {
          response.statusCode = 500;
          response.end(error instanceof Error ? error.message : String(error));
        }
      });
    },
  };
}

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
            if (endpoint === '/api/library') await prunePreviews(body);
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
  plugins: [contentLibrary(), campaignPreviews(), levelMaps()],
  esbuild: { target: 'es2022' },
  optimizeDeps: { esbuildOptions: { target: 'es2022' } },
  // The editor entry point uses top-level await, like the game entry point.
  build: { target: 'es2022' },
  server: { host: 'localhost', port: 5182, strictPort: true },
});
