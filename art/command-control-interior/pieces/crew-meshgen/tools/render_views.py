# Blender: render front/back/right/top orthographic views of GLB(s) into one sheet.
# blender -b -P render_views.py -- out.png a.glb [b.glb ...]   (Z up, front toward -Y)
import bpy, sys, math, os
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
out, files = os.path.abspath(argv[0]), [os.path.abspath(f) for f in argv[1:]]
bpy.ops.wm.read_factory_settings(use_empty=True)
for f in files:
    bpy.ops.import_scene.gltf(filepath=f)
sc = bpy.context.scene
_mk = os.environ.get('MARKERS')
_meshes0 = [o for o in sc.objects if o.type == 'MESH']
if _mk:
    _r = float(os.environ.get('MARKER_R', '0.012'))
    mat = bpy.data.materials.new('mk'); mat.diffuse_color = (1, 0, 0, 1); mat.use_nodes = True
    mat.node_tree.nodes['Principled BSDF'].inputs['Emission Color'].default_value = (1, 0, 0, 1)
    mat.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 5
    for t in _mk.split(';'):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=_r, location=[float(v) for v in t.split(',')])
        bpy.context.active_object.data.materials.append(mat)
        bpy.context.active_object.show_in_front = True
meshes = _meshes0
lo = Vector((1e9,)*3); hi = Vector((-1e9,)*3)
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ Vector(c)
        lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
ctr = (lo + hi) / 2; size = max(hi - lo) * 1.15
tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in meshes)
print('BBOX', tuple(round(v, 3) for v in lo), tuple(round(v, 3) for v in hi), 'TRIS', tris)
sc.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
sc.render.resolution_x = sc.render.resolution_y = 512
sc.render.film_transparent = False
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.55, 0.55, 0.58, 1)
w.node_tree.nodes['Background'].inputs[1].default_value = 1.0
for d, e in [((1, -2, 3), 3.0), ((-2, 1, 1), 1.2)]:
    l = bpy.data.lights.new('s', 'SUN'); l.energy = e
    lo_ = bpy.data.objects.new('s', l); sc.collection.objects.link(lo_)
    lo_.rotation_euler = Vector(d).to_track_quat('Z', 'Y').to_euler()
cam = bpy.data.cameras.new('c'); cam.type = 'ORTHO'; cam.ortho_scale = size
co = bpy.data.objects.new('c', cam); sc.collection.objects.link(co); sc.camera = co
views = {'front': (0, -1, 0.0001), 'back': (0, 1, 0.0001), 'right': (1, 0, 0.0001), 'left': (-1, 0, 0.0001), 'top': (0, -0.0001, 1), 'bottom': (0, -0.0001, -1), 'q34': (-0.6, -0.8, 0.35), 'q34b': (0.6, 0.8, 0.35), 'q34low': (-0.7, -0.6, -0.4)}
want = os.environ.get('VIEWS', 'front,back,right,top').split(',')
tmp = []
for name in want:
    d = Vector(views[name]).normalized()
    co.location = ctr + d * size * 3
    co.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    cam.clip_end = size * 10
    p = out + f'.{name}.png'; sc.render.filepath = p
    bpy.ops.render.render(write_still=True); tmp.append((name, p))
# compose
import numpy as np
imgs = []
for name, p in tmp:
    im = bpy.data.images.load(p); a = np.array(im.pixels[:]).reshape(512, 512, 4)[::-1]
    imgs.append(a); bpy.data.images.remove(im); os.remove(p)
sheet = np.concatenate(imgs, axis=1)
h, wd = sheet.shape[:2]
img = bpy.data.images.new('sheet', wd, h); img.pixels = sheet[::-1].ravel()
img.filepath_raw = out; img.file_format = 'PNG'; img.save()
print('WROTE', out, want)
