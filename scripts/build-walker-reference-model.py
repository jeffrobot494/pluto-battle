"""Author the concept walker in an isolated Blender process; export shared game parts."""
import bpy, bmesh, json, math
from pathlib import Path
from mathutils import Vector, Matrix

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'art/walker-reference-v2'
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
library = bpy.data.collections.new('Shared runtime parts')
bpy.context.scene.collection.children.link(library)
families = {name: [] for name in ['Hull', 'Foot', 'UpperLeg', 'LowerLeg', 'Gun', 'Glass', 'Markings']}
materials = {}
def xyz(p): return (p[0], -p[2], p[1])
def material(hexcolor):
    if hexcolor not in materials:
        rgb = [int(hexcolor[i:i+2],16)/255 for i in (1,3,5)]
        rgb = [v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4 for v in rgb]
        m = bpy.data.materials.new(hexcolor)
        m.diffuse_color = (*rgb,1)
        m.use_nodes = True
        m.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = (*rgb,1)
        m.node_tree.nodes.get('Principled BSDF').inputs['Roughness'].default_value = .78
        materials[hexcolor] = m
    return materials[hexcolor]
def register(obj, family, color):
    for c in list(obj.users_collection): c.objects.unlink(obj)
    library.objects.link(obj)
    obj.data.materials.append(material(color))
    families[family].append(obj)
    return obj
def mesh(name, verts, faces, family, color):
    data=bpy.data.meshes.new(name)
    data.from_pydata([xyz(p) for p in verts], [], faces)
    bm=bmesh.new(); bm.from_mesh(data); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(data); bm.free()
    obj=bpy.data.objects.new(name,data); library.objects.link(obj)
    obj.data.materials.append(material(color)); families[family].append(obj)
    if len(faces) == 1:
        skin=obj.modifiers.new('Thin panel thickness','SOLIDIFY');skin.thickness=.008
    return obj
def box(name, dims, pos, family, color, bevel=.035):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz(pos))
    o=bpy.context.object; o.name=name; o.dimensions=(dims[0],dims[2],dims[1])
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if bevel:
        mod=o.modifiers.new('Armor chamfer','BEVEL');mod.width=bevel;mod.segments=1
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return register(o,family,color)
def hinge(name,radius,width,pos,family,color):
    bpy.ops.mesh.primitive_cylinder_add(vertices=10,radius=radius,depth=width,location=xyz(pos),rotation=(0,math.pi/2,0))
    return register(bpy.context.object,family,color)
def rings(name, sections, family, color, canopy=False):
    verts=[]
    for z,w,lo,hi,b in sections:
        verts += [(x,y,z) for x,y in [(-w+b,lo),(w-b,lo),(w,lo+b),(w,hi-b),(w-b,hi),(-w+b,hi),(-w,hi-b),(-w,lo+b)]]
    faces=[tuple(range(7,-1,-1))]
    for j in range(len(sections)-1):
        for i in range(8):
            if canopy and j==len(sections)-2 and i==4: continue
            faces.append((j*8+i,j*8+(i+1)%8,(j+1)*8+(i+1)%8,(j+1)*8+i))
    faces.append(tuple(range((len(sections)-1)*8,len(sections)*8)))
    return mesh(name,verts,faces,family,color)

# Three distinct masses: raised central cockpit and two lower flank housings.
rings('Raised center cockpit',[(-1.2,.57,1.64,2.72,.13),(-.88,.73,1.53,3.04,.13),(.15,.73,1.65,3.18,.13),(1.16,.62,1.88,2.28,.12)],'Hull','#51454f',True)
box('Roof spine',(1.25,.12,.90),(0,3.12,-.34),'Hull','#665864',.065)
box('Lower belly',(1.25,.35,1.25),(0,1.61,-.17),'Hull','#302a30',.10)
box('Front nose',(1.08,.34,.20),(0,2.06,1.15),'Hull','#453b45',.065)
box('Windscreen sill',(1.08,.085,.10),(0,2.30,1.19),'Hull','#776772',.025)
box('Windscreen brow',(1.26,.085,.10),(0,3.18,.17),'Hull','#8a7880',.02)
mesh('Golden canopy',[(-.50,2.32,1.205),(.50,2.32,1.205),(.60,3.155,.19),(-.60,3.155,.19)],[(0,1,2,3)],'Glass','#d4b852')
for side in [-1,1]:
    flank=rings('Left lower armor housing' if side < 0 else 'Right lower armor housing',[
        (-1.10,.23,1.73,2.48,.09),(-.76,.34,1.59,2.74,.10),(.12,.34,1.69,2.70,.10),(.94,.24,1.91,2.28,.08)],'Hull','#5c4d58')
    flank.location.x=side*1.12
    # Narrow dark seams separate the lower housings from the central cockpit.
    box('Recessed flank attachment',(.18,.34,1.46),(side*.77,1.89,-.17),'Hull','#28262b',.035)
    # Slanted cheek panels remain outside the glass, preserving one continuous window.
    mesh('Canopy cheek',[(side*.50,2.30,1.20),(side*.60,3.16,.18),(side*.735,3.05,.16),(side*.625,2.16,1.17)],[(0,1,2,3)],'Hull','#6b5a65')
    # Side stripe and insignia lie on the broad outer side face.
    x=side*1.465
    mesh('Lime flank stripe',[(x,1.94,-.56),(x,1.97,-.30),(x,2.58,.08),(x,2.62,-.18)],[(0,1,2,3)],'Hull','#b4c637')
    for dz in [-1,1]:
        mesh('Pale flank chevron',[(side*1.43,2.22,.41),(side*1.43,2.36,.41+dz*.12),(side*1.43,2.20,.41+dz*.12),(side*1.43,2.09,.41)],[(0,1,2,3)],'Hull','#e0d5bc')
    pod=box('Shoulder vent pod',(.64,.64,.60),(side*1.16,2.60,-.68),'Hull','#51454f',.12)
    box('Vent recess',(.42,.40,.055),(side*1.16,2.60,-.348),'Hull','#212226',.06)
    for row in range(3):
        box('Three lime vent slots',(.34,.065,.025),(side*1.16,2.47+row*.125,-.312),'Hull','#c6d64c',.015)
    # Dark capsule operators sit behind the canopy, with narrow faction-colored slits.
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8,ring_count=4,radius=1,location=xyz((side*.30,2.64,.38)))
    o=bpy.context.object;o.scale=(.15,.15,.20);register(o,'Hull','#25292a')
    box('Operator torso',(.28,.22,.22),(side*.30,2.43,.35),'Hull','#292c2a',.055)
    box('Operator visor',(.20,.045,.025),(side*.30,2.66,.533),'Markings','#ffffff',.005)
box('Rear faction armor',(.87,.92,.16),(0,2.43,-1.175),'Hull','#a8b738',.08)
for side in [-1,1]:
    mesh('Rear chevron',[(side*.025,2.18,-1.268),(side*.25,2.36,-1.268),(side*.25,2.69,-1.268),(side*.025,2.51,-1.268)],[(0,1,2,3)],'Hull','#e4dec2')

# Massive wedge feet: low soles, forward armored toes, exposed ankle saddle.
rings('Wedge boot',[(-.56,.34,.035,.24,.08),(-.30,.44,.025,.41,.08),(.43,.45,.025,.33,.07),(.66,.37,.025,.18,.05)],'Foot','#51464f')
box('Boot sole',(.83,.075,1.12),(0,.045,.06),'Foot','#2b282e',.025)
box('Toe lime stripe',(.30,.085,.025),(0,.235,.552),'Foot','#c4d34c',.01)
hinge('Ankle axle',.245,.54,(0,.33,-.07),'Foot','#7b665c')

# Unit links run along local +Y, with wide ten-sided hip and knee pivots.
for fam,shade,width in [('UpperLeg','#8c7566',.48),('LowerLeg','#9b8270',.52)]:
    box('Dark link core',(width*.83,.93,.34),(0,0,0),fam,'#332e33',.045)
    box('Heavy outer armor',(width,.75,.40),(0,0,.035),fam,shade,.085)
    box('Piston rail',(.095,.70,.10),(.23,-.03,-.22),fam,'#43383c',.02)
    hinge('Hip hinge' if fam=='UpperLeg' else 'Knee hinge',.34 if fam=='UpperLeg' else .29,.60,(0,.50,0),fam,shade)
    hinge('Joint cap',.245 if fam=='UpperLeg' else .215,.635,(0,.50,0),fam,'#a18a77')
    hinge('Inset axle',.11,.646,(0,.50,0),fam,'#806b5f')

box('Cannon cradle',(.66,.53,.48),(0,0,.08),'Gun','#88715f',.10)
box('Pulse cannon shroud',(.53,.39,.90),(0,0,.61),'Gun','#5c4e59',.065)
box('Muzzle collar',(.56,.42,.16),(0,0,1.01),'Gun','#75616b',.045)
box('Muzzle aperture',(.28,.24,.018),(0,0,1.10),'Gun','#161b1d',.035)
for side in [-1,1]:
    box('Cannon side light',(.022,.09,.51),(side*.271,.035,.66),'Gun','#d2de55',.006)
box('Pulse top strip',(.27,.025,.43),(0,.202,.64),'Gun','#bdce4d',.006)

# Both cannons belong to one shared turret part and rotate together at runtime.
for source in list(families['Gun']):
    source.location.x -= .58
    twin = source.copy(); twin.data = source.data
    twin.name = source.name + ' - paired cannon'
    twin.location.x += 1.16
    library.objects.link(twin); families['Gun'].append(twin)
box('Shared twin cannon yoke',(1.50,.20,.32),(0,.05,-.10),'Gun','#594b52',.045)

# Stretch the entire torso front-to-back without changing its height or leg stance.
torso_stretch = Matrix.Diagonal((1, 1.30, 1, 1))
for family in ['Hull', 'Glass', 'Markings']:
    for obj in families[family]: obj.matrix_world = torso_stretch @ obj.matrix_world
bpy.context.view_layer.update()

# Runtime data is evaluated from these exact Blender meshes, retaining flat facets.
deps=bpy.context.evaluated_depsgraph_get()
payload={}
for family,objects in families.items():
    values={k:[] for k in ['position','normal','color']}
    for obj in objects:
        ev=obj.evaluated_get(deps); data=ev.to_mesh(); data.calc_loop_triangles()
        normal_matrix=obj.matrix_world.to_3x3().inverted().transposed()
        for tri in data.loop_triangles:
            normal=(normal_matrix @ tri.normal).normalized()
            color=obj.data.materials[0].diffuse_color[:3]
            for vi in tri.vertices:
                p=obj.matrix_world @ data.vertices[vi].co
                values['position'].extend([round(p.x,5),round(p.z,5),round(-p.y,5)])
                values['normal'].extend([round(normal.x,5),round(normal.z,5),round(-normal.y,5)])
                values['color'].extend([round(c,5) for c in color])
        ev.to_mesh_clear()
    payload[family]=values
(ROOT/'src/assets').mkdir(exist_ok=True)
(ROOT/'src/assets/walker-concept-parts.json').write_text(json.dumps(payload,separators=(',',':')))

# A separate assembled asset is saved for editing and interchange.
assembled=bpy.data.collections.new('Walker - assembled rest pose')
bpy.context.scene.collection.children.link(assembled)
def copies(family, transform=Matrix.Identity(4)):
    for source in families[family]:
        obj=source.copy();obj.data=source.data;assembled.objects.link(obj)
        obj.matrix_world=transform @ source.matrix_world
for family in ['Hull','Glass','Markings']: copies(family)
copies('Gun',Matrix.Translation(xyz((0,1.78,1.3))))
for side in [-1,1]:
    foot=Vector(xyz((side*1.07,0,0)))
    ankle=Vector(xyz((side*1.07,.33,0)))
    hip=Vector(xyz((side*1.07,1.70,-.38)))
    knee=Vector(xyz((side*1.07,.94,-.86)))
    copies('Foot',Matrix.Translation(foot))
    for family,a,b in [('UpperLeg',knee,hip),('LowerLeg',ankle,knee)]:
        delta=b-a; transform=Matrix.Translation((a+b)/2) @ delta.to_track_quat('Z','Y').to_matrix().to_4x4() @ Matrix.Diagonal((1,1,delta.length,1))
        copies(family,transform)
library.hide_render=True;library.hide_viewport=True
refs=bpy.data.collections.new('Three design references');bpy.context.scene.collection.children.link(refs)
for i,path in enumerate(sorted(OUT.glob('0*.png'))):
    image=bpy.data.images.load(str(path));image.pack()
    obj=bpy.data.objects.new(path.stem,None);obj.empty_display_type='IMAGE';obj.data=image
    obj.empty_display_size=4;obj.location=(6,i*4,2);obj.hide_render=True;refs.objects.link(obj)
refs.hide_viewport=True
bpy.ops.object.select_all(action='DESELECT')
for obj in assembled.objects: obj.select_set(True)
bpy.context.view_layer.objects.active=next(iter(assembled.objects))
bpy.ops.export_scene.gltf(filepath=str(OUT/'walker-concept.glb'),use_selection=True,export_animations=False)
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'walker-concept.blend'))
print('Walker asset saved: 3 references, 7 shared runtime parts, Blender and GLB.')
