import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

const layout = JSON.parse(await readFile(new URL('./key-layout.json',import.meta.url),'utf8'));
const upgrades = await readFile(new URL('../../../src/upgrades.ts',import.meta.url),'utf8');
function canonical(id) {
  const glyph = upgrades.match(new RegExp("id: '"+id+"'[^\\n]*\\n\\s*icon: '([^']+)'"))?.[1];
  if (!glyph) throw new Error('Missing canonical game glyph ' + id);
  return glyph;
}
const art = {
  launch: {
    ink:'#172100',fill:'#a5e300',edge:'#baff05',
    glyph:'<text x="120" y="68" text-anchor="middle" fill="#172100" font-family="Arial, sans-serif" font-size="43" font-weight="900" letter-spacing="1">LAUNCH</text>',
  },
  machine_gun: {
    ink:'#d9d2e3',fill:'#2e2430',edge:'#765a70',
    glyph:'<g transform="translate(25 31) scale(3.5)" fill="#d9d2e3" fill-rule="evenodd"><path d="M0 2h4l2 1h2V1h7l1 1h5v1h5v1h-5v1h-6v2h-2l1 4h-3l-1-4H8l-2 3H4l1-4H2v2H0z M1.4 3.4v1.2h3V3.4z M8.4 5v1.1h2V5z"/><path d="M17 0h1v3h-1z"/></g>',
  },
  sniper: { ink:'#7fd6ff',fill:'#2e2430',edge:'#765a70',glyph:canonical('sniper') },
  rocket: { ink:'#ff6b3d',fill:'#2e2430',edge:'#765a70',glyph:canonical('rocket') },
};

export async function applyKeyFace(doc,primitive,key,parent,buffer) {
  const {min,max,carrier,rotation,center}=layout[key];
  const {ink,fill,edge,glyph}=art[key];
  // No key is painted as selected: the game lights the selected one (src/hatch-scene.ts on task/hatch-deploy).
  const launch=key==='launch', filled=launch||key==='machine_gun';
  const w=launch?240:144,h=106;
  const faceOutline=`M17 4H${w-17}L${w-5} 17V89L${w-17} 102H17L5 89V17Z`;
  const face=filled ? glyph : '<g transform="translate(32 13) scale(4)" fill="none" stroke="'+ink+'" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'+glyph+'</g>';
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'">'
    +'<defs><linearGradient id="face" x2="0%" y2="100%"><stop stop-color="'+fill+'"/><stop offset="1" stop-color="'+(launch?'#85bc02':'#17131d')+'"/></linearGradient></defs>'
    +'<rect width="100%" height="100%" fill="#15101b"/>'
    +'<path d="'+faceOutline+'" fill="url(#face)" stroke="'+edge+'" stroke-width="'+(launch?5:3)+'"/>'
    +'<path d="M18 93H'+(w-18)+'" stroke="'+edge+'" stroke-opacity=".28" stroke-width="2"/>'
    +face+'</svg>';
  const png=await sharp(Buffer.from(svg)).png().toBuffer();
  const texture=doc.createTexture(key+'_legend').setImage(png).setMimeType('image/png');
  primitive.getMaterial().setBaseColorFactor(launch?[.55,.74,.33,1]:[.74,.74,.74,1]).setBaseColorTexture(texture)
    .setEmissiveTexture(texture).setEmissiveFactor(launch?[.29,.62,.07]:[.33,.33,.33])
    .setMetallicFactor(0).setRoughnessFactor(.72);
  const positions=primitive.getAttribute('POSITION');
  const normals=primitive.getAttribute('NORMAL').getArray();
  const pos=positions.getArray().slice();
  const uv=new Float32Array(positions.getCount()*2);
  const cos=Math.cos(rotation),sin=Math.sin(rotation);
  const pivot=[center[0], carrier[2]+center[1]*sin+.029*cos, -(carrier[1]+center[1]*cos-.029*sin)];
  for(let i=0;i<positions.getCount();i++) {
    const x=pos[i*3],z=pos[i*3+1],y=-pos[i*3+2];
    const v=(y-carrier[1])*cos+(z-carrier[2])*sin;
    const topFace=normals[i*3+1]*cos+normals[i*3+2]*sin > .999;
    // Side facets sample the dark surround to keep the legend and light off the bevel.
    uv[i*2]=topFace?(max[0]-x)/(max[0]-min[0]):0;
    uv[i*2+1]=topFace?(v-min[1])/(max[1]-min[1]):0;
    for(let axis=0;axis<3;axis++) pos[i*3+axis]-=pivot[axis];
  }
  primitive.setAttribute('POSITION',positions.clone().setArray(pos));
  primitive.setAttribute('TEXCOORD_0',doc.createAccessor(key+'_uv',buffer).setType('VEC2').setArray(uv));
  parent.setTranslation(pivot);
}
