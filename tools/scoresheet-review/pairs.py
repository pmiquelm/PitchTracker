"""python3 pairs.py OUT.png GRIDS.json KEY-PAGE ...  : TL|BR crops per listed page"""
import json,sys,os
from PIL import Image, ImageDraw
out=sys.argv[1]; G=json.load(open(sys.argv[2])); want=sys.argv[3:]
tiles=[]
for kp in want:
  key,p=kp.rsplit('-',1); i=int(p)-1; g=G[key][i]
  im=Image.open(f'up/{key}-{i+1}-{g["rotate"]}.png').convert('RGB'); W,H=im.size
  if g.get('skew'): im=im.rotate(-g['skew'],fillcolor='white')  # draw in image frame approx
  dr=ImageDraw.Draw(im)
  for x in g['x']: dr.line([(x*W,g['y'][0]*H),(x*W,g['y'][-1]*H)],fill='red',width=2)
  for y in g['y']: dr.line([(g['x'][0]*W,y*H),(g['x'][-1]*W,y*H)],fill='red',width=2)
  px=(g['x'][1]-g['x'][0])*W; py=(g['y'][1]-g['y'][0])*H
  t=Image.new('RGB',(524,202),'white')
  for j,(cx,cy) in enumerate(((g['x'][0]*W,g['y'][0]*H),(g['x'][-1]*W,g['y'][-1]*H))):
    box=(cx-2.5*px,cy-1.5*py,cx+2*px,cy+2*py) if j==0 else (cx-2*px,cy-2*py,cx+2.5*px,cy+1.5*py)
    t.paste(im.crop(tuple(int(v) for v in box)).resize((260,200)),(j*264,0))
  ImageDraw.Draw(t).text((2,2),kp[6:],fill='green'); tiles.append(t)
C=4; R=(len(tiles)+C-1)//C; m=Image.new('RGB',(528*C,204*R),'black')
for k,t in enumerate(tiles): m.paste(t,((k%C)*528,(k//C)*204))
m.save(out)
