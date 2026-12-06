# usage: python3 ortho-compare.py (needs playwright + Chrome/Chromium; three.js is fetched by ortho-render.py)
#    model.glb sheet.png panels.json out.png
# panels.json: [{"name","box":[x0,y0,x1,y1] in the sheet,"dir","up"}]. For each panel: sheet crop | model render
# at the same size, one row per view. Also writes out-<name>.png pairs for close comparison.
import sys, os, json, subprocess
from PIL import Image
glb, sheet, pj, out = sys.argv[1:5]
P = json.load(open(pj)); S = Image.open(sheet).convert('RGB')
views = [dict(name=p['name'], dir=p['dir'], up=p['up'], w=p['box'][2]-p['box'][0], h=p['box'][3]-p['box'][1]) for p in P]
json.dump(views, open('/tmp/ortho-views.json','w'))
subprocess.run(['python3',os.path.join(os.path.dirname(os.path.abspath(__file__)),'ortho-render.py'),glb,'/tmp/ortho-views.json','/tmp/ortho'],check=True)
rows=[]
for p in P:
    a=S.crop(p['box']); m=Image.open(f"/tmp/ortho-{p['name']}.png").convert('RGB').resize(a.size)
    r=Image.new('RGB',(a.width*2+10,a.height),(40,40,40)); r.paste(a,(0,0)); r.paste(m,(a.width+10,0))
    r.save(out.replace('.png',f"-{p['name']}.png")); rows.append(r)
W=max(r.width for r in rows); H=sum(r.height for r in rows)+10*len(rows)
o=Image.new('RGB',(W,H),(40,40,40)); y=0
for r in rows: o.paste(r,(0,y)); y+=r.height+10
o.save(out); print(out, o.size)
