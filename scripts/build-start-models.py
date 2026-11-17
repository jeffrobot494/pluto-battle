"""Generate the editable lower bridge and the GLB loaded by the Start screen.

Run with Blender: blender --background --factory-startup --python scripts/build-start-models.py
"""
import math
import random
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Vector


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "src" / "assets"
ART = ROOT / "art"


def linear_color(hex_color):
    rgb = [int(hex_color[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb) + (1,)


def paint(name, emission=0, texture=None):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    nodes, links = material.node_tree.nodes, material.node_tree.links
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.82
    vertex = nodes.new("ShaderNodeVertexColor")
    vertex.layer_name = "Paint"
    links.new(vertex.outputs["Color"], shader.inputs["Base Color"])
    if emission:
        shader.inputs["Emission Strength"].default_value = emission
        shader.inputs["Emission Color"].default_value = (0.30, 0.90, 0.12, 1)
    if texture:
        panels = nodes.new("ShaderNodeTexImage")
        panels.image = texture
        links.new(panels.outputs["Color"], shader.inputs["Base Color"])
    return material


def hull_texture():
    size = 128
    image = bpy.data.images.new("Hull plating", width=size, height=size, alpha=False)
    rng = random.Random(491)
    panels = [[rng.uniform(0.72, 1.15) for _ in range(4)] for _ in range(8)]
    pixels = []
    for y in range(size):
        for x in range(size):
            row = y // 16
            tx = (x + (row % 2) * 16) % size
            shade = panels[row][tx // 32]
            if tx % 32 == 0 or y % 16 == 0:
                shade *= 0.43
            elif y % 16 == 15 or tx % 32 == 31:
                shade *= 1.36
            pixels.extend((0.25 * shade, 0.23 * shade, 0.32 * shade, 1))
    image.pixels.foreach_set(pixels)
    image.update()
    image.pack()
    return image


BOX = [(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
       (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]
FACES = [(3, 2, 1, 0), (4, 5, 6, 7), (0, 4, 7, 3), (5, 1, 2, 6), (3, 7, 6, 2), (0, 1, 5, 4)]


class Mesh:
    def __init__(self):
        self.vertices, self.faces, self.colors = [], [], []

    def add(self, vertices, faces, color):
        first = len(self.vertices)
        self.vertices.extend(vertices)
        self.faces.extend(tuple(first + i for i in face) for face in faces)
        self.colors.extend([linear_color(color)] * len(vertices))

    def box(self, center, size, color, angles=(0, 0, 0)):
        rotation = Euler(angles).to_matrix()
        self.add([Vector(center) + rotation @ Vector(tuple(v * s * .5 for v, s in zip(vertex, size)))
                  for vertex in BOX], FACES, color)

    def beam(self, start, end, width, depth, color):
        a, b = Vector(start), Vector(end)
        direction = b - a
        rotation = Vector((0, 1, 0)).rotation_difference(direction.normalized())
        self.add([(a + b) * .5 + rotation @ Vector((x * width * .5, y * direction.length * .5, z * depth * .5))
                  for x, y, z in BOX], FACES, color)

    def orb(self, center, size, color):
        self.add([tuple(p + v * r for p, v, r in zip(center, vertex, size)) for vertex in ICO_VERTICES],
                 ICO_FACES, color)

    def block(self, center, size, color, bevel):
        """A squared silhouette with broad flat faces and small clipped edges."""
        hx, hy, hz = (s * .5 for s in size)
        vertices = []
        for y, inset in ((-hy, bevel), (-hy + bevel, 0), (hy - bevel, 0), (hy, bevel)):
            x, z = hx - inset, hz - inset
            corner = bevel if not inset else bevel * .4
            ring = [(-x + corner, -z), (x - corner, -z), (x, -z + corner), (x, z - corner),
                    (x - corner, z), (-x + corner, z), (-x, z - corner), (-x, -z + corner)]
            vertices.extend((center[0] + px, center[1] + y, center[2] + pz) for px, pz in ring)
        faces = [tuple(range(8)), tuple(reversed(range(24, 32)))]
        for row in range(3):
            for i in range(8):
                j = (i + 1) % 8
                faces.append((row * 8 + i, (row + 1) * 8 + i, (row + 1) * 8 + j, row * 8 + j))
        self.add(vertices, faces, color)

    def object(self, name, parent, material, uv=False):
        mesh = bpy.data.meshes.new(name)
        # glTF export converts Blender Z-up back to the game's Y-up coordinates.
        mesh.from_pydata([(x, -z, y) for x, y, z in self.vertices], [], self.faces)
        mesh.update()
        colors = mesh.color_attributes.new(name="Paint", type="FLOAT_COLOR", domain="POINT")
        for item, color in zip(colors.data, self.colors):
            item.color = color
        if uv:
            layer = mesh.uv_layers.new().data
            for face in mesh.polygons:
                skip = max(range(3), key=lambda axis: abs(face.normal[axis]))
                u, v = [i for i in range(3) if i != skip]
                for loop in face.loop_indices:
                    co = mesh.vertices[mesh.loops[loop].vertex_index].co
                    layer[loop].uv = (co[u] / 2, co[v] / 2)
        obj = bpy.data.objects.new(name, mesh)
        parent.users_collection[0].objects.link(obj)
        obj.parent = parent
        mesh.materials.append(material)


def rig(collection, name, point=(0, 0, 0), parent=None, yaw=0):
    obj = bpy.data.objects.new(name, None)
    collection.objects.link(obj)
    obj.parent = parent
    obj.location = (point[0], -point[2], point[1])
    obj.rotation_euler.z = yaw
    obj.empty_display_size = .25
    return obj


def bridge(collection, material, emission):
    root = rig(collection, "Bridge")
    body, lights = Mesh(), Mesh()
    body.box((0, -1.63, 1.5), (64, .4, 11), "201a38")
    deck = [(x, -2.64, -10.61 + min(6.6, x * x / 29)) for x in range(-32, 33, 2)]
    for i, (left, right) in enumerate(zip(deck, deck[1:])):
        body.add([(left[0], left[1], -2.66), (right[0], right[1], -2.66), right, left],
                 [(0, 1, 2, 3)], ("261f3d", "282139", "2a2342")[i % 3])
    body.orb((0, -2.61, -7.55), (.58, .13, .58), "4b3b5f")
    lights.orb((0, -2.50, -7.55), (.41, .038, .41), "8bef61")
    body.box((0, -2.36, -5.05), (64, .23, 1), "272232")
    body.box((0, -2.05, -4.45), (64, .23, .72), "392d46")
    body.box((0, -1.42, 5), (64, .028, .09), "514564")
    for side in (-1, 1):
        for i in range(3):
            body.box((side * (4.65 + i * 2.2), -1.418, 2.9), (1.3, .03, .045), "4a3a63")
            body.box((side * (4.5 + i * 2.2), -1.418, 2.99), (.87, .03, .036), "413554")
        body.box((side * 5.35, -2.60, -7.88), (.14, .05, 4.7), "604a72", (0, side * .59, 0))
        for i in range(3):
            body.box((side * 1.73, -2.62, -7.1 - i * .41), (.075, .032, .18), "575043")
    for side in (-1, 1):
        for i in range(7):
            z = -6.2 - i * .56
            x = side * (5.2 - i * .37)
            body.box((x, -2.39, z), (.66, .55, .53), "2f2647", (.18, side * .59, 0))
            lights.box((x - side * .03, -2.12, z + .07), (.49, .025, .37), "70f331", (.18, side * .59, 0))
        for i in range(5):
            x, z = side * (4.85 - i * .61), -7.8 - i * .48
            body.beam((x, -2.78, z), (x + .06, -2.34, z), .18, .14, "39402d")
            body.block((x + .06, -2.27, z), (.18, .20, .18), "c3b8d2", .025)
            body.box((x + .06, -2.47, z + .075), (.15, .065, .025), "92e850")
    rail = [(x, .96, -5.90 + min(3.3, x * x / 55)) for x in range(-20, 21)]
    for i, (a, b) in enumerate(zip(rail, rail[1:])):
        body.beam(a, b, .19, .22, "746088")
        body.beam((a[0], a[1] - .12, a[2]), (b[0], b[1] - .12, b[2]), .20, .15, "252436")
        if i % 2 == 0:
            body.box((a[0], -.25, a[2]), (.16, 2.38, .19), "262336")
            body.box((a[0], -.31, a[2] + .105), (.065, 2.25, .03), "675068")
            lights.beam((a[0] + .2, a[1] - .095, a[2] + .13),
                        (b[0] - .05, b[1] - .095, b[2] + .13), .037, .033, "a2ff5e")
    body.object("Deck and rail", root, material)
    lights.object("Bridge indicators", root, emission)
    return root


def officer(collection, parent, name, point, yaw, material, gesture):
    root = rig(collection, name, point, parent, yaw)
    body, head = Mesh(), Mesh()
    plate, edge, dark, lime, cape = "3d3a53", "57516a", "222136", "9bf33b", "194022"
    body.box((0, 1.39, 0), (.76, .40, .44), dark)
    body.add([(-.62, 2.38, -.25), (.62, 2.38, -.25), (.43, 1.51, -.23), (-.43, 1.51, -.23),
              (-.59, 2.35, .27), (.59, 2.35, .27), (.41, 1.5, .24), (-.41, 1.5, .24)],
             [face[::-1] for face in FACES], plate)
    body.box((0, 1.58, .235), (.78, .14, .09), lime)
    for side in (-1, 1):
        x = side * .25
        body.beam((x, 1.44, 0), (x * 1.19, .73, .065), .39, .38, plate)
        body.beam((x * 1.19, .76, .065), (x * 1.39, .20, -.045), .32, .33, dark)
        body.box((x * 1.39, .14, .1), (.34, .24, .60), plate)
        body.box((x * 1.19, .78, .24), (.28, .25, .13), edge)
        shoulder = (side * .59, 2.31, 0)
        elbow = (side * .79, 1.77, .19)
        hand = (side * .73, 1.63 if gesture and side == -1 else 1.41, .81 if gesture else .55)
        body.orb(shoulder, (.36, .32, .39), plate)
        body.box((side * .66, 2.40, .27), (.47, .11, .18), lime, (0, 0, side * -.20))
        body.beam(shoulder, elbow, .32, .32, dark)
        body.beam(elbow, hand, .27, .27, edge)
        body.orb(hand, (.15, .17, .19), dark)
        body.beam((side * .34, 2.16, .277), (.12 * side, 1.90, .29), .09, .035, lime)
    body.add([(-.53, 2.35, -.24), (0, 2.36, -.30), (.53, 2.35, -.24),
              (-.94, .24, -.56), (0, .38, -.78), (.91, .20, -.59),
              (-.32, 1.91, -.47), (.32, 1.91, -.47)],
             [(0, 3, 6), (0, 6, 1), (6, 3, 4), (6, 4, 7), (1, 6, 7), (7, 4, 5), (7, 5, 2), (1, 7, 2)], cape)
    body.beam((0, 2.1, -.511), (-.19, 1.78, -.544), .077, .03, lime)
    body.beam((0, 2.1, -.511), (.19, 1.78, -.544), .077, .03, lime)
    body.box((0, 2.41, 0), (.31, .24, .30), dark)
    body.object(name + " armor", root, material)
    pivot = rig(collection, name + "Head", (0, 2.49, .035), root)
    head.block((0, .36, .045), (.65, .82, .59), "ddc0c4", .075)
    head.block((0, .64, -.065), (.74, .38, .67), "e0d8f5", .065)
    head.block((-.29, .30, -.12), (.16, .68, .43), "d2c6ea", .035)
    head.block((.29, .34, -.12), (.14, .54, .40), "d2c6ea", .03)
    head.add([(-.34, .56, -.16), (.34, .56, -.16), (.20, .44, -.43), (-.13, -.82, -.54),
              (-.35, .04, -.31)], [(1, 0, 2), (0, 4, 2), (4, 3, 2), (3, 4, 1), (4, 0, 1)], "b8add5")
    head.block((0, .33, .36), (.13, .16, .16), "e2c4c6", .025)
    for side in (-1, 1):
        head.box((side * .13, .38, .343), (.12, .045, .035), "7bc848")
    head.object(name + " face and hair", pivot, material)


def ships(collection, armor, panels, emission):
    capital = rig(collection, "Capital", (-6, 3.2, -7.6))
    fighter = rig(collection, "Fighter", (6, 2.1, -6))
    hull, greeble, lights = Mesh(), Mesh(), Mesh()
    hull.add([(-2.3, .26, -.66), (-2.3, .26, .66), (1.27, .19, .45), (2.45, .02, 0),
              (1.27, .19, -.45), (-2.03, -.39, -.42), (-2.03, -.39, .42), (1.28, -.21, 0)],
             [(1, 2, 3, 4, 0), (5, 6, 1, 0), (6, 7, 2, 1), (7, 3, 2), (7, 4, 3), (7, 5, 0, 4),
              (7, 6, 5)], "69627e")
    hull.box((-1.02, .35, 0), (2.24, .30, .91), "474061")
    hull.box((-1.40, .60, -.10), (.72, .32, .53), "494261")
    hull.box((-.17, .51, -.05), (.72, .20, .40), "5b5275")
    hull.box((-1.13, -.31, .45), (1.62, .18, .36), "37324b", (0, -.07, 0))
    hull.box((-1.13, -.31, -.45), (1.62, .18, .36), "37324b", (0, .07, 0))
    for i, x in enumerate((-1.70, -1.35, -.98, -.37, .61)):
        greeble.box((x, .68 - i * .03, -.06), (.08, .59 - i * .075, .09), "676071")
        greeble.box((x + .07, -.43, .03), (.15, .39 if i < 3 else .17, .33), "23213b")
        for side in (-1, 1):
            lights.box((x, .30 + (.34 if i < 3 else .20), side * (.19 if i < 3 else .145)),
                       (.072, .068, .046), "b4ff72")
            lights.box((x, -.09, side * (.64 - (x + 1.7) * .146)), (.18, .038, .038), "7ff252")
    for side in (-1, 1):
        lights.box((-2.32, .02, side * .36), (.045, .17, .20), "afff6a")
    hull.object("Capital hull plating", capital, panels, uv=True)
    greeble.object("Capital superstructure", capital, armor)
    lights.object("Capital running lights", capital, emission)
    hull, lights = Mesh(), Mesh()
    hull.add([(-.7, .02, -.42), (-.67, .06, 0), (-.7, .02, .42),
              (.32, .07, .19), (.94, .01, 0), (.32, .07, -.19), (-.54, -.14, 0)],
             [(1, 5, 0), (1, 3, 4, 5), (2, 3, 1), (6, 4, 3, 2), (6, 0, 5, 4), (6, 2, 0)], "958bab")
    hull.orb((-.08, .095, 0), (.33, .15, .15), "414358")
    lights.box((-.61, -.015, 0), (.15, .07, .17), "bcff7a")
    hull.object("Fighter hull", fighter, armor)
    lights.object("Fighter engine", fighter, emission)


bm = bmesh.new()
bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1)
bm.verts.index_update()
ICO_VERTICES = [tuple(vertex.co) for vertex in bm.verts]
ICO_FACES = [tuple(vertex.index for vertex in face.verts) for face in bm.faces]
bm.free()

ASSETS.mkdir(parents=True, exist_ok=True)
ART.mkdir(exist_ok=True)
scene = bpy.data.scenes.new("Plutonian Tactics – Lower Bridge")
bpy.context.window.scene = scene
collection = scene.collection
armor = paint("Painted armor")
emission = paint("Lime indicators", emission=.8)
panels = paint("Textured hull panels", texture=hull_texture())
deck = bridge(collection, armor, emission)
officer(collection, deck, "OfficerLeft", (-3.48, -1.49, 1.60), math.radians(117), armor, False)
officer(collection, deck, "OfficerRight", (3.53, -1.49, 1.14), math.radians(-62), armor, True)
ships(collection, armor, panels, emission)
with bpy.context.temp_override(scene=scene):
    bpy.ops.export_scene.gltf(filepath=str(ASSETS / "lower-bridge.glb"), export_format="GLB",
                              use_active_scene=True, export_animations=False, export_vertex_color="ACTIVE")
bpy.ops.wm.save_as_mainfile(filepath=str(ART / "lower-bridge.blend"), copy=True, compress=True)
