import math, sys
DEFS = r'''# ==== ARMS piece (mothership v6): chunky armoured arm segment kit + tips ====
# Segment local frame (same as v5, so pivots/animation are unchanged): hinge at origin on local Y,
# segment hangs along -Z, outward (top of the arm) is +X. L = length, w = width at hinge, w2 = width at the end.
# Root width = v5 root width x 1.7, gentle taper to 0.8 of that at the tip; section is square-ish (depth 0.94 w).
def O(w=1,d=1,c=0.3) = [(-w/2+c,-d/2),(w/2-c,-d/2),(w/2,-d/2+c),(w/2,d/2-c),(w/2-c,d/2),(-w/2+c,d/2),(-w/2,d/2-c),(-w/2,-d/2+c)]
def cb(w=1,d=1,h=1,c=0.3,x=0,y=0,z=0) = extrude2d(O(w,d,c), z, z+h) | bevel("outer_rim", c*0.5) | move(x,y,0)
def wi(w=5,w2=4,t=0.5) = w+(w2-w)*t
# -- segment parts --
# hinge knuckle: pin barrel along Y with end caps and two cheek brackets
def arm_knuckle(w=5) = cyl(w*0.32,w*0.8,segs=8,axis="y") | add(cyl(w*0.2,w*1.04,segs=8,axis="y")) | add(box(w*0.56,w*0.12,w*0.75, at=(0,w*0.44,-w*0.28))) | add(box(w*0.56,w*0.12,w*0.75, at=(0,-w*0.44,-w*0.28)))
# sleeve: one long chamfered box (square-ish section, big chamfers), chamfered shoulder at the hinge, gentle taper
def arm_sleeve(L=9,w=5,w2=4) = loft([(-0.1,O(w*0.74,w*0.7,w*0.2)),(-1.4,O(w,w*0.94,w*0.24)),(-L+1.2,O(w2,w2*0.94,w2*0.24))])
# panel line: shallow groove ring around the sleeve at height z (wz = sleeve width there)
def arm_pline(z=-4,wz=5) = extrude2d(O(wz*1.3,wz*1.3,wz*0.3), z-0.09, z+0.09, holes=[O(wz*0.92,wz*0.86,wz*0.22)])
# cuff: single chunky band at the joint end, with a lower lip
def arm_cuff(z=0,h=1.6,w=5) = cb(w*1.14,w*1.08,h,w*0.24,0,0,z) | add(cb(w*1.0,w*0.94,h+0.5,w*0.22,0,0,z-0.3))
# full segment: knuckle + sleeve with two panel lines, a vertical seam on each side face, one recessed light slot (+X) + end cuff
def arm_seg(L=9,w=5,w2=4) = arm_sleeve(L,w,w2) | add(arm_knuckle(w)) | cut(arm_pline(-1.4-(L-2.6)*0.3,wi(w,w2,0.3))) | cut(arm_pline(-1.4-(L-2.6)*0.72,wi(w,w2,0.72))) | cut(box(w*0.4,0.24,(L-2.6)*0.36, at=(0,wi(w,w2,0.5)*0.47,-1.4-(L-2.6)*0.51))) | cut(box(w*0.4,0.24,(L-2.6)*0.36, at=(0,-wi(w,w2,0.5)*0.47,-1.4-(L-2.6)*0.51))) | cut(box(0.9,wi(w,w2,0.5)*0.16,(L-2.6)*0.3, at=(wi(w,w2,0.5)*0.5,0,-1.4-(L-2.6)*0.51))) | add(arm_cuff(-L+0.1,1.6,w2*1.02))
# -- tips (placed in the last segment's frame; w = that segment's end width) --
# thruster: neck, armoured collar with side blocks, flared octagonal bell (hollow) with a band, inner ring and throat plug
def arm_thruster(L=8,w=3) = cb(w*1.4,w*1.36,2.8,w*0.28,0,0,-L-2.6) | add(cb(w*1.52,w*1.48,0.9,w*0.3,0,0,-L-1.9)) | add(cb(w*1.3,w*1.26,0.6,w*0.26,0,0,-L-3.1)) | add(box(w*0.2,w*0.5,1.6, at=(w*0.78,0,-L-0.9))) | add(box(w*0.2,w*0.5,1.6, at=(-w*0.78,0,-L-0.9))) | add(revolve([(w*0.6,-L-2.9),(w*1.02,-L-2.9-w*0.62),(w*1.1,-L-3.0-w*0.75),(w*0.94,-L-3.0-w*0.75),(w*0.48,-L-3.4)], segs=8) | rot(0,0,22.5)) | add(revolve([(w*0.86,-L-2.9-w*0.4),(w*1.08,-L-2.9-w*0.48),(w*1.08,-L-2.9-w*0.56),(w*0.9,-L-2.9-w*0.52)], segs=8) | rot(0,0,22.5)) | add(pipe(w*0.9,w*0.62,0.45,segs=8) | rot(0,0,22.5) | move(0,0,-L-2.9-w*0.6)) | add(cyl(w*0.52,0.6,segs=8) | rot(0,0,22.5) | move(0,0,-L-3.3)) | add(cone(w*0.28,w*0.1,w*0.42,segs=8) | move(0,0,-L-3.4-w*0.21))
# claw finger (f = scale): knuckle, outward proximal, inward distal, hook tip; built hanging from origin, opening toward +X
def arm_finger(f=1) = cyl(1.1*f,2.5*f,segs=8,axis="y") | add(box(2.2*f,2.4*f,3.2*f, at=(0,0,-1.6*f)) | rot(0,-40,0)) | add(cyl(1.0*f,2.4*f,segs=8,axis="y") | move(2.06*f,0,-2.45*f)) | add(box(2.0*f,2.2*f,2.8*f, at=(0,0,-1.3*f)) | rot(0,30,0) | move(2.06*f,0,-2.45*f)) | add(box(1.6*f,1.9*f,1.8*f, at=(0,0,-0.8*f)) | rot(0,100,0) | move(0.76*f,0,-4.7*f))
# three-fingered claw: wrist block, wide palm plate, three fingers at 120 degrees
def arm_claw(L=7,w=3) = cb(w*1.2,w*1.14,2.2,w*0.24,0,0,-L-1.9) | add(cb(w*1.65,w*1.65,1.3,w*0.4,0,0,-L-3.2)) | add(cb(w*1.0,w*1.0,0.7,w*0.24,0,0,-L-3.8)) | add(arm_finger(w/3.1) | move(w*0.58,0,-L-3.6)) | add(arm_finger(w/3.1) | move(w*0.58,0,-L-3.6) | rot(0,0,120)) | add(arm_finger(w/3.1) | move(w*0.58,0,-L-3.6) | rot(0,0,240))
# twin-cannon turret mount on top (+X) of a segment at distance p below the hinge; built level (barrels along +X, s = scale), pre-rotated by the segment pitch ph
def arm_turret_lvl(s=1) = cb(4*s,4*s,2.8*s,0.9*s,0,0,-1.6*s) | add(cb(5.8*s,5.8*s,0.6*s,1.4*s,0,0,1.0*s)) | add(cb(7.4*s,6.2*s,1.7*s,1.4*s,0.3*s,0,1.5*s)) | add(cb(6.2*s,5*s,1.4*s,1.2*s,-0.2*s,0,3.1*s)) | add(cb(2.6*s,2.4*s,0.6*s,0.6*s,-1.2*s,0,4.4*s)) | add(box(5*s,0.5*s,2.2*s, at=(0,3.2*s,2.6*s))) | add(box(5*s,0.5*s,2.2*s, at=(0,-3.2*s,2.6*s))) | add(box(1.6*s,4.2*s,2.6*s, at=(4.1*s,0,2.7*s))) | add(cyl(0.75*s,10*s,segs=8,axis="x") | move(9.7*s,1.0*s,2.7*s)) | add(cyl(0.75*s,10*s,segs=8,axis="x") | move(9.7*s,-1.0*s,2.7*s)) | add(cyl(0.95*s,1.6*s,segs=8,axis="x") | move(5.6*s,1.0*s,2.7*s)) | add(cyl(0.95*s,1.6*s,segs=8,axis="x") | move(5.6*s,-1.0*s,2.7*s)) | add(box(1.7*s,1.6*s,1.6*s, at=(14.4*s,1.0*s,2.7*s))) | add(box(1.7*s,1.6*s,1.6*s, at=(14.4*s,-1.0*s,2.7*s)))
def arm_turret(p=4,w=7,ph=60) = arm_turret_lvl(w/3.7) | rot(0,ph,0) | move(w*0.5,0,-p)
# cargo clamp under (-X) a segment, stack shifted inward (toward the hinge side) so the arm below clears it: rail and hangers, spreader frame, end jaws with lips, 3x2x2 banded crates; built level, pre-rotated by ph
def arm_crate(x=0,y=0,z=0,s=1) = cb(2.7*s,2.5*s,2.2*s,0.35*s,x,y,z) | add(box(0.35*s,2.65*s,2.35*s, at=(x-0.6*s,y,z+1.1*s))) | add(box(0.35*s,2.65*s,2.35*s, at=(x+0.6*s,y,z+1.1*s)))
def arm_cargo_lvl(s=1) = box(7.5*s,1.4*s,1.0*s, at=(0,0,-0.2*s)) | add(box(0.9*s,0.9*s,2.6*s, at=(-3*s,0,-1.6*s))) | add(box(0.9*s,0.9*s,2.6*s, at=(3*s,0,-1.6*s))) | add(cb(10.4*s,6.2*s,0.7*s,0.8*s,0,0,-3.4*s)) | add(box(9.2*s,0.6*s,0.5*s, at=(0,2.7*s,-3.7*s))) | add(box(9.2*s,0.6*s,0.5*s, at=(0,-2.7*s,-3.7*s))) | add(box(0.7*s,5.4*s,5.6*s, at=(-4.95*s,0,-6.1*s))) | add(box(0.7*s,5.4*s,5.6*s, at=(4.95*s,0,-6.1*s))) | add(box(1.6*s,5.4*s,0.6*s, at=(-4.5*s,0,-8.8*s))) | add(box(1.6*s,5.4*s,0.6*s, at=(4.5*s,0,-8.8*s))) | add(arm_crate(-3*s,-1.3*s,-6.0*s,s)) | add(arm_crate(0,-1.3*s,-6.0*s,s)) | add(arm_crate(3*s,-1.3*s,-6.0*s,s)) | add(arm_crate(-3*s,1.3*s,-6.0*s,s)) | add(arm_crate(0,1.3*s,-6.0*s,s)) | add(arm_crate(3*s,1.3*s,-6.0*s,s)) | add(arm_crate(-3*s,-1.3*s,-8.35*s,s)) | add(arm_crate(0,-1.3*s,-8.35*s,s)) | add(arm_crate(3*s,-1.3*s,-8.35*s,s)) | add(arm_crate(-3*s,1.3*s,-8.35*s,s)) | add(arm_crate(0,1.3*s,-8.35*s,s)) | add(arm_crate(3*s,1.3*s,-8.35*s,s))
def arm_cargo(p=4,w=6,ph=40) = arm_cargo_lvl(w/3.2) | move(-w*0.95,0,0) | rot(0,ph,0) | move(-w*0.5-0.3,0,-p)
'''
K=1.7
ARMS=[ # name, segs, widths (v5), tip, turret seg, cargo seg, preview x
 ("a1",[(10,72),(9,62),(9,35),(8,8)],(5.0,3.4),"cannon",1,None,0),
 ("a4",[(9,42),(9,50),(8,55),(7,62)],(4.6,3.0),"claw",None,None,56),
 ("a5",[(9,14),(9,9),(9,4),(8,0),(7,-6)],(6.0,4.4),"thruster",None,None,102),
 ("a3",[(9,48),(9,52),(8,40),(7,18),(6,0)],(4.6,3.0),"thruster",None,2,124),
]
def f(v): return ("%.3f"%v).rstrip("0").rstrip(".")
out=[DEFS,"# ==== preview: four example arms in a row along X, each with heading 0 (reaching toward +X), real lengths and pitches ===="]
names=[]; armn=[]
for n,segs,(w0,w1),tip,tur,car,x0 in ARMS:
    w0*=K; w1=w0*0.8; P=[x0,0.0,0.0]; m=len(segs)
    for k,(L,ph) in enumerate(segs):
        wa=w0+(w1-w0)*k/m; wb=w0+(w1-w0)*(k+1)/m
        e="arm_seg(%s,%s,%s)"%(f(L),f(wa),f(wb))
        if k==m-1:
            if tip=="claw": e+=" | add(arm_claw(%s,%s))"%(f(L),f(wb))
            else: e+=" | add(arm_thruster(%s,%s))"%(f(L),f(wb))
        if tur==k: e+=" | add(arm_turret(%s,%s,%s))"%(f(L*0.45),f((wa+wb)/2),f(ph))
        if car==k: e+=" | add(arm_cargo(%s,%s,%s))"%(f(L*0.5),f((wa+wb)/2),f(ph))
        nm="_arm_%s_s%d"%(n,k+1); names.append(nm)
        out.append("%s = %s | rot(0,%s,0) | move(%s,%s,%s)"%(nm,e,f(-ph),f(P[0]),f(P[1]),f(P[2])))
        r=math.radians(ph); P=[P[0]+L*math.sin(r),0.0,P[2]-L*math.cos(r)]
    an=[x for x in names if x.startswith("_arm_%s_"%n)]
    out.append("_arm_%s = "%n+an[0]+"".join(" | add(%s)"%x for x in an[1:])); armn.append("_arm_%s"%n)
out.append("arm_preview = "+armn[0]+"".join(" | add(%s)"%x for x in armn[1:])+' | mat("hull", color=(0.55,0.5,0.6)) | flat()')

open(sys.argv[1],"w").write("\n".join(out)+"\n")
