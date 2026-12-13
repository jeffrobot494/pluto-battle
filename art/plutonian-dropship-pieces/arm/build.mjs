import { NodeIO, Document } from '@gltf-transform/core';
import { mergeDocuments, prune, dedup } from '@gltf-transform/functions';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const repo = file('../../../');
const io = new NodeIO();
const doc = new Document();
const arm = doc.createNode('droparm');
const scene = doc.createScene('Plutonian dropship arm').addChild(arm);
const buffer = doc.createBuffer();
for (const material of ['hull', 'dark', 'bronze', 'lime']) {
  const input = await io.read(file(`materials/${material}.glb`));
  const part = input.getRoot().listNodes().find(node => node.getName() === 'droparm_' + material);
  if (!part?.getMesh()) throw new Error('Missing arm part ' + material);
  const mapping = mergeDocuments(doc, input);
  for (const parent of mapping.get(part).listParents()) {
    if (parent.propertyType === 'Scene') parent.removeChild(mapping.get(part));
  }
  arm.addChild(mapping.get(part));
}
for (const oldScene of doc.getRoot().listScenes()) if (oldScene !== scene) oldScene.dispose();
for (const accessor of doc.getRoot().listAccessors()) accessor.setBuffer(buffer);
await doc.transform(prune(), dedup());
await io.write(file('arm.glb'), doc);

execFileSync(process.execPath, [file('../../viewer/make-viewer.mjs'), file('arm.glb'),
  file('viewer.html'), 'Plutonian dropship · Foreground arm'], {stdio:'inherit'});
const viewer = await readFile(file('viewer.html'), 'utf8');
const moduleTag = /<script type="module">([\s\S]*?)<\/script>/;
const source = viewer.match(moduleTag)?.[1];
if (!source) throw new Error('The arm viewer template has no module');
const script = source
  .replace('scene.add(grid);', 'scene.add(grid); grid.visible = false;')
  .replace('new THREE.Vector3(-0.9, 0.7, -1.3)', 'new THREE.Vector3(0.85, 0.25, 2.9)')
  .replace('0xb9a8ff, 0x1a0f24, 1.1', '0xf1dfff, 0x6a4d6b, 2.4')
  .replace('0xfff1dd, 2.2', '0xfff1dd, 3.2')
  .replace('0x9a5cff, 1.4', '0xc792ff, 2.4')
  .replace('const b64 = window.MODEL_B64;', `window.renderArmReview = (dir, w, h) => {
    if (!model) throw new Error('The arm is still loading');
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    scene.background.set(0x777777);
    const center = new THREE.Box3().setFromObject(model).getCenter(new THREE.Vector3());
    const direction = new THREE.Vector3(dir[0], dir[2], -dir[1]).normalize();
    const review = new THREE.OrthographicCamera(-1, 1, 1, -1, .03, 30);
    review.position.copy(center).addScaledVector(direction, 10);
    review.lookAt(center);
    review.updateMatrixWorld();
    let x = 0, y = 0;
    const point = new THREE.Vector3();
    model.traverse(object => {
      if (!object.isMesh) return;
      const positions = object.geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i).applyMatrix4(object.matrixWorld).applyMatrix4(review.matrixWorldInverse);
        x = Math.max(x, Math.abs(point.x));
        y = Math.max(y, Math.abs(point.y));
      }
    });
    const aspect = w/h;
    const halfHeight = Math.max(y, x/aspect)*1.10;
    Object.assign(review, {left:-halfHeight*aspect,right:halfHeight*aspect,top:halfHeight,bottom:-halfHeight});
    review.updateProjectionMatrix();
    renderer.render(scene, review);
    return renderer.domElement.toDataURL();
  };
  const b64 = window.MODEL_B64;`);
const packed = await build({
  stdin:{contents:script,resolveDir:repo,loader:'js'},
  bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true,write:false,
});
await writeFile(file('viewer.html'), viewer
  .replace(/<script type="importmap">[\s\S]*?<\/script>/,'')
  .replace(moduleTag,() => '<script>'+packed.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script>')
  .replace('id="game" aria-pressed="true"','id="game" aria-pressed="false"')
  .replace(/[ \t]+$/gm,''));

const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));
const browser = await chromium.launch({executablePath,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage({offline:true});
  const errors = [];
  page.on('pageerror',error => errors.push(error.message));
  await page.goto(pathToFileURL(file('viewer.html')).href);
  await page.waitForFunction(() => document.querySelector('#msg').textContent === '');
  const render = async (dir,w,h) => Buffer.from((await page.evaluate(
    ([direction,width,height]) => window.renderArmReview(direction,width,height), [dir,w,h])).split(',')[1], 'base64');
  await writeFile(file('preview.png'), await render([.85,-2.9,.25],680,660));
  const views = [[.2,-1,.08],[.69,-.42,-.20],[-.65,.58,.14],[.85,-2.9,.25]];
  const size = 262;
  const header = Buffer.from('<svg width="1072" height="32" xmlns="http://www.w3.org/2000/svg"><g fill="#f0ebf6" font-size="14" font-family="sans-serif"><text x="12" y="22">INFERRED TURNAROUND</text><text x="553" y="22">THREE.JS MODEL</text></g></svg>');
  const tiles = [{input:header,top:0,left:0},
    {input:await sharp(file('reference-sheet.png')).resize(size*2,size*2).png().toBuffer(),top:32,left:0}];
  for (const [i,dir] of views.entries()) {
    tiles.push({input:await render(dir,size,size),top:32+Math.floor(i/2)*size,left:548+(i%2)*size});
  }
  await sharp({create:{width:1072,height:32+size*2,channels:3,background:'#201d26'}})
    .composite(tiles).png().toFile(file('turnaround-comparison.png'));
  if (errors.length) throw new Error(errors.join('\n'));
} finally {
  await browser.close();
}
