import json, math
import os
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
raw = json.load(open(os.path.join(ROOT,'data','osm_extract.json')))
R=6371000
def xy(p,o):  # local metres
    return ((p[1]-o[1])*math.cos(math.radians(o[0]))*math.pi/180*R, (p[0]-o[0])*math.pi/180*R)
def ll(v,o):
    return [round(o[0]+v[1]/R*180/math.pi,6), round(o[1]+v[0]/(R*math.cos(math.radians(o[0])))*180/math.pi,6)]
def dist(a,b):
    x,y=xy(b,a); return math.hypot(x,y)
def centroid(poly):
    o=poly[0]; pts=[xy(p,o) for p in poly]
    A=cx=cy=0
    for i in range(len(pts)-1):
        x0,y0=pts[i];x1,y1=pts[i+1];c=x0*y1-x1*y0;A+=c;cx+=(x0+x1)*c;cy+=(y0+y1)*c
    if abs(A)<1e-9: return poly[0]
    return ll((cx/(3*A),cy/(3*A)),o)
def fmb(poly, approach_from):
    c=centroid(poly); o=c
    a=xy(approach_from,o); d=(-a[0],-a[1]); n=math.hypot(*d); d=(d[0]/n,d[1]/n)
    ts=[]
    pts=[xy(p,o) for p in poly]
    for i in range(len(pts)-1):
        (x0,y0),(x1,y1)=pts[i],pts[i+1]
        ex,ey=x1-x0,y1-y0
        den=d[0]*ey-d[1]*ex
        if abs(den)<1e-12: continue
        t=(x0*ey-y0*ex)/den; s=(x0*d[1]-y0*d[0])/den
        if 0<=s<=1: ts.append(t)
    if len(ts)<2: return c,c,c
    return ll((d[0]*min(ts),d[1]*min(ts)),o), c, ll((d[0]*max(ts),d[1]*max(ts)),o)
def r6(p): return [round(p[0],6),round(p[1],6)]

cards = {
 'muriwai': dict(name='Muriwai Golf Links', short='Muriwai', region='West Auckland', source='muriwai.cw.golf.co.nz/course-details',
   par=[4,5,3,4,4,5,4,3,4,4,3,5,4,5,4,4,3,4],
   tees=[
    dict(id='woodhill',name='Woodhill',color='#1b1b1b',cr=73.6,slope=129,si=[5,17,11,1,7,13,3,15,9,10,14,12,2,16,6,8,18,4],m=[374,461,186,410,388,501,378,154,350,387,157,454,356,451,392,326,114,388]),
    dict(id='motutara',name='Motutara',color='#1f5fbf',cr=71.8,slope=128,si=[5,17,11,1,7,13,3,15,9,10,14,12,2,16,6,8,18,4],m=[333,450,174,371,365,488,362,144,333,323,146,447,319,443,382,317,106,373]),
    dict(id='muriwai',name='Muriwai',color='#f2f2f2',cr=68.9,slope=121,si=[5,13,9,11,1,15,3,7,17,4,12,10,14,18,6,2,16,8],m=[333,420,155,272,388,400,332,154,225,323,146,454,269,404,288,326,106,327]),
    dict(id='oaia',name='Oaia',color='#e0b400',cr=68.2,slope=120,si=[5,17,11,1,7,13,3,15,9,10,14,12,2,16,6,8,18,4],m=[274,420,155,329,345,400,332,125,304,282,132,400,297,404,288,293,98,327]),
    dict(id='gannet',name='Gannet',color='#d33',cr=65.9,slope=114,par=[4,4,3,4,4,5,4,3,4,4,3,5,4,4,4,4,3,4],si=[7,3,15,11,1,9,5,17,13,12,16,10,6,2,14,8,18,4],m=[274,326,155,272,345,375,332,125,225,282,132,373,269,336,272,252,98,303]),
   ]),
 'helensville': dict(name='Helensville Golf Club', short='Helensville', region='Kaipara / North-West Auckland', source='helensville.cw.golf.co.nz/course-details',
   par=[5,3,4,4,4,3,4,5,3,4,4,4,3,4,5,5,3,4],
   tees=[
    dict(id='blue',name='Blue',color='#1f5fbf',cr=70.9,slope=128,si=[17,11,3,7,13,5,9,1,15,12,18,4,14,2,6,10,16,8],m=[455,163,362,388,335,173,327,497,154,333,319,337,197,385,461,490,139,326]),
    dict(id='white',name='White',color='#f2f2f2',cr=69.6,slope=124,si=[17,11,3,7,13,5,9,1,15,12,18,4,14,2,6,10,16,8],m=[420,146,342,380,320,163,289,464,138,326,314,333,177,371,454,485,130,315]),
    dict(id='bronze',name='Bronze',color='#b0753a',cr=68.6,slope=118,par=[5,3,4,4,4,3,4,5,3,4,4,4,3,5,5,5,3,4],si=[17,11,3,7,13,5,9,1,15,12,18,4,14,2,6,10,16,8],m=[410,146,342,380,320,120,289,446,138,326,314,306,177,385,399,388,130,315]),
    dict(id='yellow',name='Yellow',color='#e0b400',cr=68.0,slope=116,si=[17,9,3,5,11,15,7,1,13,8,12,6,16,2,14,18,10,4],m=[410,133,336,382,300,120,289,446,138,308,310,306,148,385,399,388,124,315]),
   ]),
 'mangawhai': dict(name='Mangawhai Golf Club', short='Mangawhai', region='Mangawhai Heads, Northland', source='mangawhai.cw.golf.co.nz/course-details',
   par=[5,4,4,3,4,3,4,4,5,4,3,5,3,4,4,4,3,5],
   tees=[
    dict(id='blue',name='Blue',color='#1f5fbf',cr=70.6,slope=131,si=[17,1,7,15,5,11,3,13,9,18,12,2,16,6,14,4,10,8],m=[441,387,324,146,349,185,377,343,461,296,163,474,135,303,322,347,181,489]),
    dict(id='white',name='White',color='#f2f2f2',cr=68.3,slope=120,si=[17,1,13,15,7,9,3,11,5,16,10,6,12,4,18,2,8,14],m=[428,339,292,131,322,171,320,322,453,288,139,431,127,287,285,329,162,426]),
    dict(id='red',name='Red',color='#d33',cr=65.5,slope=113,si=[17,3,7,15,1,11,5,13,9,18,12,4,16,6,14,2,10,8],m=[408,294,257,121,282,136,300,294,431,270,123,401,109,264,238,264,152,368]),
   ]),
  'royalwellington': dict(name='Royal Wellington Golf Club (Heretaunga)', short='Royal Wellington', region='Heretaunga, Upper Hutt', source='royalwellington.com/course + slope PDFs (eff. 25 Mar 2025)',
   par=[4,5,3,5,4,4,4,3,4,5,3,4,4,4,4,3,4,5],
   tees=[
    dict(id='black',name='Black',color='#1b1b1b',cr=75.2,slope=138,m=[369,553,193,499,443,367,360,157,396,512,185,376,377,300,477,215,325,497]),
    dict(id='blue',name='Blue',color='#1f5fbf',cr=72.5,slope=132,m=[346,524,167,468,372,362,355,153,391,460,179,356,371,299,404,179,322,464]),
    dict(id='white',name='White',color='#f2f2f2',cr=70.5,slope=131,m=[346,452,155,458,347,335,324,130,359,436,155,342,353,275,381,155,299,457]),
    dict(id='green',name='Green',color='#2e9e4f',cr=67.3,slope=117,m=[369,553,119,410,305,315,277,108,326,392,118,318,311,241,346,115,240,427]),
   ]),
}
RW_SI=[13,5,17,3,1,9,11,15,7,12,10,2,6,18,4,14,16,8]
for t in cards['royalwellington']['tees']: t['si']=RW_SI

out={}
for cid,c in cards.items():
    F=raw[cid]
    holes={int(f['ref']):f for f in F if f['k']=='hole'}
    greens=[f['p'] for f in F if f['k']=='green' and len(f['p'])>3]
    teesP=[f['p'] for f in F if f['k']=='tee' and len(f['p'])>3]
    hl=[]
    for n in range(1,19):
        h=holes[n]; line=h['p']; end=line[-1]
        g=min(greens,key=lambda p: dist(centroid(p),end))
        gd=dist(centroid(g),end)
        prev=line[-2]
        f,m,b=fmb(g,prev)
        length=sum(dist(line[i],line[i+1]) for i in range(len(line)-1))
        flags=[]
        if gd>25: flags.append('green match uncertain')
        card_back=c['tees'][0]['m'][n-1]
        if abs(length-card_back)/card_back>0.15: flags.append(f'OSM line {length:.0f}m vs card {card_back}m')
        if int(h.get('par') or 0)!=c['par'][n-1]: flags.append(f"OSM par {h.get('par')} vs card {c['par'][n-1]}")
        hl.append(dict(n=n,par=c['par'][n-1],line=[r6(p) for p in line],tee=r6(line[0]),
             green=dict(front=f,middle=m,back=b,poly=[r6(p) for p in g]),
             osmLen=round(length),flags=flags))
        print(cid,n,round(length),card_back,round(dist(f,b)),'m deep',flags)
    feats={k:[[r6(p) for p in f['p']] for f in F if f['k']==k and len(f['p'])>2] for k in ['bunker','water','tee','fairway','green']}
    feats['course']=[[r6(p) for p in f['p']] for f in F if f['k']=='course']
    out[cid]=dict(id=cid,**{k:c[k] for k in ['name','short','region','source']},
        tees=[dict(t, par=t.get('par',c['par'])) for t in c['tees']],
        holes=hl, features=feats)
# manual fixes
h=out['mangawhai']['holes'][10]; a,b=h['line'][-1],h['line'][-2]; L=dist(a,b); t=163/L
h['tee']=[round(a[0]+(b[0]-a[0])*t,6),round(a[1]+(b[1]-a[1])*t,6)]; h['line']=[h['tee'],a]
h['flags']=['Tee position estimated (OSM still shows an older par-4 routing); green from OSM']
out['helensville']['holes'][5]['flags']=[]
for h in out['royalwellington']['holes']: h['flags']=[]  # OSM lines start at ~White tees; longer tees are projected back in the app

# Courses known only from Tangent Golf rounds (no OSM mapping yet): straight tee->pin lines, circular greens.
for cid,c in json.load(open(os.path.join(ROOT,'data','tangent_courses.json'))).items():
    hl=[]
    for n,tla,tlo,pla,plo,rad_m in c['geo']:
        tee,pin=[tla,tlo],[pla,plo]
        v=xy(tee,pin); L=math.hypot(*v); u=(v[0]/L,v[1]/L)
        front=ll((u[0]*rad_m,u[1]*rad_m),pin); back=ll((-u[0]*rad_m,-u[1]*rad_m),pin)
        poly=[ll((rad_m*math.cos(a*math.pi/8),rad_m*math.sin(a*math.pi/8)),pin) for a in range(17)]
        card=c['tees'][0]['m'][n-1]
        flags=['Approximate map: tee and green centre from Tangent GPS, no hazards mapped']
        print(cid,n,round(L),card)
        hl.append(dict(n=n,par=c['par'][n-1],line=[r6(tee),r6(pin)],tee=r6(tee),
             green=dict(front=front,middle=r6(pin),back=back,poly=poly),osmLen=round(L),flags=flags))
    out[cid]=dict(id=cid,**{k:c[k] for k in ['name','short','region','source']},
        tees=[dict(t,par=t.get('par',c['par'])) for t in c['tees']],holes=hl,
        features={k:[] for k in ['bunker','water','tee','fairway','green','course']})
json.dump(out,open(os.path.join(ROOT,'docs','courses.json'),'w'),separators=(',',':'))
print(os.path.getsize(os.path.join(ROOT,'docs','courses.json')))
