# Build the crew from the six raw AI-generated GLBs in ../out (Blender, background):
#   blender -b -P tools/build_crew.py -- <crew-meshgen dir> [render]
# Source of truth for the post-processed pieces: out/<piece>.glb (raw, from rundot) -> out/crew-<piece>.glb.
# Per piece: weld UV-seam splits, decimate, base-colour texture only (512 px), Z up, metres, front -Y,
# origin at the joint pivot, scale from the pieces sheet (common px scale) so the standing crew is 1.80 m.
# Joint balls (material 'dark') sit inside each socket of the parent piece so no hole shows when a limb bends.
# Writes out/crew-joints.json (child joint offsets per piece, metres, Blender Z-up / front -Y),
# out/crew-assembled.glb (standing, left side mirrored), and with 'render' the previews in out/preview/.
import bpy, bmesh, sys, os, json, math
from mathutils import Vector, Matrix, Euler

argv = sys.argv[sys.argv.index('--') + 1:]
ROOT = os.path.abspath(argv[0]); RENDER = 'render' in argv
OUT = os.path.join(ROOT, 'out'); PREV = os.path.join(OUT, 'preview')
TOTAL_H = 1.80

# Sheet front-row pixel heights (pieces-sheet-v1.png, measured) and triangle targets.
PIECES = {
    'helmet':   dict(raw='1-helmet.glb',   px=194, tris=4000),
    'torso':    dict(raw='2-torso.glb',    px=357, tris=4500),
    'upperarm': dict(raw='3-upperarm.glb', px=218, tris=2000),
    'forearm':  dict(raw='4-forearm.glb',  px=273, tris=2200),
    'thigh':    dict(raw='5-thigh.glb',    px=261, tris=1800),
    'shin':     dict(raw='6-shin.glb',     px=326, tris=2200),
}
# Pivots and child joints in RAW generator coordinates (after Blender import: Z up, front -Y).
# Found from marker renders (tools/render_views.py with MARKERS=...). Right-side limbs (character right = -X).
RAW = json.load(open(os.path.join(ROOT, 'tools', 'raw-joints.json')))

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def load_piece(name, p):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(OUT, p['raw']))
    new = [o for o in bpy.data.objects if o not in before]
    ms = [o for o in new if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in ms: o.select_set(True)
    bpy.context.view_layer.objects.active = ms[0]
    if len(ms) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for x in new:
        if x is not o and x.name in bpy.data.objects: bpy.data.objects.remove(x)
    me = o.data
    zs = [v.co.z for v in me.vertices]
    rawh = max(zs) - min(zs)
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=rawh * 1e-5)
    bm.to_mesh(me); bm.free()
    tris = sum(len(f.vertices) - 2 for f in me.polygons)
    mod = o.modifiers.new('dec', 'DECIMATE'); mod.decimate_type = 'COLLAPSE'
    mod.ratio = min(1.0, p['tris'] / tris); mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier='dec')
    bpy.ops.object.shade_smooth_by_angle(angle=0.7)
    for m in me.materials:
        m.name = 'crew_' + name
        nt = m.node_tree; bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
        for inp in ('Metallic', 'Roughness', 'Normal'):
            for l in list(bsdf.inputs[inp].links): nt.links.remove(l)
        bsdf.inputs['Metallic'].default_value = 0.2; bsdf.inputs['Roughness'].default_value = 0.6
        for n in list(nt.nodes):
            if n.type == 'TEX_IMAGE' and not n.outputs['Color'].links: nt.nodes.remove(n)
            elif n.type in ('NORMAL_MAP', 'SEPARATE_COLOR', 'SEPRGB'): nt.nodes.remove(n)
        for n in nt.nodes:
            if n.type == 'TEX_IMAGE' and n.image: n.image.scale(512, 512)
    o.name = me.name = 'crew_' + name
    return o, rawh

dark = bpy.data.materials.new('dark'); dark.use_nodes = True
bs = dark.node_tree.nodes['Principled BSDF']
bs.inputs['Base Color'].default_value = (0.012, 0.012, 0.014, 1); bs.inputs['Roughness'].default_value = 0.8

def add_ball(o, centre, r):
    """Joint ball (dark) baked into piece o's mesh, centre/r in o's local (final) coords."""
    bm = bmesh.new(); bm.from_mesh(o.data)
    if 'dark' not in o.data.materials: o.data.materials.append(dark)
    mi = list(o.data.materials).index(dark)
    res = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=r, matrix=Matrix.Translation(centre))
    for f in {f for v in res['verts'] for f in v.link_faces}:
        f.material_index = mi; f.smooth = True
    bm.to_mesh(o.data); bm.free()

objs, scale_px = {}, {}
for name, p in PIECES.items():
    o, rawh = load_piece(name, p)
    objs[name] = o; scale_px[name] = p['px'] / rawh  # sheet px per raw unit

def J(name, key):  # joint in px units relative to the piece's pivot
    r = RAW[name]; return (Vector(r[key]) - Vector(r['pivot'])) * scale_px[name]

# Standing height in sheet px: helmet top down to boot sole, stacking joints.
neck = J('torso', 'neck'); hip = J('torso', 'hip_r')
helmet_top = neck.z + (RAW['helmet']['top'] - RAW['helmet']['pivot'][2]) * scale_px['helmet']
knee = J('thigh', 'knee')
sole = hip.z + knee.z + (RAW['shin']['bottom'] - RAW['shin']['pivot'][2]) * scale_px['shin']
H_px = helmet_top - sole
k = TOTAL_H / H_px  # metres per sheet px
print('STANDING px', round(H_px, 1), 'm/px', round(k, 5))

joints = {}
for name, o in objs.items():
    s = scale_px[name] * k
    o.data.transform(Matrix.Translation(-Vector(RAW[name]['pivot'])))
    o.data.transform(Matrix.Scale(s, 4)); o.data.update()
    joints[name] = {key: [round(c, 4) for c in J(name, key) * k] for key in RAW[name]
                    if key not in ('pivot', 'top', 'bottom', 'balls', 'mirror_balls')}
    for b in RAW[name].get('balls', []):  # [joint key, radius raw]
        c = J(name, b[0]) * k
        add_ball(o, c, b[1] * s)
        if RAW[name].get('mirror_balls'): add_ball(o, Vector((-c.x, c.y, c.z)), b[1] * s)

def tri_count(o): return sum(len(f.vertices) - 2 for f in o.data.polygons)

def export(objs_, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs_: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True,
                              export_image_format='JPEG', export_jpeg_quality=85, export_yup=True,
                              export_apply=True)

report = {}
for name, o in objs.items():
    export([o], os.path.join(OUT, f'crew-{name}.glb'))
    vs = [v.co for v in o.data.vertices]
    report[name] = dict(tris=tri_count(o), height=round(max(v.z for v in vs) - min(v.z for v in vs), 3))
json.dump(dict(metres_per_sheet_px=k, joints=joints, pieces=report), open(os.path.join(OUT, 'crew-joints.json'), 'w'), indent=1)
print('REPORT', json.dumps(report))

def mirrored(o, name):
    me = o.data.copy(); me.name = name
    me.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.reverse_faces(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    n = bpy.data.objects.new(name, me); sc.collection.objects.link(n); return n

for x in ('upperarm', 'forearm', 'thigh', 'shin'):
    objs[x + '_l'] = mirrored(objs[x], 'crew_' + x + '_l')

def V(j): return Vector(j)
def mx(v): return Vector((-v.x, v.y, v.z))

def pose(P):
    """P: dict of Euler angles (deg) per joint. Builds world matrices down the chain; returns {obj: matrix}."""
    E = lambda key: Euler([math.radians(a) for a in P.get(key, (0, 0, 0))]).to_matrix().to_4x4()
    M = {}
    root = Matrix.Translation(V(P.get('root', (0, 0, 0)))) @ E('pelvis'); M['torso'] = root
    T = joints['torso']
    M['helmet'] = root @ Matrix.Translation(V(T['neck'])) @ E('neck')
    for side, sfx in (('r', ''), ('l', '_l')):
        m = (lambda v: v) if side == 'r' else mx
        fl = lambda key: tuple(a * (1 if side == 'r' or i == 0 else -1) for i, a in enumerate(P.get(key + side, P.get(key + 'r', (0, 0, 0)))))
        Es = lambda key: Euler([math.radians(a) for a in fl(key)]).to_matrix().to_4x4()
        sh = root @ Matrix.Translation(m(V(T['shoulder_r']))) @ Es('shoulder_'); M['upperarm' + sfx] = sh
        M['forearm' + sfx] = sh @ Matrix.Translation(m(V(joints['upperarm']['elbow']))) @ Es('elbow_')
        hp = root @ Matrix.Translation(m(V(T['hip_r']))) @ Es('hip_'); M['thigh' + sfx] = hp
        M['shin' + sfx] = hp @ Matrix.Translation(m(V(joints['thigh']['knee']))) @ Es('knee_')
    return M

def apply_pose(M):
    for key, mat in M.items(): objs[key].matrix_world = mat
    bpy.context.view_layer.update()
    zs = [(o.matrix_world @ v.co).z for o in objs.values() for v in o.data.vertices]
    return min(zs), max(zs)

STAND = {'shoulder_r': (0, 6, 0), 'elbow_r': (0, 0, 0)}
lo, hi = apply_pose(pose(STAND))
for o in objs.values(): o.matrix_world = Matrix.Translation((0, 0, -lo)) @ o.matrix_world
print('STANDING height m', round(hi - lo, 3))
export(list(objs.values()), os.path.join(OUT, 'crew-assembled.glb'))

if RENDER:
    sys.argv = ['x', '--']
    import importlib.util
    def render(path, views):
        os.environ['VIEWS'] = views
        tmp = os.path.join(PREV, '_tmp.glb')
        export(list(objs.values()), tmp)
        import subprocess
        r = subprocess.run([bpy.app.binary_path, '-b', '-P', os.path.join(ROOT, 'tools', 'render_views.py'), '--', path, tmp],
                           capture_output=True, text=True, env=dict(os.environ))
        print('RENDER', path, [l for l in r.stdout.splitlines() if 'WROTE' in l or 'rror' in l])
        os.remove(tmp)
    render(os.path.join(PREV, 'crew-standing.png'), 'front,back,right,q34')
    SEAT = {'hip_r': (-90, 0, 0), 'knee_r': (90, 0, 0), 'shoulder_r': (-35, 6, 0), 'elbow_r': (-70, 0, 0)}
    apply_pose(pose(SEAT))
    render(os.path.join(PREV, 'crew-seated.png'), 'q34,right,q34b,q34low')
