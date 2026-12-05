import json,sys
sys.path.insert(0,'.')
import numpy as np
from PIL import Image
from cells import assign
F=json.load(open('grids_final.json'))
games=json.load(open('scoresheets.json'))['values']
res={}
for i,g in enumerate(games):
    key=g[11].rstrip('/').split('/')[-1]
    rows=json.load(open(f'games/g{i:02d}.json')); hdr=rows[0]; rows=[dict(zip(hdr,r)) for r in rows[1:]]
    A=assign(rows)
    pred={h:np.zeros((10,9)) for h in ('top','bottom')}
    for h,c,s in A.values():
        if c<=10: pred[h][c-1,s-1]=1
    maxcol={h:max([c for hh,c,s in A.values() if hh==h] or [0]) for h in pred}
    out=[]
    for p,gr in enumerate(F[key]):
        if gr.get('none'): out.append(None); continue
        im=np.asarray(Image.open(f'up/{key}-{p+1}-{gr["rotate"]}.png').convert('L'),dtype=np.float32)
        H,W=im.shape; ink=np.zeros((10,9))
        for c in range(10):
            for s in range(9):
                x0,x1=gr['x'][c]*W,gr['x'][c+1]*W; y0,y1=gr['y'][s]*H,gr['y'][s+1]*H
                mx,my=(x1-x0)*.12,(y1-y0)*.12
                cell=im[int(y0+my):int(y1-my),int(x0+mx):int(x1-mx)]
                ink[c,s]=(cell<140).mean()
        z=(ink-np.median(ink[8:]))
        out.append({h:round(float(np.corrcoef(z.ravel(),pred[h].ravel())[0,1]),2) for h in pred})
    res[key]=out
    print(g[0][:32].ljust(32),key[6:],' | '.join('-' if o is None else f"top {o['top']:+.2f} bot {o['bottom']:+.2f}" for o in out), 'maxcol',maxcol)
json.dump(res,open('teams.json','w'))
