import { NodeIO, Document } from '@gltf-transform/core';
import { mergeDocuments, prune, dedup, transformPrimitive, joinPrimitives } from '@gltf-transform/functions';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';

/**
 * Builds the articulated arm from the Sculta scene export (segments.glb, every `droparm_` part of arm.forma).
 *
 * Output hierarchy (glTF, Y up, front +Z, metres; the root is the mounting-face center):
 *   droparm > s0 > s1 > s2 > s3 > s4 > s5 > muzzle
 * Each segment node sits at its joint center (translation relative to its parent's joint), with identity rotation in
 * the rest pose, so rotating it turns that segment and everything after it about the joint. Its meshes are one per
 * material (hull, dark, bronze, lime), with vertices relative to the joint. `muzzle` is the bore's opening-plane center;
 * its local +Z is the firing direction. The rest-pose pivots and muzzle are also written to the root's extras.
 */
const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const repo = file('../../../');
const io = new NodeIO();
const doc = new Document();
const buffer = doc.createBuffer();
const input = await io.read(file('segments.glb'));
const mapping = mergeDocuments(doc, input);
const parts = new Map(input.getRoot().listNodes().map(node => [node.getName(), mapping.get(node)]));

// Joint centers from arm.forma (_c0.._c5), converted from Sculta (x, y, z) to glTF (x, z, -y).
const gltf = ([x, y, z]) => [x, z, -y];
const PIVOTS = [[0, 0, -0.025], [-0.40, -0.03, -0.70], [-1.07, -0.11, -1.45], [-1.52, -0.23, -2.22],
  [-1.52, -0.40, -2.89], [-1.06, -0.67, -3.41]].map(gltf);
const centroid = (name) => {
  const node = parts.get(name);
  if (!node?.getMesh()) throw new Error('Missing marker ' + name);
  const positions = node.getMesh().listPrimitives()[0].getAttribute('POSITION');
  const world = node.getWorldMatrix(), sum = [0, 0, 0], v = [0, 0, 0];
  for (let i = 0; i < positions.getCount(); i++) {
    positions.getElement(i, v);
    for (let k = 0; k < 3; k++) sum[k] += world[k] * v[0] + world[4 + k] * v[1] + world[8 + k] * v[2] + world[12 + k];
  }
  return sum.map(s => s / positions.getCount());
};
const muzzle = centroid('droparm_muzzle'), ahead = centroid('droparm_muzzle_ahead');
const forward = ahead.map((a, k) => a - muzzle[k]);
const flen = Math.hypot(...forward);
forward.forEach((_, k) => forward[k] /= flen);

const root = doc.createNode('droparm');
const scene = doc.createScene('Plutonian dropship arm').addChild(root);
let parent = root, parentPivot = [0, 0, 0], triangles = 0;
for (let s = 0; s < PIVOTS.length; s++) {
  const pivot = PIVOTS[s];
  const segment = doc.createNode('s' + s).setTranslation(pivot.map((p, k) => p - parentPivot[k]));
  parent.addChild(segment);
  for (const material of ['hull', 'dark', 'bronze', 'lime']) {
    const part = parts.get(`droparm_s${s}_${material}`);
    if (!part) continue;
    if (part.getWorldMatrix().some((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) > 1e-6)) throw new Error('Expected baked part ' + part.getName());
    const primitives = part.getMesh().listPrimitives().map(p => p.clone());
    const joined = primitives.length === 1 ? primitives[0] : joinPrimitives(primitives);
    transformPrimitive(joined, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -pivot[0], -pivot[1], -pivot[2], 1]);
    const id = `s${s}_${material}`;
    segment.addChild(doc.createNode(id).setMesh(doc.createMesh(id).addPrimitive(joined)));
    triangles += joined.getIndices().getCount() / 3;
  }
  parent = segment; parentPivot = pivot;
}
// Quaternion turning +Z onto the firing direction.
const [fx, fy, fz] = forward, w = 1 + fz, qn = Math.hypot(-fy, fx, 0, w);
const quaternion = w < 1e-6 ? [1, 0, 0, 0] : [-fy / qn, fx / qn, 0, w / qn];
parent.addChild(doc.createNode('muzzle').setTranslation(muzzle.map((m, k) => m - parentPivot[k])).setRotation(quaternion));
root.setExtras({ pivots: PIVOTS, muzzle, forward, note: 'glTF metres, rest pose. Muzzle local +Z fires.' });
for (const node of doc.getRoot().listNodes()) if (node.getName().startsWith('droparm_')) node.dispose();
for (const oldScene of doc.getRoot().listScenes()) if (oldScene !== scene) oldScene.dispose();
for (const accessor of doc.getRoot().listAccessors()) accessor.setBuffer(buffer);
await doc.transform(prune({ keepLeaves: true }), dedup());
await io.write(file('arm.glb'), doc);
console.log('arm.glb', { triangles, muzzle: muzzle.map(v => +v.toFixed(4)), forward: forward.map(v => +v.toFixed(4)) });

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
