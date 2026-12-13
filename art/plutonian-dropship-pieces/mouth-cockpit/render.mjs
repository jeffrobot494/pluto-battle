import { chromium } from 'playwright';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = fileURLToPath(new URL('./', import.meta.url));
const repository = fileURLToPath(new URL('../../../', import.meta.url));
const glb = 'mouth-cockpit.glb';
const preview = join(here, 'previews');
await mkdir(preview,{recursive:true});
const panels = JSON.parse(await readFile(join(here,'panels.json'),'utf8'));
const browserPath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((path)=>path && existsSync(path));
const browser = await chromium.launch({
  executablePath:browserPath,
  args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({viewport:{width:1200,height:800}});
  const errors = [];
  page.on('pageerror',(error)=>errors.push(error.message));
  await page.route('http://cockpit.local/**',async(route)=>{
    const path = new URL(route.request().url()).pathname;
    if(path.startsWith('/three/')) {
      await route.fulfill({path:join(repository,'node_modules',path)});
    } else if (path === '/piece/' + glb) {
      await route.fulfill({path:join(here,glb),contentType:'model/gltf-binary'});
    } else if(path === '/') {
      await route.fulfill({path:join(here,'render.html'),contentType:'text/html'});
    } else {
      await route.abort();
    }
  });
  await page.goto('http://cockpit.local/?model='+glb);
  await page.waitForFunction(()=>window.asset, { timeout:15000 });
  const stats = await page.evaluate(()=>window.asset);
  if (!stats.materials.glass?.transparent || stats.materials.glass.opacity >= .20) throw new Error('Glass lost its alpha mode');
  for (const segment of ['roof', 'glazing', 'bottom']) {
    if (!stats.segments['dropmouth_' + segment]?.length) throw new Error('Missing pilot segment: ' + segment);
  }
  for (const key of ['launch', 'machine_gun', 'sniper', 'rocket']) {
    if (!stats.segments.dropmouth_bottom.includes(key)) throw new Error('Missing separate button: ' + key);
  }
  const imageFor = async(view) => Buffer.from((await page.evaluate((v)=>window.renderView(v),view)).split(',')[1],'base64');
  const pilot = {name:'pilot',w:540,h:960};
  for (const view of [pilot,{name:'exterior',w:1080,h:720}]) {
    await writeFile(join(preview,view.name+'.png'),await imageFor(view));
  }
  const pilotInterior = await imageFor({...pilot, interiorOnly:true});
  if (!pilotInterior.equals(await readFile(join(preview,'pilot.png')))) {
    throw new Error('Exterior group contributes to the pilot view');
  }
  const tiles = [
    { label:'Assembled interior' }, { label:'Roof', segment:'roof' },
    { label:'Glazing', segment:'glazing' }, { label:'Bottom and controls', segment:'bottom' },
  ];
  const w = 270, h = 480, gap = 8, labelHeight = 34;
  const width = tiles.length * w + (tiles.length - 1) * gap;
  const labels = tiles.map(({label},i) =>
    `<text x="${i*(w+gap)+12}" y="23">${label}</text>`).join('');
  const headings = Buffer.from(`<svg width="${width}" height="${labelHeight}" xmlns="http://www.w3.org/2000/svg"><g fill="#f0ebf6" font-size="15" font-family="sans-serif">${labels}</g></svg>`);
  const tileImages = [];
  for (const [i, {segment}] of tiles.entries()) {
    tileImages.push({
      input:await imageFor({name:'pilot',w,h,segment,interiorOnly:true,neutral:true}),
      left:i*(w+gap),top:labelHeight,
    });
  }
  await sharp({create:{width,height:h+labelHeight,channels:3,background:'#201d26'}})
    .composite([{input:headings,left:0,top:0},...tileImages]).png()
    .toFile(join(preview,'pilot-segments.png'));
  async function pair(left,right,w,h,label,fileName) {
    const header = Buffer.from('<svg width="'+(w*2+8)+'" height="30" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#201d26"/><text x="10" y="21" fill="#f0ebf6" font-size="14" font-family="sans-serif">'+label+'</text><text x="'+(w+18)+'" y="21" fill="#f0ebf6" font-size="14" font-family="sans-serif">THREE.JS EXPORT</text></svg>');
    const row = await sharp({create:{width:w*2+8,height:h+30,channels:3,background:'#201d26'}})
      .composite([{input:header,top:0,left:0},{input:left,top:30,left:0},{input:right,top:30,left:w+8}]).png().toBuffer();
    if(fileName) await writeFile(join(preview,fileName),row);
    return row;
  }
  const rows=[];
  for (const panel of panels) {
    const [x0,y0,x1,y1]=panel.box;
    const w=x1-x0,h=y1-y0;
    const ref = await sharp(join(here,'reference-sheet.png')).extract({left:x0,top:y0,width:w,height:h}).png().toBuffer();
    rows.push(await pair(ref,await imageFor({...panel,w,h}),w,h,panel.label));
  }
  await sharp({create:{width:1032,height:rows.length*542,channels:3,background:'#201d26'}})
    .composite(rows.map((input,i)=>({input,left:0,top:i*542}))).png().toFile(join(preview,'turnaround-comparison.png'));
  const primary = join(repository,'art/plutonian-dropship-mouth-cockpit-controls/cockpit-deployment-controls.png');
  const conceptPortrait = await sharp(primary).resize(540,960).png().toBuffer();
  const pilotPortrait = await readFile(join(preview,'pilot.png'));
  await pair(conceptPortrait,pilotPortrait,540,960,'PRIMARY CONCEPT','pilot-comparison.png');
  const roofCrop = {left:0,top:0,width:540,height:170};
  await pair(await sharp(conceptPortrait).extract(roofCrop).png().toBuffer(),
    await sharp(pilotPortrait).extract(roofCrop).png().toBuffer(),540,170,'ROOF CONCEPT','roof-comparison.png');
  const consoleCrop = {left:0,top:803,width:540,height:157};
  await pair(await sharp(conceptPortrait).extract(consoleCrop).png().toBuffer(),
    await sharp(pilotPortrait).extract(consoleCrop).png().toBuffer(),540,157,'CONTROL PANEL CONCEPT','control-panel-comparison.png');
  const exteriorRef = await sharp(join(repository,'art/plutonian-dropship-concept-v6/dropship.png'))
    .extract({left:377,top:252,width:552,height:245}).resize(648,432,{fit:'contain',background:'#231d30'}).png().toBuffer();
  const exteriorModel = await sharp(join(preview,'exterior.png')).resize(648,432).png().toBuffer();
  await pair(exteriorRef,exteriorModel,648,432,'V6 EXTERIOR CONCEPT CROP','exterior-comparison.png');
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(JSON.stringify(stats,null,2));
} finally {
  await browser.close();
}
