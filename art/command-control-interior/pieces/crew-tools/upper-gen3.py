exec(open('up_gen2.py').read().split("M='mat")[0])
tfront=tfront[::-1]
import re
def f3(s): return re.sub(r'(\d\.\d{3})\d',r'\1',s)
M='mat("hull", color=(0.17,0.165,0.18), roughness=0.7)'
B='mat("bronze", color=(0.69,0.48,0.18), emissive=(0.08,0.05,0.01), roughness=0.5)'
sub=arr[::2]
def loft_rows2(a,grow=0.0,y0=0,y1=999):
    L=[]
    for (y,xa,xb,ya,yb) in a:
        if y<y0 or y>y1: continue
        L.append('(%.3f,%s)'%(Z(y),fmt(oct_((xa+xb)/2,(ya+yb)/2,(xb-xa)/2+grow,(yb-ya)/2+grow))))
    return 'loft(['+','.join(L)+'])'
def fmt3(p): return '['+','.join('(%.3f,%.3f)'%(a,b) for a,b in p)+']'
L=[]
L.append('# ccup crew upper body (piece 2 of 3, crew PROP). Origin = neck base centre, collar top z 0.045, shoulder top z 0, waist cut z -0.425, faces -Y. Metres.')
L.append('def XZ(p) = extrude2d(p,-0.6,0.6) | rot(90,0,0)')
L.append('def YZ(p) = extrude2d(p,-0.6,0.6) | rot(90,0,0) | rot(0,0,90)')
L.append('def OCT(xc,yc,hw,hd,k) = extrude2d([(xc+hw-k,yc-hd),(xc+hw,yc-hd+k),(xc+hw,yc+hd-k),(xc+hw-k,yc+hd),(xc-hw+k,yc+hd),(xc-hw,yc+hd-k),(xc-hw,yc-hd+k),(xc-hw+k,yc-hd)],-0.6,0.3)')
L.append('_tf = %s'%fmt3(tfront)); L.append('_ts = %s'%fmt3(tside))
L.append('_pf = %s'%fmt3(ccw(pfp))); L.append('_ps = %s'%fmt3(ccw(sp)))
L.append('_yk = %s'%fmt3(ccw(ypf))); L.append('_bp = %s'%fmt3(ccw(bp)))
L.append('_tors = XZ(_tf) | intersect(YZ(_ts)) | intersect(OCT(0,0,0.185,0.175,0.07))')
L.append('_big = _tors | move(0,0,0.2) | scale(1.03,1.03,1.03) | move(0,0,-0.2)')
L.append('ccup_torso_hull = _tors | %s'%M)
L.append('ccup_collar_hull = extrude2d([(0.07,-0.115),(0.115,-0.07),(0.115,0.07),(0.07,0.115),(-0.07,0.115),(-0.115,0.07),(-0.115,-0.07),(-0.07,-0.115)],-0.03,0.045) | %s'%M)
L.append('ccup_plates_bronze = XZ(_pf) | intersect(YZ(_ps)) | intersect(OCT(0.232,0.04,0.075,0.105,0.045)) | mirror(x) | %s'%B)
L.append('ccup_yoke_bronze = XZ(_yk) | cut(box(2,1,2,at=(0,0.5,-0.2))) | intersect(_big) | cut(_tors) | %s'%B)
L.append('ccup_arms_hull = %s | mirror(x) | %s'%(f3(loft_rows2(sub)),M))
L.append('ccup_bands_bronze = %s | intersect(XZ(_bp)) | mirror(x) | %s'%(f3(loft_rows2(arr,0.005,495,552)),B))
open('up_v1.forma','w').write('\n'.join(L)); print(len('\n'.join(L)))
