"""Build the approved scout jeep in Blender; export static game buffers and editable source.

Run with Blender --background --python scripts/build-scout-jeep.py, or via MCP.
Game coordinates: +Z forward, +Y up, origin at ground. Turret buffers are local
to TRUCK.turret; crew are supplied by the existing live soldier renderer.
Creates a separate scene and leaves existing scenes untouched.
"""
import bpy
import json
import math
from pathlib import Path
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'art' / 'robotic-scout-jeep'
ASSETS = ROOT / 'src' / 'assets'
ART.mkdir(parents=True, exist_ok=True)
ASSETS.mkdir(exist_ok=True)
scene = bpy.data.scenes.new('Robotic Scout Jeep')
bpy.context.window.scene = scene
scene.unit_settings.system = 'METRIC'
scene.world = bpy.data.worlds.new('Scout studio')
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs['Color'].default_value = (.15, .11, .18, 1)
scene.world.node_tree.nodes['Background'].inputs['Strength'].default_value = .6

def linear(h):
    rgb = [int(h[i:i+2], 16)/255 for i in (1, 3, 5)]
    return tuple(c/12.92 if c <= .04045 else ((c+.055)/1.055)**2.4 for c in rgb)

def mat(name, color, glow=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*linear(color), 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = m.diffuse_color
    p.inputs['Roughness'].default_value = .82
    if glow:
        p.inputs['Emission Color'].default_value = m.diffuse_color
        p.inputs['Emission Strength'].default_value = glow
    return m

plum = mat('Armor | charcoal plum', '#51394c')
edge = mat('Armor | upper facets', '#78566d')
dark = mat('Chassis | dark underside', '#28232b')
rubber = mat('Tires | charcoal rubber', '#302a30')
hub = mat('Hubs | inset plum', '#594452')
tan = mat('Bumper | warm alloy', '#bd927d')
lime = mat('Lights | lime', '#c6ef08', .7)
amber = mat('Windshield | amber', '#f5ae24')
seat = mat('Seats | charcoal', '#28252e')
ivory = mat('Faction | ivory', '#f1dfcf')
parts = {'chassis': [], 'turret': []}
group = 'chassis'

def point(p):
    return Vector((p[0], -p[2], p[1]))

def finish(o, name, material):
    o.name = name
    o.data.materials.append(material)
    parts[group].append(o)
    return o

def box(name, size, loc, material, bevel=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=point(loc))
    o = bpy.context.object
    o.scale = (size[0], size[2], size[1])
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        mod = o.modifiers.new('Single plane armor chamfers', 'BEVEL')
        mod.width = bevel
        mod.segments = 1
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return finish(o, name, material)

def beam(name, a, b, width, depth, material):
    av, bv = point(a), point(b)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(av+bv)/2)
    o = bpy.context.object
    o.scale = (width, depth, (bv-av).length)
    o.rotation_euler = (bv-av).to_track_quat('Z', 'Y').to_euler()
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(o, name, material)

def profile(name, width, yz, material, x=0, sweep=0):
    # A narrow center face and swept side facets, viewed from above, rather than
    # a single rectangular slab. Each side retreats toward the cabin (-Z).
    sections = [(-width/2, -sweep), (-.16, 0), (.16, 0), (width/2, -sweep)] if sweep else [(-width/2, 0), (width/2, 0)]
    verts = [point((x+dx, y, z+retreat)) for dx,retreat in sections for y,z in yz]
    n = len(yz)
    last = (len(sections)-1)*n
    faces = [tuple(range(n-1,-1,-1)), tuple(range(last,last+n))]
    faces += [(k*n+i,k*n+(i+1)%n,(k+1)*n+(i+1)%n,(k+1)*n+i)
              for k in range(len(sections)-1) for i in range(n)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    o = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    o.select_set(False)
    return finish(o, name, material)

def cylinder(name, radius, depth, loc, material, axis='X', bevel=0):
    rotation = (0, math.pi/2, 0) if axis == 'X' else (math.pi/2, 0, 0) if axis == 'Z' else (0,0,0)
    bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=radius, depth=depth,
                                      location=point(loc), rotation=rotation)
    o = bpy.context.object
    if bevel:
        mod = o.modifiers.new('Octagonal shoulder', 'BEVEL')
        mod.width = bevel
        mod.segments = 1
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return finish(o, name, material)

# Compact open scout hull, kept within the existing collision footprint.
profile('Faceted underbody', .75, [(.23,-.65),(.23,.55),(.36,.79),(.48,.62),(.45,-.72)], dark)
box('Cabin floor', (.79,.09,1.2), (0,.39,-.05), plum, .025)
profile('Swept wedge hood', .78, [(.44,.41),(.49,.85),(.61,.79),(.69,.42)], plum, sweep=.12)
profile('Swept hood upper facet', .66, [(.61,.80),(.66,.67),(.70,.43),(.675,.41)], edge, sweep=.10)
profile('Rear armored deck', .84, [(.41,-.79),(.57,-.84),(.72,-.72),(.73,-.45),(.53,-.37)], plum)
box('Rear deck top', (.72,.07,.29), (0,.72,-.59), edge, .025)
for s in (-1,1):
    x=s*.397
    profile(f'Open cabin sill {s}', .055, [(.40,-.4),(.40,.4),(.49,.4),(.48,.14),(.46,-.10),(.57,-.39)], edge, x)
    profile(f'Rear shoulder {s}', .095, [(.48,-.77),(.71,-.72),(.71,-.46),(.49,-.29)], edge, s*.415)
    # Lime angled stripe on the outer shoulder, rather than a door closing the cabin.
    profile(f'Shoulder stripe {s}', .008, [(.51,-.65),(.51,-.58),(.67,-.47),(.67,-.54)], lime, s*.466)
    light_housing = box(f'Headlight housing {s}', (.105,.10,.05), (s*.3,.60,.745), dark, .012)
    light_face = box(f'Headlight {s}', (.066,.042,.012), (s*.3,.60,.775), lime)
    for light in (light_housing, light_face):
        light.rotation_euler.z = s * math.atan2(.12, .39-.16)
    profile(f'Front bumper wing {s}', .18, [(.38,.75),(.43,.88),(.55,.78),(.56,.63)], tan, s*.31)
    # Bumper wings follow the swept nose instead of spanning a straight bar.
    wing = parts[group][-1]
    for vertex in wing.data.vertices:
        vertex.co.y += (abs(vertex.co.x)-.16)*(.12/(.39-.16)) - .03
    box(f'Rear running light {s}', (.16,.025,.012), (s*.24,.62,-.832), lime)
    # Both axles run along X. Sidewall planes are parallel, with no steering or camber.
    for z in (-.54,.53):
        cylinder(f'Tire {s} {z}', .245,.175,(s*.43,.245,z),rubber,bevel=.025)
        cylinder(f'Outer hub {s} {z}', .112,.012,(s*.523,.245,z),hub,bevel=.008)
        box(f'Hub lime strip {s} {z}', (.008,.025,.09), (s*.533,.245,z), lime)
        # Three slim panels only: two sloped shoulders and one flat crown.
        # Omit the short end panels; tuck the outer lip toward the body.
        angles = [math.radians(a) for a in (22.5,67.5,112.5,157.5)]
        outer = [(.245+.33*math.sin(a),z+.33*math.cos(a)) for a in angles]
        inner = [(.245+.29*math.sin(a),z+.29*math.cos(a)) for a in reversed(angles)]
        arch = profile(f'Angled wheel well {s} {z}',.14,outer+inner,plum,s*.44)
        arch.data.materials.append(edge)
        arch.data.materials.append(dark)
        # Chamfered upper armor catches light; the inside reads as a dark recess.
        for polygon in arch.data.polygons:
            polygon.material_index = 1 if polygon.normal.z > .2 else 2 if polygon.normal.z < -.2 else 0
    # Front seats are open to the live driver/passenger bodies.
    box(f'Seat cushion {s}', (.24,.055,.25), (s*.24,.41,.19), seat, .014)
    box(f'Seat back {s}', (.245,.26,.065), (s*.24,.55,.065), seat, .02)
    # Windshield uprights only: the cabin is completely open above the crew.
    beam(f'Windshield outer frame {s}', (s*.35,.68,.319), (s*.35,.875,.168), .03,.03,edge)

# Solid amber windshield: deliberately low-poly, no transparency sorting per instance.
profile('Swept amber windshield', .70, [(.695,.424),(.86,.281),(.86,.269),(.695,.412)], amber, sweep=.105)
for y,z in ((.695,.424),(.87,.273)):
    beam('Windshield center rail',(-.16,y,z),(.16,y,z),.025,.025,edge)
    for s in (-1,1):
        beam(f'Windshield swept rail {s}',(s*.16,y,z),(s*.35,y,z-.105),.025,.025,edge)
box('Front grille', (.27,.075,.02), (0,.54,.845), dark,.01)
box('Front lime grille slit', (.20,.021,.012), (0,.55,.859), lime)
box('Gunner seat cushion', (.25,.05,.25), (0,.57,-.46), seat,.015)
box('Gunner seat back', (.25,.24,.06), (0,.70,-.59), seat,.015)
cylinder('Turret pedestal', .07,.28,(0,.75,-.30), dark,axis='Y')
beam('Steering column', (-.25,.49,.30),(-.25,.64,.35),.025,.025,dark)
cylinder('Steering wheel', .068,.015,(-.25,.64,.35),seat,axis='Z')
box('Antenna base', (.075,.045,.065), (.32,.765,-.65), dark,.01)
beam('Antenna lower', (.32,.78,-.65),(.33,1.10,-.69), .009,.009,dark)
beam('Antenna whip', (.33,1.10,-.69),(.35,1.48,-.81), .006,.006,dark)
box('Antenna lime tip', (.018,.027,.018),(.35,1.48,-.81),lime)

# Independent turret, local to the unchanged simulation pivot (0,.97,-.30).
group = 'turret'
box('Laser receiver', (.20,.14,.29), (0,-.015,.04), plum,.025)
box('Laser top facet', (.19,.025,.27), (0,.063,.04),edge,.008)
box('Laser barrel', (.115,.11,.38), (0,0,.32), dark,.012)
box('Laser muzzle', (.16,.14,.10), (0,0,.53), plum,.012)
box('Muzzle dark inset', (.108,.085,.012), (0,0,.585),dark)
for s in (-1,1):
    box(f'Laser side energy {s}', (.008,.025,.32), (s*.063,.01,.30),lime)
cylinder('Laser pivot cap',.073,.018,(.116,-.02,-.015),tan)

def export_buffers(objects):
    positions, normals, colors = [], [], []
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in objects:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        normal_matrix = obj.matrix_world.to_3x3().inverted().transposed()
        for tri in mesh.loop_triangles:
            material = mesh.materials[tri.material_index]
            color = material.diffuse_color[:3]
            normal = (normal_matrix @ tri.normal).normalized()
            for i in tri.vertices:
                v = obj.matrix_world @ mesh.vertices[i].co
                positions.extend(round(c,6) for c in (v.x,v.z,-v.y))
                normals.extend(round(c,6) for c in (normal.x,normal.z,-normal.y))
                colors.extend(round(c,6) for c in color)
        evaluated.to_mesh_clear()
    return {'position':positions,'normal':normals,'color':colors}

bpy.context.view_layer.update()
buffers = {key:export_buffers(objects) for key,objects in parts.items()}
(ASSETS/'scout-jeep.json').write_bytes((json.dumps(buffers,separators=(',',':'))+'\n').encode('utf-8'))

# GLB is a portable companion; live instancing uses the same Blender-exported buffers.
bpy.ops.object.select_all(action='DESELECT')
for obj in parts['chassis']:
    obj.select_set(True)
for obj in parts['turret']:
    obj.location += point((0,.97,-.30))
    obj.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(ASSETS/'scout-jeep.glb'),export_format='GLB',use_selection=True)

# Editable presentation crew. Created AFTER the game exports so live riders are
# never baked into the chassis or duplicated when the game boards its own crew.
crew_collection = bpy.data.collections.new('Presentation crew | three Plutonians')
scene.collection.children.link(crew_collection)
parts['crew'] = []
group = 'crew'
crew_black = mat('Crew | canonical charcoal', '#20242b')
crew_visor = mat('Crew | Plutonian lime visor', '#75ff32', .7)

def crew_member(role, x, base, z):
    # Same .29 radius / 1.12 height capsule as makeSoldierBody, at seated .56 scale.
    scale = .56
    radius = .29*scale
    length = (1.12-2*.29)*scale
    rings = [(0,0), (radius*(1-math.sqrt(.5)),radius*math.sqrt(.5)),
             (radius,radius), (radius+length,radius),
             (radius+length+radius*math.sqrt(.5),radius*math.sqrt(.5)),
             (2*radius+length,0)]
    verts = [point((x+r*math.sin(k*math.tau/6),base+y,z+r*math.cos(k*math.tau/6)))
             for y,r in rings for k in range(6)]
    faces = [(j*6+k,j*6+(k+1)%6,(j+1)*6+(k+1)%6,(j+1)*6+k)
             for j in range(len(rings)-1) for k in range(6)]
    mesh = bpy.data.meshes.new(f'{role} capsule')
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    body = bpy.data.objects.new(f'Crew | {role} | capsule', mesh)
    scene.collection.objects.link(body)
    finish(body, body.name, crew_black)
    box(f'Crew | {role} | lime visor', (.18,.024,.018),
        (x,base+.88*scale,z+radius-.004),crew_visor)
    for side in (-1,1):
        box(f'Crew | {role} | boot {side}',(.075,.048,.11),
            (x+side*.075,base+.025,z+.04),crew_black)

# Match the actual renderer's seat positions and compact seated offsets.
crew_member('Driver',-.25,.29+.10,.31-.26)
crew_member('Passenger',.25,.36-.07+.10,.26-.26)
crew_member('Gunner',0,.48+.13,-.43)
for obj in parts['crew']:
    for collection in list(obj.users_collection):
        collection.objects.unlink(obj)
    crew_collection.objects.link(obj)
bpy.ops.object.select_all(action='DESELECT')
for obj in parts['chassis']+parts['turret']+parts['crew']:
    obj.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(ART/'scout-jeep-crewed.glb'),export_format='GLB',use_selection=True)

# Studio preview is excluded from exports. Preserve a clean editable source scene.
floor = mat('Studio floor', '#9c6387')
box('Preview floor', (200,.03,200),(0,-.035,0),floor)
parts['crew'].pop()  # floor is not model geometry
bpy.ops.object.camera_add(location=(2.8,-3.7,2.1))
camera = bpy.context.object
camera.name = 'Scout preview camera'
target = point((0,.65,0))
camera.rotation_euler = (target-camera.location).to_track_quat('-Z','Y').to_euler()
camera.data.type = 'ORTHO'
camera.data.ortho_scale = 2.55
scene.camera = camera
for name, loc, power, size in [('Key',(2,-3,5),480,4),('Rim',(-3,2,3),650,3)]:
    bpy.ops.object.light_add(type='AREA', location=loc)
    light=bpy.context.object
    light.name=name
    light.data.energy=power
    light.data.shape='DISK'
    light.data.size=size
    light.rotation_euler=(target-light.location).to_track_quat('-Z','Y').to_euler()
scene.render.engine='CYCLES'
scene.cycles.samples=24
scene.render.resolution_x=1000
scene.render.resolution_y=800
scene.render.resolution_percentage=100
scene.view_settings.view_transform='Standard'
scene.render.filepath=str(ART/'scout-jeep-preview.png')
bpy.ops.wm.save_as_mainfile(filepath=str(ART/'scout-jeep.blend'))
bpy.ops.render.render(write_still=True, scene=scene.name)
print(json.dumps({'triangles':{k:len(v['position'])//9 for k,v in buffers.items()},'blend':str(ART/'scout-jeep.blend')}))
