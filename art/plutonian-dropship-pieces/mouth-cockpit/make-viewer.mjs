import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = new URL('./',import.meta.url);
const repo = new URL('../../../',import.meta.url);
const file = (name) => fileURLToPath(new URL(name,here));
const htmlFile = file('viewer.html');
execFileSync(process.execPath,[fileURLToPath(new URL('art/viewer/make-viewer.mjs',repo)),
  file('mouth-cockpit.glb'),htmlFile,'Plutonian dropship · Mouth cockpit'],{stdio:'inherit'});

let page = await readFile(htmlFile,'utf8');
const source = page.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
if (!source) throw new Error('Project viewer is missing its module');
const script = source
  .replace('new THREE.Vector3(-0.9, 0.7, -1.3)','new THREE.Vector3(0.83, -0.43, 1.52)')
  .replace('new THREE.PerspectiveCamera(40,','new THREE.PerspectiveCamera(33,')
  .replace("n === 'holo' || n === 'plume' || n === 'glass'","n === 'holo' || n === 'plume'")
  .replace('0x2b2a2e','0x652b75')
  .replace('scene.add(grid);','scene.add(grid); grid.visible = false;')
  .replace("if (game && GAME[n]) GAME[n](m);","if (game && GAME[n]) GAME[n](m); if (m.transparent) m.depthWrite = false;")
  .replace("scene.add(model); frame();", "scene.add(model); frame(); selectSegment('all');")
  .replace(/function resize\(\) \{[^\n]+\}/, `const pilot = new THREE.PerspectiveCamera(66, 9/16, .03, 160);
pilot.position.set(0, 1.2, -.85);
pilot.lookAt(0, .401365, -.248185);
const pilotControls = $('pilot-controls');
const segmentButtons = [...pilotControls.querySelectorAll('[data-segment]')];
let pilotView = true, activeSegment = 'all';
function selectSegment(segment) {
  const cockpit = model?.getObjectByName('dropmouth_cockpit');
  pilotControls.hidden = !cockpit;
  if (!cockpit) setView(false);
  activeSegment = segment;
  for (const button of segmentButtons) {
    button.setAttribute('aria-pressed', button.dataset.segment === segment);
  }
  for (const node of cockpit?.children ?? []) {
    node.visible = segment === 'all' ? !pilotView || node.name !== 'dropmouth_exterior'
      : node.name === 'dropmouth_' + segment;
  }
}
function setView(usePilot) {
  pilotView = usePilot;
  controls.enabled = !usePilot;
  $('pilot-view').setAttribute('aria-pressed', usePilot);
  $('orbit-view').setAttribute('aria-pressed', !usePilot);
  for (const id of ['rot', 'reset', 'help']) $(id).hidden = usePilot;
  scene.background.set(usePilot ? 0x68676b : 0x120a1c);
  resize();
}
function resize() {
  const canvas = renderer.domElement;
  if (pilotView) {
    const top = $('bar').offsetHeight;
    const h = Math.min(innerHeight - top, innerWidth * 16/9);
    const w = h * 9/16;
    Object.assign(canvas.style, {inset:'auto', top:top+'px', left:(innerWidth-w)/2+'px', width:w+'px', height:h+'px'});
    renderer.setSize(w, h, false);
  } else {
    canvas.removeAttribute('style');
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }
}
for (const button of segmentButtons) button.addEventListener('click', () => selectSegment(button.dataset.segment));
$('pilot-view').addEventListener('click', () => { setView(true); selectSegment(activeSegment); });
$('orbit-view').addEventListener('click', () => { setView(false); selectSegment(activeSegment); });
new ResizeObserver(resize).observe($('bar'));
setView(true);`)
  .replace('renderer.render(scene, camera);', 'renderer.render(scene, pilotView ? pilot : camera);');
const bundle = await build({
  stdin:{contents:script,resolveDir:fileURLToPath(repo),loader:'js'},
  bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true,write:false,
});
page = page.replace(/<script type="importmap">[\s\S]*?<\/script>/,'')
  .replace(/<script type="module">[\s\S]*?<\/script>/,() => '<script>'+bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script>')
  .replace('id="game" aria-pressed="true"','id="game" aria-pressed="false"')
  .replace('<button id="rot"', `<div id="pilot-controls">
<button id="pilot-view" aria-pressed="true">Pilot</button>
<button id="orbit-view" aria-pressed="false">Orbit</button>
<button data-segment="all" aria-pressed="true">All</button>
<button data-segment="roof" aria-pressed="false">Roof</button>
<button data-segment="glazing" aria-pressed="false">Glazing</button>
<button data-segment="bottom" aria-pressed="false">Bottom</button>
</div><button id="rot"`)
  .replace('</style>', '#pilot-controls:not([hidden]){display:flex;flex-wrap:wrap;gap:6px}#bar button[hidden]{display:none}</style>');
await writeFile(htmlFile,page.replace(/[ \t]+$/gm, ''));
