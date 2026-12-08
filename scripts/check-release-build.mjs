// Fails `npm run build` (and so `npm run deploy`) if developer-only code reached the release bundle.
// The dev console (src/dev/dev-console.ts) carries this marker; see the import.meta.env.DEV gate in src/frontend.ts.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const DIST = path.resolve(import.meta.dirname, '../dist');
const MARKERS = ['pluto-dev-console-v1', 'pluto-dev-persist', 'pluto-dev-snapshots'];

const files = (await readdir(DIST, { recursive: true })).filter(file => /\.(js|mjs|html)$/.test(file));
const leaks = [];
for (const file of files) {
  const text = await readFile(path.join(DIST, file), 'utf8');
  for (const marker of MARKERS) if (text.includes(marker)) leaks.push(`${file}: ${marker}`);
}
if (leaks.length) {
  console.error(`Release build contains developer tools:\n  ${leaks.join('\n  ')}`);
  process.exit(1);
}
console.log(`Release build check: no developer tools in ${files.length} files.`);
