# Post-process one AI-generated crew piece (Blender, background):
#   blender -b -P process_piece.py -- in.glb out.glb <target_tris> <height_m> <px,py,pz>
# - joins meshes, welds UV-seam splits, decimates to ~target_tris
# - Z up, metres, front toward -Y (the generator's glTF +Z front imports as Blender -Y)
# - scales so the piece's Z height is height_m
# - moves the origin to the pivot, given as a fraction of the raw bbox (0..1 per axis)
# - shrinks textures to 512 px base colour only (prop; metal/rough set as constants)
import bpy, sys, os, bmesh
from mathutils import Vector, Matrix
a = sys.argv[sys.argv.index('--') + 1:]
src, dst, target, height = os.path.abspath(a[0]), os.path.abspath(a[1]), int(a[2]), float(a[3])
piv = [float(v) for v in a[4].split(',')]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
ms = [o for o in bpy.context.scene.objects if o.type == 'MESH']
for o in bpy.context.scene.objects: o.select_set(o in ms)
bpy.context.view_layer.objects.active = ms[0]
if len(ms) > 1: bpy.ops.object.join()
o = bpy.context.view_layer.objects.active
bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for x in list(bpy.context.scene.objects):
    if x is not o: bpy.data.objects.remove(x)
me = o.data
lo = Vector([min(v.co[i] for v in me.vertices) for i in range(3)])
hi = Vector([max(v.co[i] for v in me.vertices) for i in range(3)])
size = hi - lo
bm = bmesh.new(); bm.from_mesh(me)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=max(size) * 1e-5)
bm.to_mesh(me); bm.free()
tris = sum(len(p.vertices) - 2 for p in me.polygons)
mod = o.modifiers.new('dec', 'DECIMATE'); mod.decimate_type = 'COLLAPSE'
mod.ratio = min(1.0, target / tris); mod.use_collapse_triangulate = True
bpy.ops.object.modifier_apply(modifier='dec')
pivot = Vector([lo[i] + size[i] * piv[i] for i in range(3)])
s = height / size.z
me.transform(Matrix.Translation(-pivot)); me.transform(Matrix.Scale(s, 4))
me.update()
bpy.ops.object.shade_smooth_by_angle(angle=0.7)
# materials: keep base colour texture only, 512 px
for m in me.materials:
    m.name = 'crew'
    nt = m.node_tree; bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    for inp in ('Metallic', 'Roughness', 'Normal'):
        for l in list(bsdf.inputs[inp].links): nt.links.remove(l)
    bsdf.inputs['Metallic'].default_value = 0.25; bsdf.inputs['Roughness'].default_value = 0.6
    for n in list(nt.nodes):
        if n.type == 'TEX_IMAGE' and not n.outputs['Color'].links: nt.nodes.remove(n)
        elif n.type in ('NORMAL_MAP', 'SEPARATE_COLOR', 'SEPRGB') : nt.nodes.remove(n)
    for n in nt.nodes:
        if n.type == 'TEX_IMAGE' and n.image:
            n.image.scale(512, 512); n.image.file_format = 'PNG'
o.name = me.name = os.path.splitext(os.path.basename(dst))[0]
ftris = sum(len(p.vertices) - 2 for p in me.polygons)
bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', export_image_format='JPEG', export_jpeg_quality=85, export_yup=True)
lo2 = [round(min(v.co[i] for v in me.vertices), 4) for i in range(3)]
hi2 = [round(max(v.co[i] for v in me.vertices), 4) for i in range(3)]
print('RESULT', os.path.basename(dst), 'tris', ftris, 'bbox', lo2, hi2, 'rawsize', [round(v, 4) for v in size])
