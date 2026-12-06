import sys,json,subprocess
from PIL import Image
glb,sheet,cfg,out=sys.argv[1:5]
from PIL import ImageChops
def autocrop(im):
    bg=Image.new('RGB',im.size,(122,122,122)); d=ImageChops.difference(im,bg).convert('L').point(lambda p:255 if p>6 else 0)
    b=d.getbbox(); return im.crop((max(b[0]-8,0),max(b[1]-8,0),min(b[2]+8,im.width),min(b[3]+8,im.height))) if b else im
c=json.load(open(cfg))
views=[{"name":v["name"],"dir":v["dir"],"up":v["up"],"w":v.get("w",420),"h":v.get("h",420)} for v in c["views"]]
json.dump(views,open('/tmp/cr/_v.json','w'))
subprocess.run(['python3','/tmp/cr/ortho-char.py',glb,'/tmp/cr/_v.json','/tmp/cr/_r'],check=True,capture_output=True)
sh=Image.open(sheet).convert('RGB'); H=int(c.get('H',380)); rows=[]
for v in c["views"]:
    x0,x1,y0,y1=v["box"]; s=sh.crop((x0,y0,x1,y1)); m=Image.open(f'/tmp/cr/_r-{v["name"]}.png').convert('RGB'); m=autocrop(m)
    s=s.resize((int(s.width*H/s.height),H)); m=m.resize((int(m.width*H/m.height),H)); rows.append((s,m))
W=sum(max(s.width,m.width) for s,m in rows)+8*len(rows)
im=Image.new('RGB',(W,2*H+8),(110,110,110)); x=0
for s,m in rows: im.paste(s,(x,0)); im.paste(m,(x,H+8)); x+=max(s.width,m.width)+8
im.save(out); print(im.size)
