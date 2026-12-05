"""Generate the arms materials Forma code (prefix armm_).
Reads the segment placements from asm-arms-v2.forma and writes arms-materials.forma:
kit defs split by material + one part per segment per material + combined previews."""
import re, sys

SRC = sys.argv[1]
OUT = sys.argv[2]

DEFS = r'''
def O(w=1,d=1,c=0.3) = [(-w/2+c,-d/2),(w/2-c,-d/2),(w/2,-d/2+c),(w/2,d/2-c),(w/2-c,d/2),(-w/2+c,d/2),(-w/2,d/2-c),(-w/2,-d/2+c)]
def cb(w=1,d=1,h=1,c=0.3,x=0,y=0,z=0) = extrude2d(O(w,d,c), z, z+h) | bevel("outer_rim", c*0.5) | move(x,y,0)
def cbn(w=1,d=1,h=1,c=0.3,x=0,y=0,z=0) = extrude2d(O(w,d,c), z, z+h) | move(x,y,0)
def wi(w=5,w2=4,t=0.5) = w+(w2-w)*t
def zt(L=9,t=0.5) = -1.4-(L-2.6)*t
def Of(z=0,wz=5) = (z, O(wz,wz*0.94,wz*0.24))

def slvA(L=9,w=5,w2=4) = loft([(-0.1,O(w*0.74,w*0.7,w*0.2)),(-1.4,O(w,w*0.94,w*0.24)),Of(zt(L,0.3)+0.09,wi(w,w2,0.3))]) | add(box(w*0.56,w*0.12,w*0.75, at=(0,w*0.44,-w*0.28))) | add(box(w*0.56,w*0.12,w*0.75, at=(0,-w*0.44,-w*0.28)))
def slvB(L=9,w=5,w2=4) = loft([Of(zt(L,0.3)-0.09,wi(w,w2,0.3)),Of(zt(L,0.72)+0.09,wi(w,w2,0.72))])
def slvC(L=9,w=5,w2=4) = loft([Of(zt(L,0.72)-0.09,wi(w,w2,0.72)),(-L+1.88,O(w2*1.02,w2*1.02*0.94,w2*1.02*0.22)),(-L-0.2,O(w2*1.02,w2*1.02*0.94,w2*1.02*0.22))])
def cuffout(L=9,w2=4) = cbn(w2*1.02*1.14,w2*1.02*1.08,1.6,w2*1.02*0.24,0,0,-L+0.1)
def Ci(z=0,c=4) = (z, O(c,c*0.94,c*0.22))
def Co(z=0,c=4) = (z, O(c*1.14,c*1.08,c*0.24))
def slvCc(L=9,w=5,w2=4) = loft([Of(zt(L,0.72)-0.09,wi(w,w2,0.72)),Ci(-L+1.88,w2*1.02),Ci(-L+1.7,w2*1.02),Co(-L+1.69,w2*1.02),Co(-L+0.1,w2*1.02),Ci(-L+0.09,w2*1.02),Ci(-L-0.2,w2*1.02)])
def segH(L=9,w=5,w2=4) = slvA(L,w,w2) | add(slvB(L,w,w2)) | add(slvCc(L,w,w2))
def segHb(L=9,w=5,w2=4) = slvA(L,w,w2) | add(slvB(L,w,w2)) | add(slvC(L,w,w2))
def gslab(z=-4,wz=5) = extrude2d(O(wz*0.95,wz*0.89,wz*0.23), z-0.1, z+0.1)
def sback(L=9,w=5,w2=4,sg=1) = box(w*0.4,0.3,(L-2.6)*0.36, at=(0,sg*(wi(w,w2,0.5)*0.47-0.08),zt(L,0.51)))
def tplate(L=9,w=5,w2=4) = box(0.3,wi(w,w2,0.5)*0.16,(L-2.6)*0.3, at=(wi(w,w2,0.5)*0.5-0.08,0,zt(L,0.51)))
def sslit(L=9,w=5,w2=4,sg=1) = box(0.5,0.3,(L-2.6)*0.25, at=(0,sg*(wi(w,w2,0.5)*0.47-0.05),zt(L,0.51)))
def segD(L=9,w=5,w2=4) = cyl(w*0.32,w*0.8,segs=6,axis="y") | add(gslab(zt(L,0.3),wi(w,w2,0.3))) | add(gslab(zt(L,0.72),wi(w,w2,0.72))) | add(sback(L,w,w2,1)) | add(sback(L,w,w2,-1))
def segDt(L=9,w=5,w2=4) = segD(L,w,w2) | add(tplate(L,w,w2))
def segLs(L=9,w=5,w2=4) = sslit(L,w,w2,1) | add(sslit(L,w,w2,-1))
def thrH(L=8,w=3) = cbn(w*1.4,w*1.36,2.8,w*0.28,0,0,-L-2.6) | add(box(w*0.2,w*0.5,1.6, at=(w*0.78,0,-L-0.9))) | add(box(w*0.2,w*0.5,1.6, at=(-w*0.78,0,-L-0.9)))
def thrB(L=8,w=3) = cbn(w*1.52,w*1.48,0.9,w*0.3,0,0,-L-1.9) | add(pipe(w*1.08,w*0.88,w*0.16,segs=8) | rot(0,0,22.5) | move(0,0,-L-2.9-w*0.48))
def thrD(L=8,w=3) = cbn(w*1.3,w*1.26,0.6,w*0.26,0,0,-L-3.1) | add(revolve([(w*0.6,-L-2.9),(w*1.02,-L-2.9-w*0.62),(w*1.1,-L-3.0-w*0.75),(w*0.94,-L-3.0-w*0.75),(w*0.48,-L-3.4)], segs=8) | rot(0,0,22.5))
def thrL(L=8,w=3) = cyl(w*0.52,0.6,segs=8) | rot(0,0,22.5) | move(0,0,-L-3.3) | add(cone(w*0.28,w*0.1,w*0.42,segs=8) | move(0,0,-L-3.4-w*0.21)) | add(revolve([(w*0.48-0.12,-L-3.4),(w*0.94-0.12,-L-2.95-w*0.75),(w*0.94-0.4,-L-2.95-w*0.75),(w*0.48-0.4,-L-3.4)], segs=8) | rot(0,0,22.5))
def finger(f=1) = cyl(1.1*f,2.5*f,segs=4,axis="y") | add(box(2.2*f,2.4*f,3.2*f, at=(0,0,-1.6*f)) | rot(0,-40,0)) | add(cyl(1.0*f,2.4*f,segs=4,axis="y") | move(2.06*f,0,-2.45*f)) | add(box(2.0*f,2.2*f,2.8*f, at=(0,0,-1.3*f)) | rot(0,30,0) | move(2.06*f,0,-2.45*f)) | add(box(1.6*f,1.9*f,1.8*f, at=(0,0,-0.8*f)) | rot(0,100,0) | move(0.76*f,0,-4.7*f))
def clawH(L=7,w=3) = cbn(w*1.2,w*1.14,2.2,w*0.24,0,0,-L-1.9)
def clawB(L=7,w=3) = cbn(w*1.65,w*1.65,1.3,w*0.4,0,0,-L-3.2) | cut(box(0.6,w*0.7,0.5, at=(w*0.825,0,-L-2.55))) | add(finger(w/3.1) | move(w*0.58,0,-L-3.6)) | add(finger(w/3.1) | move(w*0.58,0,-L-3.6) | rot(0,0,120)) | add(finger(w/3.1) | move(w*0.58,0,-L-3.6) | rot(0,0,240))
def clawD(L=7,w=3) = cbn(w*1.0,w*1.0,0.7,w*0.24,0,0,-L-3.8)
def clawL(L=7,w=3) = box(0.4,w*0.66,0.42, at=(w*0.825-0.25,0,-L-2.55))
def turH(s=1) = cbn(4*s,4*s,2.8*s,0.9*s,0,0,-1.6*s) | add(cb(7.4*s,6.2*s,1.7*s,1.4*s,0.3*s,0,1.5*s)) | add(cbn(6.2*s,5*s,1.4*s,1.2*s,-0.2*s,0,3.1*s)) | add(box(1.6*s,4.2*s,2.6*s, at=(4.1*s,0,2.7*s))) | add(cyl(0.75*s,10*s,segs=6,axis="x") | move(9.7*s,1.0*s,2.7*s)) | add(cyl(0.75*s,10*s,segs=6,axis="x") | move(9.7*s,-1.0*s,2.7*s)) | add(box(1.7*s,1.6*s,1.6*s, at=(14.4*s,1.0*s,2.7*s))) | add(box(1.7*s,1.6*s,1.6*s, at=(14.4*s,-1.0*s,2.7*s)))
def turB(s=1) = cbn(5.8*s,5.8*s,0.6*s,1.4*s,0,0,1.0*s) | add(cbn(2.6*s,2.4*s,0.6*s,0.6*s,-1.2*s,0,4.4*s)) | add(box(5*s,0.5*s,2.2*s-0.06, at=(0,3.2*s,2.6*s+0.03))) | add(box(5*s,0.5*s,2.2*s-0.06, at=(0,-3.2*s,2.6*s+0.03))) | add(cyl(0.95*s,1.6*s,segs=6,axis="x") | move(5.6*s,1.0*s,2.7*s)) | add(cyl(0.95*s,1.6*s,segs=6,axis="x") | move(5.6*s,-1.0*s,2.7*s))
def turL(s=1) = box(0.16,1.1*s,1.1*s, at=(15.25*s+0.03,1.0*s,2.7*s)) | add(box(0.16,1.1*s,1.1*s, at=(15.25*s+0.03,-1.0*s,2.7*s))) | add(box(2.6*s,0.12,0.35*s, at=(0.3*s,3.45*s+0.03,2.9*s))) | add(box(2.6*s,0.12,0.35*s, at=(0.3*s,-3.45*s-0.03,2.9*s)))
def cgH(s=1) = box(7.5*s,1.4*s,1.0*s, at=(0,0,-0.2*s)) | add(box(0.9*s,0.9*s,2.6*s, at=(-3*s,0,-1.6*s))) | add(box(0.9*s,0.9*s,2.6*s, at=(3*s,0,-1.6*s))) | add(cbn(10.4*s,6.2*s,0.7*s,0.8*s,0,0,-3.4*s)) | add(box(0.7*s,5.4*s,5.6*s, at=(-4.95*s,0,-6.1*s))) | add(box(0.7*s,5.4*s,5.6*s, at=(4.95*s,0,-6.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(-3*s,-1.3*s,-6.0*s+1.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(0,-1.3*s,-6.0*s+1.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(3*s,-1.3*s,-6.0*s+1.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(-3*s,1.3*s,-6.0*s+1.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(0,1.3*s,-6.0*s+1.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(3*s,1.3*s,-6.0*s+1.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(-3*s,-1.3*s,-8.35*s+1.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(0,-1.3*s,-8.35*s+1.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(3*s,-1.3*s,-8.35*s+1.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(-3*s,1.3*s,-8.35*s+1.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(0,1.3*s,-8.35*s+1.1*s))) | add(box(2.7*s,2.5*s,2.2*s, at=(3*s,1.3*s,-8.35*s+1.1*s)))
def cgD(s=1) = box(9.2*s,0.6*s,0.5*s, at=(0,2.7*s,-3.7*s)) | add(box(9.2*s,0.6*s,0.5*s, at=(0,-2.7*s,-3.7*s)))
def cgB(s=1) = box(1.64*s,5.5*s,0.64*s, at=(-4.52*s,0,-8.8*s)) | add(box(1.64*s,5.5*s,0.64*s, at=(4.52*s,0,-8.8*s))) | add(box(0.35*s,5.25*s,4.7*s, at=(-3.6*s,0,-6.075*s))) | add(box(0.35*s,5.25*s,4.7*s, at=(-2.4*s,0,-6.075*s))) | add(box(0.35*s,5.25*s,4.7*s, at=(-0.6*s,0,-6.075*s))) | add(box(0.35*s,5.25*s,4.7*s, at=(0.6*s,0,-6.075*s))) | add(box(0.35*s,5.25*s,4.7*s, at=(2.4*s,0,-6.075*s))) | add(box(0.35*s,5.25*s,4.7*s, at=(3.6*s,0,-6.075*s)))
'''.strip()

MAT = {
 'hull': 'mat("hull", color=(0.48,0.23,0.67), roughness=0.65)',
 'dark': 'mat("dark", color=(0.07,0.045,0.09), roughness=0.9)',
 'lime': 'mat("lime", color=(0.72,1,0.1), emissive=(0.72,1,0.1))',
 'bronze': 'mat("bronze", color=(0.8,0.58,0.25), roughness=0.5, metallic=0.25)',
}

segs = []
for ln in open(SRC):
    m = re.match(r'_a(\d)(\d) = arm_seg\(([\d.]+),([\d.]+),([\d.]+)\)(.*?)\| rot\(0,(-?[\d.]+),0\) \| rot\(0,0,(-?[\d.]+)\) \| move\((.*)\)$', ln.strip())
    if m:
        segs.append(dict(N=int(m[1]), K=int(m[2]), L=m[3], w=m[4], w2=m[5], extra=m[6].strip(), p=m[7], h=m[8], mv=m[9]))
assert len(segs) == 35, len(segs)
nseg = {}
for s in segs: nseg[s['N']] = max(nseg.get(s['N'], 0), s['K'])


lines = [DEFS]
names = {k: [] for k in MAT}
recipes = {}   # (mat, tuple(components)) -> def name
calls = []
SEGF = {'segH','segHb','segD','segDt','tplate','segLs'}
def comp_expr(c):
    if c in SEGF: return f'{c}(L,w,w2)'
    if c == 'cuffout': return 'cuffout(L,w2)'
    if c[:3] in ('thr','cla'): return f'{c}(L,a)'
    if c[:3] == 'tur': return f'{c}(b/3.7) | rot(0,c,0) | move(b*0.5,0,-a)'
    if c[:2] == 'cg': return f'{c}(b/3.2) | move(-b*0.95,0,0) | rot(0,c,0) | move(-b*0.5-0.3,0,-a)'
    raise SystemExit(c)
for s in segs:
    N, K, L, w, w2 = s['N'], s['K'], s['L'], s['w'], s['w2']
    lime_top = K >= 2 and (N + K) % 2 == 0
    lime_side = K >= 3 and (N + K) % 2 == 1
    bronze_cuff = K % 2 == 1
    parts = {k: [] for k in MAT}
    parts['hull'].append('segHb' if bronze_cuff else 'segH')
    parts['dark'].append('segD' if lime_top else 'segDt')
    if lime_top: parts['lime'].append('tplate')
    if lime_side: parts['lime'].append('segLs')
    if bronze_cuff: parts['bronze'].append('cuffout')
    ea = ['0', '0', '0']
    ex = s['extra']
    if ex:
        m = re.match(r'\| add\(arm_(\w+)\((.*)\)\)$', ex)
        kind, args = m[1], m[2].split(',')
        if kind in ('thruster', 'claw'):
            ea = [args[1], '0', '0']
            pre = 'thr' if kind == 'thruster' else 'claw'
            for k, f in (('hull', 'H'), ('bronze', 'B'), ('dark', 'D'), ('lime', 'L')): parts[k].append(pre + f)
        elif kind == 'turret':
            ea = args
            for k, f in (('hull', 'turH'), ('bronze', 'turB'), ('lime', 'turL')): parts[k].append(f)
        elif kind == 'cargo':
            ea = args
            for k, f in (('hull', 'cgH'), ('dark', 'cgD'), ('bronze', 'cgB')): parts[k].append(f)
    p = s['p']; h = s['h']; mv = s['mv']
    for k, lst in parts.items():
        if not lst: continue
        key = (k, tuple(lst))
        if key not in recipes:
            dn = f'R{len(recipes)}'
            recipes[key] = dn
            e = comp_expr(lst[0]) + ''.join(f' | add({comp_expr(x)})' for x in lst[1:])
            lines.append(f'def {dn}(L=9,w=5,w2=4,a=0,b=0,c=0,p=0,h=0,x=0,y=0,z=0) = {e} | rot(0,p,0) | rot(0,0,h) | move(x,y,z) | {MAT[k]} | flat()')
        nm = f'armm_a{N}_s{K}_{k}'
        calls.append(f'{nm} = {recipes[key]}({L},{w},{w2},{",".join(ea)},{p},{h},{mv})')
        names[k].append(nm)
lines += calls
for k, lst in names.items():
    lines.append(f'armm_all_{k} = ' + lst[0] + ''.join(f' | add({x})' for x in lst[1:]) + f' | {MAT[k]} | flat()')
open(OUT, 'w').write('\n'.join(lines) + '\n')
import json
json.dump(names, open(OUT + '.names.json', 'w'), indent=0)
print({k: len(v) for k, v in names.items()}, len(recipes))
