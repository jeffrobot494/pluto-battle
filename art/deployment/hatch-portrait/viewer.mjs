import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const folder = dirname(fileURLToPath(import.meta.url));
const [output] = process.argv.slice(2);
if (!output) throw new Error('Usage: node viewer.mjs <output.html>');
const model = readFileSync(new URL('./cargo-hatch.glb', import.meta.url)).toString('base64');
const result = await build({
  entryPoints: [join(folder, 'viewer-scene.mjs')],
  absWorkingDir: folder, bundle: true, write: false, format: 'esm', minify: true,
});
writeFileSync(output, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pluto Battle portrait hatch</title>
<style>
  *{box-sizing:border-box} body{margin:0;background:#151019;color:#f4e9f4;font:14px system-ui,sans-serif;display:grid;grid-template-rows:auto 1fr;min-height:100dvh}
  header{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:8px;padding:10px}
  h1{font-size:15px;margin:0 8px 0 0}button{color:inherit;background:#292031;border:1px solid #54455e;border-radius:5px;padding:8px 11px;font:inherit;cursor:pointer}
  button[aria-pressed=true]{background:#3b5030;border-color:#b8ff1a}button:focus-visible{outline:2px solid #e4ffad} #hold[aria-pressed=true]{border-color:#ff6c58;background:#481b1a}
  main{min-height:0;display:grid;place-items:center;grid-template:1fr / 1fr} #viewport{position:relative;width:min(100vw,calc((100dvh - 68px) * 390 / 844));height:auto;aspect-ratio:390 / 844;background:#8c8298;overflow:hidden}
  canvas{width:100%;height:100%;display:block;touch-action:none} p{position:absolute;margin:0;inset:0;display:grid;place-items:center;color:#fff} p:empty{display:none}
  @media (max-width:520px) { body{height:100dvh} #viewport{width:100%;height:100%;aspect-ratio:auto} }
</style></head><body><header><h1>Portrait hatch</h1><button id="cabin" aria-pressed="true">Cabin</button><button id="orbit" aria-pressed="false">Orbit</button><button id="safe" aria-pressed="true">Clear to jump</button><button id="hold" aria-pressed="false">Hold</button></header>
<main><div id="viewport" aria-label="Portrait cargo hatch preview"><canvas></canvas><p id="status" role="status">Loading model…</p></div></main>
<script id="model" type="application/octet-stream">${model}</script><script type="module">${result.outputFiles[0].text}</script></body></html>`);
