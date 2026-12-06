import {NodeIO} from '@gltf-transform/core';
import {prune} from '@gltf-transform/functions';
const [,, inp,out]=process.argv;
const io=new NodeIO(); const doc=await io.read(inp);
for(const n of doc.getRoot().listNodes()) if(!n.getName().startsWith('cchm_')) n.dispose();
await doc.transform(prune());
await io.write(out,doc);
let tris=0,names=[];
for(const n of doc.getRoot().listNodes()){const m=n.getMesh(); if(m){names.push(n.getName()); for(const p of m.listPrimitives()){tris+=p.getIndices()?p.getIndices().getCount()/3:p.getAttribute('POSITION').getCount()/3}}}
console.log('nodes',names.length,'tris',tris, names.filter(x=>!x.startsWith('cchm_')));
