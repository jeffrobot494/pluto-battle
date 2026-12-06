# blender -b -P slice.py -- a.glb axis lo hi : prints vertex extent stats in slabs along axis to find socket centres
import bpy, sys
a = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=a[0])
import numpy as np
vs = []
for o in bpy.context.scene.objects:
    if o.type == 'MESH':
        m = o.matrix_world
        vs += [tuple(m @ v.co) for v in o.data.vertices]
V = np.array(vs); np.save(a[1], V); print('SAVED', V.shape, V.min(0), V.max(0))
