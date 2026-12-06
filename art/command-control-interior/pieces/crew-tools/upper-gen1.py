import cv2, numpy as np, json
S=0.0024; XC=191.7; ZC=0.045
im=cv2.imread('/mnt/user-data/uploads/pluto-battle/art/command-control-interior/pieces/crew-upper/reference-sheet-v1.png')
rgb=im[...,::-1].astype(int)
mask=(np.abs(rgb-np.array([221,221,222])).sum(2)>60)
amb=(rgb[...,0]>200)&(rgb[...,1]>110)&(rgb[...,1]<200)&(rgb[...,2]<90)
def Z(y): return (333-y)*S+ZC
def X(x): return (x-XC)*S
def comp(m,box):
    x0,x1,y0,y1=box; sub=m[y0:y1,x0:x1].astype(np.uint8)
    n,lab,st,_=cv2.connectedComponentsWithStats(sub); k=1+np.argmax(st[1:,4]); out=np.zeros(m.shape,bool); out[y0:y1,x0:x1]=(lab==k); return out
def poly(m,eps=1.4):
    cs,_=cv2.findContours(m.astype(np.uint8),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE); c=max(cs,key=cv2.contourArea)
    return cv2.approxPolyDP(c,eps,True)[:,0,:]
def ccw(p):
    a=sum(p[i][0]*p[(i+1)%len(p)][1]-p[(i+1)%len(p)][0]*p[i][1] for i in range(len(p))); return p if a>0 else p[::-1]
def fmt(p): return '['+','.join('(%.4f,%.4f)'%(a,b) for a,b in p)+']'
F=comp(mask,(10,380,310,690))
# arm sections (right arm), rows from y=400 to 642
side=[(340,215,410),(470,215,410),(480,255,405),(540,255,405),(545,235,410),(600,222,412),(700,215,412),(705,210,360),(790,210,360),(800,185,350),(850,160,345),(950,175,340),(1000,190,325)]
sy=[s[0] for s in side]
def sidex(y):
    y3=(y-320)*3.0
    return np.interp(y3,sy,[s[1] for s in side]),np.interp(y3,sy,[s[2] for s in side])
secs=[]
for y in range(400,645,5):
    row=F[y,260:380]
    xs=np.where(row)[0]
    if len(xs)==0: continue
    # last run
    x1=xs.max(); x0=x1
    while x0-1>=0 and row[x0-1]: x0-=1
    x0+=260; x1+=260
    if y<470: x0=max(x0,267)
    a,b=sidex(y)
    secs.append((y,X(x0),X(x1+1),(a-255)*0.0008,(b-255)*0.0008))
# smooth front extents
arr=np.array(secs)
for c in (1,2):
    v=arr[:,c].copy(); arr[:,c]=np.convolve(np.pad(v,1,mode='edge'),[0.25,0.5,0.25],'valid')
def oct_(xc,yc,hw,hd,c=0.3):
    k=c*min(hw,hd)
    return [(xc+hw-k,yc-hd),(xc+hw,yc-hd+k),(xc+hw,yc+hd-k),(xc+hw-k,yc+hd),(xc-hw+k,yc+hd),(xc-hw,yc+hd-k),(xc-hw,yc-hd+k),(xc-hw+k,yc-hd)]
def loft_rows(a,grow=0.0,y0=0,y1=999):
    L=[]
    for (y,xa,xb,ya,yb) in a:
        if y<y0 or y>y1: continue
        L.append('(%.4f,%s)'%(Z(y),fmt(oct_((xa+xb)/2,(ya+yb)/2,(xb-xa)/2+grow,(yb-ya)/2+grow))))
    return 'loft(['+','.join(L)+'])'
# plates
A=amb.copy(); pf=comp(A,(240,340,350,440)); pfp=[(X(x),Z(y)) for x,y in poly(pf,1.2)]
sidepl=[(230,118),(350,118),(400,160),(432,230),(420,320),(370,340),(215,340),(178,290),(175,200),(200,140)]
sp=[((x-255)*0.0008,(333-(y/3+320))*S+ZC) for x,y in sidepl]
# yoke
yk=comp(A,(110,280,360,500)); ypf=[(X(x),Z(y)) for x,y in poly(yk,1.2)]
# bands
bn=comp(A,(255,380,490,560)); bp=[(X(x),Z(y)) for x,y in poly(bn,1.2)]
# torso profiles (crop3x)
def fx(x3): return (x3-575)*0.0008
def fz(y3): return (38-y3)*0.0008+ZC
tf=[(0.0,100),(190,100),(195,135),(210,290),(225,420),(205,490),(180,540),(175,625)]
tfront=[(fx(575+a),fz(b)) for a,b in tf]; tfront=tfront+[(-p[0],p[1]) for p in tfront[::-1]]
def sx(x3): return (x3-255)*0.0008
ts_front=[(150,100),(115,125),(60,190),(42,300),(48,390),(75,470),(78,600),(78,625)]
ts_back=[(415,625),(412,520),(440,430),(468,330),(470,250),(455,150),(415,105),(365,95)]
tside=[(sx(a),fz(b)) for a,b in ts_front+ts_back]
out=[]
out.append('# ccup crew upper body (piece 2 of 3). Origin = neck base centre (helmet neck sits in the collar), z 0 = neck base, collar top z 0.045, faces -Y. Metres.')
out.append('def XZ(p) = extrude2d(p,-0.6,0.6) | rot(90,0,0)')
out.append('def YZ(p) = extrude2d(p,-0.6,0.6) | rot(90,0,0) | rot(0,0,90)')
out.append('_tf = %s'%fmt(tfront)); out.append('_ts = %s'%fmt(tside))
out.append('_pf = %s'%fmt(ccw(pfp))); out.append('_ps = %s'%fmt(ccw(sp)))
out.append('_yk = %s'%fmt(ccw(ypf))); out.append('_bp = %s'%fmt(ccw(bp)))
open('up_data.json','w').write(json.dumps(dict(arr=arr.tolist())))
open('up_head.forma','w').write('\n'.join(out))
open('up_arm_expr.txt','w').write(loft_rows(arr))
open('up_band_expr.txt','w').write(loft_rows(arr,0.005,495,550))
print(len(arr)); print(open('up_head.forma').read()[:3000])
