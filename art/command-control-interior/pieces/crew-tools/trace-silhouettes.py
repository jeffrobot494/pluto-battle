import cv2, numpy as np, json
S=0.0012
im=cv2.imread('/mnt/user-data/uploads/pluto-battle/art/command-control-interior/pieces/crew-helmet/reference-sheet-v1.png')
rgb=im[...,::-1].astype(int)
diff=np.abs(rgb-np.array([221,221,222])).sum(2); mask=(diff>60)
lime=((rgb[...,1]>170)&(rgb[...,0]>130)&(rgb[...,2]<140))
def comp(m,box):
    x0,x1,y0,y1=box; sub=m[y0:y1,x0:x1].astype(np.uint8)
    n,lab,st,_=cv2.connectedComponentsWithStats(sub); k=1+np.argmax(st[1:,4]); out=np.zeros_like(m,bool); out[y0:y1,x0:x1]=(lab==k); return out
def sym(m,c):
    # mirror a mask about image column c (float) and OR it with the original
    out=m.copy(); H,W=m.shape
    for x in range(W):
        xm=int(round(2*c-x))
        if 0<=xm<W: out[:,xm]|=m[:,x]
    return out
def poly(m,eps=1.6):
    cs,_=cv2.findContours(m.astype(np.uint8),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE); c=max(cs,key=cv2.contourArea)
    a=cv2.approxPolyDP(c,eps,True)[:,0,:]; return a
def ccw(pts):
    a=sum(pts[i][0]*pts[(i+1)%len(pts)][1]-pts[(i+1)%len(pts)][0]*pts[i][1] for i in range(len(pts)))
    return pts if a>0 else pts[::-1]
def fmt(p): return '['+','.join('(%.4f,%.4f)'%(a,b) for a,b in p)+']'
# FRONT
F=comp(mask,(10,320,310,690)); Z0=665; XC=163.5
Fs=F.copy(); Fs[:, :47]=False; Fs[:,281:]=False; Fs[613:,:]=False; Fs=Fs|Fs[:,::-1][:, :] if False else Fs
Fs=sym(Fs,XC); pf=[((x-XC)*S,(Z0-y)*S) for x,y in poly(Fs)]
# SIDE
Sd=comp(mask,(330,630,310,690)); Z0s=662; YC=480
Ss=Sd.copy(); Ss[613:,:]=False
ps=[((x-YC)*S,(Z0s+3-y)*S) for x,y in poly(Ss)]   # align side bottom (662) to front bottom (665)
# TOP (pods clipped)
T=comp(mask,(945,1215,270,640)); Tt=T.copy(); Tt[:, :975]=False; Tt[:,1189:]=False
ys,xs=np.where(Tt); cy=(ys.min()+ys.max())/2; cx=(xs.min()+xs.max())/2
ST=0.001315
Tt=sym(Tt,cx); pt=[((x-cx)*ST,(cy-y)*ST) for x,y in poly(Tt)]
# LIME front/side (visor), drop pod strips
Lf=lime.copy(); Lf[:,:47]=False; Lf[:,281:]=False; Lf[:395,:]=False; Lf[600:,:]=False; Lf[:, :10]=False; Lf[:,320:]=False
Lf=comp(Lf,(10,320,395,600))
Ls=lime.copy(); Ls[:, :330]=False; Ls[:,470:]=False; Ls[:395,:]=False; Ls[600:,:]=False
Ls=comp(Ls,(330,470,395,600))
Lf=sym(Lf,XC); pLf=[((x-XC)*S,(Z0-y)*S) for x,y in poly(Lf,1.2)]
pLs=[((x-YC)*S,(Z0s+3-y)*S) for x,y in poly(Ls,1.2)]
# dilated for frame
k=np.ones((15,15),np.uint8)
Lf=sym(Lf,XC); Df=cv2.dilate(Lf.astype(np.uint8),k).astype(bool); Ds=cv2.dilate(Ls.astype(np.uint8),k).astype(bool)
pDf=[((x-XC)*S,(Z0-y)*S) for x,y in poly(Df,1.2)]
pDs=[((x-YC)*S,(Z0s+3-y)*S) for x,y in poly(Ds,1.2)]
out=dict(front=ccw(pf),side=ccw(ps),top=ccw(pt),limef=ccw(pLf),limes=ccw(pLs),framef=ccw(pDf),frames=ccw(pDs))
for k_,v in out.items(): print(k_,len(v),'bbox',[round(min(p[i] for p in v),3) for i in (0,1)],[round(max(p[i] for p in v),3) for i in (0,1)])
json.dump({k_:[list(map(float,p)) for p in v] for k_,v in out.items()},open('hpolys.json','w'))
# debug overlay
dbg=im.copy()
def dr(pts,box_xc,z0,col,front=True): pass
cv2.imwrite('dbg_masks.png',np.hstack([ (Fs*255).astype(np.uint8)[310:690,10:320], (Ss*255).astype(np.uint8)[310:690,10:320]*0+ (Ss*255).astype(np.uint8)[310:690,330:640], (Tt*255).astype(np.uint8)[270:640,945:1255][:380,:310] if False else np.zeros((380,310),np.uint8)]))
