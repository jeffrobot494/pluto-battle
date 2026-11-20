// Build a single-file copy. With --serve, serve only that copy on the local network.
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
const root = new URL('./', import.meta.url);
async function bundle() {
  let html = await readFile(new URL('index.html', root), 'utf8');
  const css = await readFile(new URL('style.css', root), 'utf8');
  html = html.replace('<link rel="stylesheet" href="style.css">', () => `<style>${css}</style>`);
  for (const file of ['../squad-hangar/model.js', 'equipment-model.js', 'app.js']) {
    const script = await readFile(new URL(file, root), 'utf8');
    html = html.replace(`<script src="${file}"></script>`, () => `<script>${script.replace(/<\/script/gi, '<\\/script')}</script>`);
  }
  return html;
}
const output = new URL('phone.html', root);
await writeFile(output, await bundle());
console.log(`Single-file prototype: ${output.pathname}`);
if (process.argv.includes('--serve')) {
  const port = 4188;
  const server = createServer(async (request, response) => {
    if (!['GET','HEAD'].includes(request.method)) { response.writeHead(405); response.end(); return; }
    const path = new URL(request.url, 'http://localhost').pathname;
    if (!['/','/phone.html'].includes(path)) { response.writeHead(404); response.end(); return; }
    try {
      const html = await bundle();
      response.writeHead(200, { 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store' });
      response.end(request.method==='HEAD' ? undefined : html);
    } catch { response.writeHead(500); response.end('Preview could not be built.'); }
  });
  server.on('error', error => { console.error(error.message); process.exitCode=1; });
  server.listen(port, '0.0.0.0', () => {
    console.log(`Local: http://localhost:${port}/`);
    for (const list of Object.values(networkInterfaces())) for (const entry of list || []) {
      if (entry.family==='IPv4' && !entry.internal) console.log(`Phone: http://${entry.address}:${port}/`);
    }
  });
}
