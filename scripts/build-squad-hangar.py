"""Run in Blender (MCP or blender --background --python ...) to rebuild the hangar kit.

Creates a new scene; never deletes or modifies the user's existing scenes.
Coordinates are meters, Z-up in Blender and Y-up in the exported GLB.
Soldiers are rendered by the game using its existing geometry, not this asset.
"""
import bpy
import json
import math
import random
from pathlib import Path
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'art'
ASSETS = ROOT / 'src' / 'assets'
ART.mkdir(exist_ok=True)
ASSETS.mkdir(exist_ok=True)
scene = bpy.data.scenes.new('Squad Hangar')
bpy.context.window.scene = scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1
scene.world = bpy.data.worlds.new('Hangar violet ambience')
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.12, 0.08, 0.17, 1)
scene.world.node_tree.nodes['Background'].inputs['Strength'].default_value = .45
try:
    scene.render.engine = 'BLENDER_EEVEE'
except TypeError:
    scene.render.engine = 'BLENDER_EEVEE_NEXT'
scene.render.resolution_x = 540
scene.render.resolution_y = 960
scene.render.resolution_percentage = 100

def rgba(hex_value):
    srgb = [int(hex_value[i:i+2], 16) / 255 for i in (1, 3, 5)]
    return tuple(v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in srgb) + (1,)

def material(name, color, emission=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = rgba(color)
    m.use_nodes = True
    node = m.node_tree.nodes.get('Principled BSDF')
    node.inputs['Base Color'].default_value = rgba(color)
    node.inputs['Roughness'].default_value = .9
    if emission:
        node.inputs['Emission Color'].default_value = rgba(color)
        node.inputs['Emission Strength'].default_value = emission
    return m

wall_mat = material('Hangar plum wall', '#41304e')
frame_mat = material('Hangar charcoal structure', '#282331')
trim_mat = material('Hangar muted metal', '#55415f')
lime_mat = material('Hangar lime light', '#baff72', 2.5)
floor_mats = [material(f'Floor facet {i}', value) for i, value in enumerate([
    '#49394f', '#4b3b51', '#46364c', '#4d3c53', '#48374e', '#4a384e'])]

def empty(name):
    obj = bpy.data.objects.new(name, None)
    scene.collection.objects.link(obj)
    return obj

floor_root = empty('FloorModule')
wall_root = empty('WallModule')
floor_root['width'] = 12
floor_root['depth'] = 24
wall_root['rear_depth'] = 11

def cube(name, location, dimensions, mat, parent):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = dimensions
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    obj.parent = parent
    return obj

def mesh(name, vertices, faces, mats, parent):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    for mat in mats:
        data.materials.append(mat)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.parent = parent
    return obj

# Broad, flat triangles: repeatable edges and no terrain displacement under soldiers.
rng = random.Random(42)
vertices = [(x, y, 0) for y in range(-12, 13, 4) for x in range(-6, 7, 4)]
faces = []
for row in range(6):
    for col in range(3):
        a = row * 4 + col
        faces.extend([(a, a+1, a+5), (a, a+5, a+4)])
floor = mesh('Faceted floor tile', vertices, faces, floor_mats, floor_root)
for polygon in floor.data.polygons:
    polygon.material_index = rng.randrange(len(floor_mats))
cube('Floor foundation', (0, 0, -.16), (12, 24, .3), frame_mat, floor_root)
cube('Rear wall slab', (0, 11.8, 3.8), (12, .6, 7.6), wall_mat, wall_root)
cube('Rear wall plinth', (0, 11.25, .45), (12, 1.1, .9), frame_mat, wall_root)
cube('Upper header', (0, 11.1, 7), (12, 1.1, .8), frame_mat, wall_root)
for x in [-5.2, 5.2]:
    # Sloping, faceted buttresses. These stay behind the assembly area.
    v = [(x+dx, y, z) for dx, y, z in [
        (-.8, 9.4, 0), (.8, 9.4, 0), (.8, 11.3, 0), (-.8, 11.3, 0),
        (-.45, 10.8, 7), (.45, 10.8, 7), (.45, 11.5, 7), (-.45, 11.5, 7)]]
    mesh('Angled support', v, [(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(0,3,2,1),(4,5,6,7)], [trim_mat], wall_root)
cube('Lime wall strip socket', (0, 11.42, 2.7), (7.4, .24, .3), frame_mat, wall_root)
cube('Lime wall strip', (0, 11.25, 2.7), (7, .08, .12), lime_mat, wall_root)
cube('Rear floor seam', (0, 9.05, .013), (12, .045, .025), trim_mat, floor_root)
for x in [-5.7, 5.7]:
    cube('Floor edge light', (x, 8.5, .022), (.5, 1.8, .04), lime_mat, floor_root)

# Authoring cameras and lights are kept in the .blend, not exported to the game.
def camera(name, location, target, scale):
    data = bpy.data.cameras.new(name)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()
    data.type = 'ORTHO'
    data.ortho_scale = scale
    return obj

scene.camera = camera('Squad camera', (0, -16, 19), (0, 0, .5), 14)
camera('Army camera reference', (0, -34, 40), (0, 0, .5), 35)
for name, location, power, size in [('Soft overhead', (0, -3, 14), 2200, 18), ('Wall fill', (0, 8, 9), 1400, 12)]:
    data = bpy.data.lights.new(name, 'AREA')
    data.energy = power
    data.shape = 'DISK'
    data.size = size
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.location = location

bpy.context.view_layer.update()
bpy.ops.object.select_all(action='DESELECT')
exported = [obj for obj in scene.objects if obj in [floor_root, wall_root] or obj.parent in [floor_root, wall_root]]
for obj in exported:
    obj.select_set(True)
bpy.context.view_layer.objects.active = floor
glb_path = ASSETS / 'squad-hangar.glb'
bpy.ops.export_scene.gltf(filepath=str(glb_path), export_format='GLB', use_selection=True,
    use_active_scene=True, export_cameras=False, export_lights=False, export_animations=False, export_extras=True)
bpy.ops.wm.save_as_mainfile(filepath=str(ART / 'squad-hangar.blend'), copy=True, compress=True)
result = {
    'scene': scene.name, 'blend': str(ART / 'squad-hangar.blend'), 'glb': str(glb_path),
    'glb_bytes': glb_path.stat().st_size, 'meshes': len([o for o in exported if o.type == 'MESH']),
    'triangles': sum(sum(len(p.vertices)-2 for p in o.data.polygons) for o in exported if o.type == 'MESH'),
    'module_width': 12, 'module_depth': 24,
}
(ART / 'squad-hangar-manifest.json').write_text(json.dumps(result, indent=2) + '\n')
