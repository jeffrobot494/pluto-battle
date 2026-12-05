"""Widen the underbody and spread the arm roots to suit the wider v6 head.
Writes underbody-v2.forma and asm-arms-v2.forma (both already lowered 4.5 m so they meet the body underside at z=-11)."""
import re
SX, SY, DZ = 1.6, 1.35, -4.5
OLD = {1:(-9.2,-2.5),2:(9.2,-2.5),3:(-5.5,-7.1),4:(6.0,-6.7),5:(-1.2,-6.9),6:(2.8,-7.0),7:(-5.2,6.7),8:(4.5,7.2)}
NEW = {1:(-16.0,-2.2),2:(16.0,-2.2),3:(-12.5,-10.2),4:(13.0,-9.8),5:(-4.0,-10.8),6:(5.0,-10.6),7:(-9.5,9.4),8:(8.5,9.8)}
src = open('../underbody/underbody.forma').read().splitlines()
out = []
for ln in src:
    if not ln or ln.startswith('def') or ln.startswith('_p') or ln.startswith('under_preview') or ln.startswith('under_stub'):
        if ln.startswith('def') : out.append(ln)
        continue
    name, expr = ln.split(' = ',1)
    m = re.match(r'under_sock_a(\d)', name)
    if m:
        i=int(m.group(1)); x,y=NEW[i]
        expr = re.sub(r',(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)$', lambda g:f',{x},{y},{g.group(3)})', expr)
        out.append(f'{name} = {expr} | move(0,0,{DZ})')
    elif name=='under_launcher':
        out.append(f'{name} = {expr} | move(0,-5.4,{DZ})')
    else:
        out.append(f'{name} = {expr} | scale({SX},{SY},1) | move(0,0,{DZ})')
names=[l.split(' = ')[0] for l in out if not l.startswith('def')]
# group adds in chunks
chunks=[names[i:i+8] for i in range(0,len(names),8)]
prev=None
for k,c in enumerate(chunks):
    e=' | '.join(([prev] if prev else [c[0]]) and ([prev]+[f'add({n})' for n in c]) if prev else [c[0]]+[f'add({n})' for n in c[1:]])
    out.append(f'_u{k} = {e}'); prev=f'_u{k}'
out.append(f'under_v2 = {prev} | mat("hull", color=(0.55,0.5,0.6)) | flat()')
open('underbody-v2.forma','w').write('\n'.join(out)+'\n')
# arms
a=open('../assembly/asm-arms.forma').read().splitlines(); o=[]
for ln in a:
    m=re.match(r'(_a(\d)\d) = (.*)\| move\((-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)$',ln)
    if m:
        i=int(m.group(2)); dx=NEW[i][0]-OLD[i][0]; dy=NEW[i][1]-OLD[i][1]
        x,y,z=float(m.group(4))+dx,float(m.group(5))+dy,float(m.group(6))+DZ
        ln=f'{m.group(1)} = {m.group(3)}| move({x:.3f},{y:.3f},{z:.3f})'
    o.append(ln.replace('asm_arms =','asm_arms_v2 ='))
open('asm-arms-v2.forma','w').write('\n'.join(o)+'\n')
import json; json.dump({'scale_xy':[SX,SY],'dz':DZ,'old':OLD,'new':NEW},open('arm-root-shift.json','w'),indent=1)
