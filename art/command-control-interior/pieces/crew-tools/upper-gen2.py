exec(open('up_gen.py').read().split("out=[]")[0])
# fixes
def dedupe(p):
    q=[p[0]]
    for a in p[1:]:
        if abs(a[0]-q[-1][0])>1e-6 or abs(a[1]-q[-1][1])>1e-6: q.append(a)
    return q
tf=[(0.0,100),(190,100),(195,135),(210,290),(225,420),(205,490),(180,540),(175,625)]
r=[(fx(575+a),fz(b)) for a,b in tf]; tfront=[(-p[0],p[1]) for p in r[:0:-1]]+r
hull=cv2.convexHull(np.array(poly(bn,1.0)))[:,0,:]; hull=cv2.approxPolyDP(hull.reshape(-1,1,2),2.0,True)[:,0,:]
bp=[(X(x),Z(y)) for x,y in hull]
M='mat("hull", color=(0.17,0.165,0.18), roughness=0.7)'
B='mat("bronze", color=(0.69,0.48,0.18), emissive=(0.08,0.05,0.01), roughness=0.5)'
arm=open('up_arm_expr.txt').read(); band=open('up_band_expr.txt').read()
L=[]
L.append('# ccup crew upper body (piece 2 of 3 of the crew PROP). Origin = neck base centre (helmet neck sits in the collar), collar top z 0.045, shoulder top z 0, waist cut z -0.425, faces -Y. Metres.')
L.append('def XZ(p) = extrude2d(p,-0.6,0.6) | rot(90,0,0)')
L.append('def YZ(p) = extrude2d(p,-0.6,0.6) | rot(90,0,0) | rot(0,0,90)')
L.append('def OCT(xc,yc,hw,hd,k) = extrude2d([(xc+hw-k,yc-hd),(xc+hw,yc-hd+k),(xc+hw,yc+hd-k),(xc+hw-k,yc+hd),(xc-hw+k,yc+hd),(xc-hw,yc+hd-k),(xc-hw,yc-hd+k),(xc-hw+k,yc-hd)],-0.6,0.3)')
L.append('_tf = %s'%fmt(tfront)); L.append('_ts = %s'%fmt(tside))
L.append('_pf = %s'%fmt(ccw(pfp))); L.append('_ps = %s'%fmt(ccw(sp)))
L.append('_yk = %s'%fmt(ccw(ypf))); L.append('_bp = %s'%fmt(ccw(bp)))
L.append('ccup_torso_hull = XZ(_tf) | intersect(YZ(_ts)) | intersect(OCT(0,0.0,0.185,0.175,0.07)) | %s'%M)
L.append('ccup_collar_hull = extrude2d([(0.07,-0.115),(0.115,-0.07),(0.115,0.07),(0.07,0.115),(-0.07,0.115),(-0.115,0.07),(-0.115,-0.07),(-0.07,-0.115)],-0.03,0.045) | %s'%M)
L.append('ccup_plates_hull = XZ(_pf) | intersect(YZ(_ps)) | intersect(OCT(0.232,0.04,0.075,0.105,0.045)) | mirror(x) | %s'%M.replace('hull"','hull"'))
L.append('ccup_arms_hull = %s | mirror(x) | %s'%(arm,M))
open('up_v1.forma','w').write('\n'.join(L))
print(len('\n'.join(L)))
