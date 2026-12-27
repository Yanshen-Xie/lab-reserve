from pathlib import Path
import json
out=[]
for m in range(1,13):
 for D in (12,24,36,48):
    z=[0]*12
    example=None
    for n in range(D-11,D+1):
        for d in range(m,n+1):
            w=n-d
            losses=[(t if t<m else 0)+(w-t if w-t<m else 0) for t in range(w+1)]
            for a in range(w+1):
                for b in range(a,w+1):
                    best=min((losses[t],t) for t in range(a,b+1))
                    pts={t for t in [a,b,m,w-m] if a<=t<=b}
                    fast=min((losses[t],t) for t in pts)
                    ends=min((losses[t],t) for t in [a,b])
                    assert best==fast
                    z[0]+=1;z[1]+=b-a+1;z[2]+=len(pts);z[3]+=best[0]==0
                    z[4]+=losses[a]>best[0];z[5]+=losses[a]-best[0]
                    z[6]+=ends[0]>best[0];z[7]+=ends[0]-best[0]
                    z[8]+=ends[0]==best[0] and ends[1]!=best[1]
                    z[9]+=min((losses[t],t) for t in pts if t!=m or t in (a,b,w-m))!=best
                    z[10]+=min((losses[t],t) for t in pts if t!=w-m or t in (a,b,m))!=best
                    z[11]+=fast!=best
                    if (example is None or example[-1]<ends[0]-best[0]) and ends[0]>best[0]:
                        example=[n,d,a,b,best[1],best[0],ends[1],ends[0],ends[0]-best[0]]
    out.append([m,D,z,example])
Path('grid.json').write_text(json.dumps(out))
print([sum(a[2][i] for a in out) for i in range(12)])