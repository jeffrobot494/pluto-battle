import json,subprocess,cv2,numpy as np,sys
P='/mnt/user-data/uploads/pluto-battle/art/command-control-interior/pieces/crew-lower/'
v=[{"name":"tq","dir":[0.7,-1,0.35],"up":[0,0,1],"w":700,"h":900}]
json.dump(v,open('/tmp/cr/_t.json','w'))
subprocess.run(['python3','/tmp/cr/ortho-char.py',P+'lower.glb','/tmp/cr/_t.json','/tmp/cr/_t'],check=True)
m=cv2.imread('/tmp/cr/_t-tq.png'); bg=np.array([122,122,122]); d=(np.abs(m.astype(int)-bg).sum(2)>12); ys,xs=np.where(d); m=m[ys.min()-5:ys.max()+5,xs.min()-5:xs.max()+5]
sh=cv2.imread(P+'reference-sheet-v1.png')[145:820,1185:1520]
H=800; s=cv2.resize(sh,(int(sh.shape[1]*H/sh.shape[0]),H)); m=cv2.resize(m,(int(m.shape[1]*H/m.shape[0]),H))
cv2.imwrite(sys.argv[1],np.hstack([s,m]))
