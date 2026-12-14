import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

const layout = JSON.parse(await readFile(new URL('./key-layout.json',import.meta.url),'utf8'));
const upgrades = await readFile(new URL('../../../src/upgrades.ts',import.meta.url),'utf8');
function canonical(id) {
  const glyph = upgrades.match(new RegExp("id: '"+id+"'[^\\n]*\\n\\s*icon: '([^']+)'"))?.[1];
  if (!glyph) throw new Error('Missing canonical game glyph ' + id);
  return glyph;
}
function colour(id) {
  const value = upgrades.match(new RegExp("id: '"+id+"'[^\\n]*color: '(#[0-9a-f]{6})'"))?.[1];
  if (!value) throw new Error('Missing ability colour ' + id);
  return value;
}
// The command ability keys carry their game icon (src/upgrades.ts) as a glowing inlay in the ability's colour, no text.
const ability = (id) => ({ ink:colour(id), glyph:canonical(id) });
const art = {
  launch: {
    ink:'#172100',fill:'#a5e300',edge:'#baff05',
    glyph:'<text x="120" y="68" text-anchor="middle" fill="#172100" font-family="Arial, sans-serif" font-size="43" font-weight="900" letter-spacing="1">LAUNCH</text>',
  },
  plasma: ability('plasma'), smoke: ability('smoke'), teleport: ability('teleport'),
};

export async function applyKeyFace(doc,primitive,key,parent,buffer) {
  const {min,max,carrier,rotation,center}=layout[key];
  const {ink,fill,edge,glyph}=art[key];
  const top=layout[key].top;
  // No key is painted as selected: the game lights the selected one (src/hatch-scene.ts).
  const launch=key==='launch';
  let svg;
  if (launch) {
    const w=240,h=106;
    svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'">'
      +'<defs><linearGradient id="face" x2="0%" y2="100%"><stop stop-color="'+fill+'"/><stop offset="1" stop-color="#85bc02"/></linearGradient></defs>'
      +'<rect width="100%" height="100%" fill="#15101b"/>'
      +'<path d="M17 4H'+(w-17)+'L'+(w-5)+' 17V89L'+(w-17)+' 102H17L5 89V17Z" fill="url(#face)" stroke="'+edge+'" stroke-width="5"/>'
      +'<path d="M18 93H'+(w-18)+'" stroke="'+edge+'" stroke-opacity=".28" stroke-width="2"/>'+glyph+'</svg>';
  } else {
    // A plum face bright enough that the game's purple selection glow lights all of it; the icon inlay on top.
    const w=192,h=254,size=172,x=(w-size)/2,y=(h-size)/2,scale=size/20;
    const icon=(stroke,width,extra='')=>'<g transform="translate('+x+' '+y+') scale('+scale+')" fill="none" stroke="'+stroke+'" stroke-width="'+width+'" stroke-linecap="round" stroke-linejoin="round"'+extra+'>'+glyph+'</g>';
    svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'">'
      +'<defs><linearGradient id="face" x2="0%" y2="100%"><stop stop-color="#5a3468"/><stop offset="1" stop-color="#2e1a38"/></linearGradient>'
      +'<filter id="glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="5"/></filter></defs>'
      +'<rect width="100%" height="100%" fill="url(#face)"/>'
      +icon(ink,3.2,' opacity=".55" filter="url(#glow)"')+icon(ink,1.7)+'</svg>';
  }
  const png=await sharp(Buffer.from(svg)).png().toBuffer();
  const texture=doc.createTexture(key+'_legend').setImage(png).setMimeType('image/png');
  primitive.getMaterial().setBaseColorFactor(launch?[.55,.74,.33,1]:[.62,.62,.62,1]).setBaseColorTexture(texture)
    .setEmissiveTexture(texture).setEmissiveFactor(launch?[.29,.62,.07]:[.5,.5,.5])
    .setMetallicFactor(0).setRoughnessFactor(.72);
  const positions=primitive.getAttribute('POSITION');
  const normals=primitive.getAttribute('NORMAL').getArray();
  const pos=positions.getArray().slice();
  const uv=new Float32Array(positions.getCount()*2);
  const cos=Math.cos(rotation),sin=Math.sin(rotation);
  const pivot=[center[0], carrier[2]+center[1]*sin+top*cos, -(carrier[1]+center[1]*cos-top*sin)];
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
