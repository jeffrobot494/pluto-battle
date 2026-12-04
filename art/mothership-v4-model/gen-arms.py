import math, json, sys
# Arms: heading theta (deg, from +X CCW; front is -Y = -90), root radius, root z,
# segments as (length, pitch from straight down in deg, +ve = outward), widths, tip type.
ARMS = [
 dict(n="a1", th=195, r=9.5, z=-14, segs=[(10,72),(9,62),(9,35),(8,8)],  w=(5.0,3.4), tip="thruster", turret=1),
 dict(n="a2", th=-15, r=9.5, z=-14, segs=[(10,74),(9,60),(9,30),(7,4)],  w=(5.0,3.4), tip="thruster", turret=1),
 dict(n="a3", th=232, r=9.0, z=-16, segs=[(9,48),(9,52),(8,40),(7,18),(6,0)], w=(4.6,3.0), tip="thruster", cargo=2),
 dict(n="a4", th=-48, r=9.0, z=-16, segs=[(9,42),(9,50),(8,55),(7,62)], w=(4.6,3.0), tip="claw"),
 dict(n="a5", th=-100, r=7.0, z=-20, segs=[(9,14),(9,9),(9,4),(8,0),(7,-6)], w=(6.0,4.4), tip="thruster"),
 dict(n="a6", th=-68, r=7.5, z=-19, segs=[(9,22),(9,26),(9,14),(8,2),(7,-12)], w=(4.2,2.8), tip="thruster"),
 dict(n="a7", th=128, r=8.5, z=-16, segs=[(9,36),(9,30),(8,20),(8,8)], w=(4.6,3.2), tip="thruster"),
 dict(n="a8", th=58, r=8.5, z=-16, segs=[(9,40),(8,34),(8,22),(7,6)], w=(4.4,3.0), tip="thruster"),
]
HULL='mat("hull", color=(0.24,0.13,0.32), roughness=0.85) | flat()'
LIME='mat("lime", color=(0.46,1.0,0.2), emissive=(0.46,1.0,0.2)) | flat()'
BRZ='mat("bronze", color=(0.62,0.38,0.16), roughness=0.6) | flat()'
def f(v): return ("%.3f" % v).rstrip("0").rstrip(".")
out=[]; pivots={}
for a in ARMS:
    th=math.radians(a["th"]); c,s=math.cos(th),math.sin(th)
    P=[a["r"]*c, a["r"]*s, a["z"]]
    n=len(a["segs"]); w0,w1=a["w"]; path="ship/arms/"+a["n"]
    for k,(L,ph) in enumerate(a["segs"]):
        wa = w0+(w1-w0)*k/n; wb = w0+(w1-w0)*(k+1)/n
        path += "/s%d"%(k+1)
        xf = "| rot(0,%s,0) | rot(0,0,%s) | move(%s,%s,%s)" % (f(-ph), f(a["th"]), f(P[0]), f(P[1]), f(P[2]))
        nm = "%s_s%d"%(a["n"],k+1)
        last = (k==n-1)
        h = "segh(%s,%s,%s)"%(f(L),f(wa),f(wb)); l="segl(%s,%s,%s)"%(f(L),f(wa),f(wb)); b="segb(%s,%s,%s)"%(f(L),f(wa),f(wb))
        if last and a["tip"]=="thruster":
            h+=" | add(tiph(%s,%s))"%(f(L),f(wb)); l+=" | add(tipl(%s,%s))"%(f(L),f(wb)); b+=" | add(tipb(%s,%s))"%(f(L),f(wb))
        if last and a["tip"]=="claw":
            h+=" | add(clawh(%s,%s))"%(f(L),f(wb)); b+=" | add(clawb(%s,%s))"%(f(L),f(wb))
        if a.get("turret")==k:
            h+=" | add(turh(%s,%s,%s))"%(f(L*0.45),f((wa+wb)/2),f(ph)); l+=" | add(turl(%s,%s,%s))"%(f(L*0.45),f((wa+wb)/2),f(ph)); b+=" | add(turb(%s,%s,%s))"%(f(L*0.45),f((wa+wb)/2),f(ph))
        if a.get("cargo")==k:
            h+=" | add(cargoh(%s,%s,%s))"%(f(L*0.5),f((wa+wb)/2),f(ph)); l+=" | add(cargol(%s,%s,%s))"%(f(L*0.5),f((wa+wb)/2),f(ph)); b+=" | add(cargob(%s,%s,%s))"%(f(L*0.5),f((wa+wb)/2),f(ph))
        if a.get("launcher")==k:
            h+=" | add(podh(%s,%s))"%(f(L*0.55),f((wa+wb)/2)); l+=" | add(podl(%s,%s))"%(f(L*0.55),f((wa+wb)/2)); b+=" | add(podb(%s,%s))"%(f(L*0.55),f((wa+wb)/2))
        out.append('%s = %s %s | %s | group("%s")'%(nm,h,xf,HULL,path))
        lp=[]
        if k%2==1: lp.append("segl(%s,%s,%s)"%(f(L),f(wa),f(wb)))
        if last and a["tip"]=="thruster": lp.append("tipl(%s,%s)"%(f(L),f(wb)))
        if a.get("turret")==k: lp.append("turl(%s,%s,%s)"%(f(L*0.45),f((wa+wb)/2),f(ph)))
        lparts=[nm,nm+"_b"]
        if lp:
            out.append('%s_l = %s %s | %s | group("%s")'%(nm," | add(".join(lp)+")"*(len(lp)-1),xf,LIME,path))
            lparts.append(nm+"_l")
        out.append('%s_b = %s %s | %s | group("%s")'%(nm,b,xf,BRZ,path))
        ax=[-s,c,0]  # hinge axis: local Y after heading rotation (tangential); +angle curls segment outward
        pivots[path]=dict(pivot=[round(v,3) for v in P], hinge_axis=[round(v,4) for v in ax], parts=lparts, rest_pitch_deg=ph, length=L, heading_deg=a["th"])
        phr=math.radians(ph)
        P=[P[0]+L*math.sin(phr)*c, P[1]+L*math.sin(phr)*s, P[2]-L*math.cos(phr)]
    print("# %s tip at %s"%(a["n"],[round(v,2) for v in P]), file=sys.stderr)
open(sys.argv[1],"w").write("\n".join(out)+"\n")
json.dump(pivots, open(sys.argv[2],"w"), indent=1)
