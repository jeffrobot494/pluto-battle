import bpy,json,math,os
from mathutils import Vector
D=r'C:/Users/jeffr/Documents/my-games/mobile-games/pluto-battle/art/octopus-mothership-3d'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=D+'/octopus-mothership.glb')
meshes=[o for o in bpy.context.scene.objects if o.type=='MESH']
report={'objects':[],'materials':[]}
for o in meshes:
 o.data.calc_loop_triangles()
 report['objects'].append({'name':o.name,'vertices':len(o.data.vertices),'triangles':len(o.data.loop_triangles),'dimensions':list(o.dimensions)})
for m in bpy.data.materials:
 report['materials'].append({'name':m.name,'nodes':[{'type':n.type,'name':n.name,'image':n.image.name if n.type=='TEX_IMAGE' and n.image else None} for n in m.node_tree.nodes] if m.use_nodes else []})
report['images']=[{'name':im.name,'size':list(im.size)} for im in bpy.data.images]
report['skins']=len([o for o in bpy.context.scene.objects if o.type=='ARMATURE'])
pts=[o.matrix_world@Vector(c) for o in meshes for c in o.bound_box]
lo=Vector([min(p[i] for p in pts) for i in range(3)]);hi=Vector([max(p[i] for p in pts) for i in range(3)]);center=(lo+hi)/2;size=max(hi-lo)
report['bounds']={'min':list(lo),'max':list(hi)}
open(D+'/verification.json','w').write(json.dumps(report,indent=2))
scene=bpy.context.scene
scene.render.engine='CYCLES';scene.cycles.samples=16
scene.render.resolution_x=700;scene.render.resolution_y=700;scene.render.resolution_percentage=100
scene.world=bpy.data.worlds.new('InspectionWorld');scene.world.use_nodes=True;scene.world.node_tree.nodes.get('Background').inputs[0].default_value=(0.12,0.12,0.12,1);scene.world.node_tree.nodes.get('Background').inputs[1].default_value=.7
for name,pos,power in [('Key',(-3,-4,5),450),('Fill',(4,-1,2),250),('Rim',(1,4,4),500)]:
 data=bpy.data.lights.new(name,'AREA');ob=bpy.data.objects.new(name,data);scene.collection.objects.link(ob);ob.location=center+Vector(pos)*size/3;data.energy=power*size*size;data.shape='DISK';data.size=size*2;ob.rotation_euler=(center-ob.location).to_track_quat('-Z','Y').to_euler()
camData=bpy.data.cameras.new('InspectionCamera');cam=bpy.data.objects.new('InspectionCamera',camData);scene.collection.objects.link(cam);scene.camera=cam;camData.type='ORTHO';camData.ortho_scale=size*1.35
scene.view_settings.view_transform='Standard'
for name,vec in [('front',(0,-4,1.4)),('back',(0,4,1.4)),('left',(-4,0,1.4)),('iso',(3,-4,2))]:
 cam.location=center+Vector(vec)*size;cam.rotation_euler=(center-cam.location).to_track_quat('-Z','Y').to_euler();scene.render.filepath=D+'/preview-'+name+'.png';bpy.ops.render.render(write_still=True)
print('VERIFICATION_COMPLETE')
