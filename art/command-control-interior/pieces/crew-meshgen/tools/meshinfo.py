# blender -b -P meshinfo.py -- a.glb : prints objects, materials, textures, tris, bbox, open-boundary edges
import bpy, sys, bmesh
f = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=f)
for o in bpy.context.scene.objects:
    print('OBJ', o.name, o.type, tuple(round(v,3) for v in o.dimensions), 'parent', o.parent.name if o.parent else None)
    if o.type == 'MESH':
        bm = bmesh.new(); bm.from_mesh(o.data)
        bnd = sum(1 for e in bm.edges if e.is_boundary)
        print('  verts', len(bm.verts), 'tris', sum(len(p.verts)-2 for p in bm.faces), 'boundary edges', bnd, 'mats', [m.name for m in o.data.materials])
for i in bpy.data.images: print('IMG', i.name, i.size[:])
