# usage: overlay.py model.glb sheet.png out_prefix
# Registers front/side/back sheet views to model renders at the sheet's own scale (0.00164 m/px; front: x=183<->0, y=805<->z -1.42;
# side: x=462<->y 0; back: x=740<->x 0) and writes overlay, silhouette XOR, edge overlay, amber IoU + per-row edge error table.
import sys,json,subprocess,numpy as np,cv2
glb,sheet,out=sys.argv[1:4]
S=0.00164; im=cv2.imread(sheet)
V={ 'front':dict(box=(25,345,150,815),dir=[0,-1,0],hx=lambda px:(px-183)*S,axis='x',sgn=1),
    'side': dict(box=(345,565,150,815),dir=[1,0,0],hx=lambda px:(px-462)*S,axis='y',sgn=1),
    'back': dict(box=(585,895,150,815),dir=[0,1,0],hx=lambda px:-(px-740)*S,axis='x',sgn=-1)}
views=[]
for n,v in V.items():
    x0,x1,y0,y1=v['box']; xc=(x0+x1)/2; yc=(y0+y1)/2
    c=[0,0,(805-yc)*S-1.42]; h=v['hx'](xc); c[0 if v['axis']=='x' else 1]=h
    views.append(dict(name=n,dir=v['dir'],up=[0,0,1],w=x1-x0,h=y1-y0,center=c,hh=(y1-y0)/2*S))
json.dump(views,open('/tmp/cr/_ov.json','w'))
subprocess.run(['python3','/tmp/cr/ortho-fixed.py',glb,'/tmp/cr/_ov.json','/tmp/cr/_ovr'],check=True)
def amber(a):
    hsv=cv2.cvtColor(a,cv2.COLOR_BGR2HSV); return ((hsv[...,0]>=5)&(hsv[...,0]<=22)&(hsv[...,1]>140)&(hsv[...,2]>120))
rep={}; tiles=[]
for n,v in V.items():
    x0,x1,y0,y1=v['box']; sh=im[y0:y1,x0:x1]; mo=cv2.imread(f'/tmp/cr/_ovr-{n}.png')
    sm=(np.abs(sh.astype(int)-np.array([222,221,221])).sum(2)>30)
    mm=(np.abs(mo.astype(int)-np.array([122,122,122])).sum(2)>12)
    k=np.ones((3,3),np.uint8); sm=cv2.morphologyEx(sm.astype(np.uint8),cv2.MORPH_OPEN,k)>0
    inter=(sm&mm).sum(); uni=(sm|mm).sum(); iou=inter/uni
    sa=amber(sh); ma=amber(mo); aiou=(sa&ma).sum()/max(1,(sa|ma).sum())
    rep[n]=dict(sil_iou=round(float(iou),3),amber_iou=round(float(aiou),3))
    # rows: edge errors (mm) every 20 px
    rows=[]
    for y in range(0,sm.shape[0],20):
        a=np.where(sm[y])[0]; b=np.where(mm[y])[0]
        if len(a) and len(b): rows.append((y+y0,int((a.min()-b.min())),int((a.max()-b.max()))))
    rep[n]['rows_(y,leftdiffpx,rightdiffpx; sheet-model, 1px=1.64mm)']=rows
    ov=cv2.addWeighted(sh,0.5,np.full_like(sh,255),0.5,0)
    ov[sm&~mm]=(60,60,230)   # red: sheet only (model too small)
    ov[mm&~sm]=(230,150,40)  # blue: model only (model too big)
    ov[sm&mm]=(ov[sm&mm]*0.55+np.array([90,90,90])*0.45).astype(np.uint8)
    # edges
    es=cv2.Canny(cv2.cvtColor(sh,cv2.COLOR_BGR2GRAY),40,110); em=cv2.Canny(cv2.cvtColor(mo,cv2.COLOR_BGR2GRAY),12,40)
    eo=np.full_like(sh,255); eo[es>0]=(0,0,220); eo[em>0]=(220,120,0); eo[(es>0)&(em>0)]=(0,160,0)
    t=np.hstack([sh,mo,ov,eo]); tiles.append(t)
H=max(t.shape[0] for t in tiles); W=max(t.shape[1] for t in tiles)
canvas=np.full((H*len(tiles),W,3),255,np.uint8)
for i,t in enumerate(tiles): canvas[i*H:i*H+t.shape[0],:t.shape[1]]=t
cv2.imwrite(out+'-overlay.png',canvas)
json.dump(rep,open(out+'-report.json','w'),indent=1)
for n in rep: print(n,rep[n]['sil_iou'],rep[n]['amber_iou'])
