import json,subprocess,os,sys,tempfile
from PIL import Image, ImageDraw
A=json.load(open(sys.argv[1])); B=json.load(open(sys.argv[2])) if sys.argv[2]!='-' else None; corner=sys.argv[3]; out=sys.argv[4]
os.makedirs('up',exist_ok=True)
tiles=[]
for key in sorted(A):
  for i,g in enumerate(A[key]):
    fn=f'up/{key}-{i+1}-{g["rotate"]}.png'
    if not os.path.exists(fn):
      d=tempfile.mkdtemp(); subprocess.run(['pdftoppm','-r','90','-png','-f',str(i+1),'-l',str(i+1),f'pdfs/{key}.pdf',d+'/p'],check=True)
      im=Image.open(d+'/'+os.listdir(d)[0]).convert('RGB')
      if g['rotate']: im=im.rotate(g['rotate'],expand=True)
      im.save(fn)
    im=Image.open(fn)
    W,H=im.size
    for G,col in ((A,'red'),(B,'blue')):
      if not G: continue
      gg=G[key][i]; r=im.rotate(gg['skew'],fillcolor='white') if gg['skew'] and G is A else im
      dr=ImageDraw.Draw(im)
      for x in gg['x']: dr.line([(x*W,gg['y'][0]*H),(x*W,gg['y'][-1]*H)],fill=col,width=1)
      for y in gg['y']: dr.line([(gg['x'][0]*W,y*H),(gg['x'][-1]*W,y*H)],fill=col,width=1)
    g0=A[key][i]; px=(g0['x'][1]-g0['x'][0])*W; py=(g0['y'][1]-g0['y'][0])*H
    if corner=='tl': cx,cy=g0['x'][0]*W,g0['y'][0]*H; box=(cx-2.5*px,cy-1.5*py,cx+2*px,cy+2*py)
    else: cx,cy=g0['x'][-1]*W,g0['y'][-1]*H; box=(cx-2*px,cy-2*py,cx+2.5*px,cy+1.5*py)
    t=im.crop(tuple(int(v) for v in box)).resize((260,200)); ImageDraw.Draw(t).text((2,2),f'{key[6:]}-{i+1}',fill='green'); tiles.append(t)
C=7; R=(len(tiles)+C-1)//C; m=Image.new('RGB',(262*C,202*R),'white')
for k,t in enumerate(tiles): m.paste(t,((k%C)*262,(k//C)*202))
m.save(out)
