import bpy,json
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=r'C:/Users/jeffr/Documents/my-games/mobile-games/pluto-battle/art/octopus-mothership-3d/octopus-mothership.glb')
o=next(o for o in bpy.context.scene.objects if o.type=='MESH');m=o.data
# Weld duplicate seam vertices for component analysis only.
import bmesh
bm=bmesh.new();bm.from_mesh(m);bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=0.00001);bm.verts.ensure_lookup_table()
seen=set(); comps=[]
for v in bm.verts:
 if v in seen:continue
 stack=[v];seen.add(v);vs=[]
 while stack:
  q=stack.pop();vs.append(q)
  for e in q.link_edges:
   w=e.other_vert(q)
   if w not in seen:seen.add(w);stack.append(w)
 fs=set(f for q in vs for f in q.link_faces)
 lo=[min(q.co[i] for q in vs) for i in range(3)];hi=[max(q.co[i] for q in vs) for i in range(3)]
 comps.append({'vertices':len(vs),'faces':len(fs),'lo':lo,'hi':hi})
comps.sort(key=lambda c:-c['faces']);open(r'C:/Users/jeffr/Documents/my-games/mobile-games/pluto-battle/art/octopus-mothership-3d/components.json','w').write(json.dumps(comps,indent=2))
