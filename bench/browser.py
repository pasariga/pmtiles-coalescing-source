import urllib.request as U,tarfile,io,threading,hashlib,re,json,sys,os
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright
def get(u):return U.urlopen(u,timeout=30).read()
def pkg(url,name):return tarfile.open(fileobj=io.BytesIO(get(url)),mode='r:gz').extractfile('package/'+name).read()
base='https://raw.githubusercontent.com/protomaps/PMTiles/fb83b768c4f5e42c1c4f083cbee7157a8ad4918a/spec/v3/'
files={'/lib.js':pkg('https://registry.npmjs.org/pmtiles/-/pmtiles-4.5.0.tgz','dist/pmtiles.js'),'/leaf.js':pkg('https://registry.npmjs.org/leaflet/-/leaflet-1.9.4.tgz','dist/leaflet.js'),'/leaf.css':pkg('https://registry.npmjs.org/leaflet/-/leaflet-1.9.4.tgz','dist/leaflet.css'),'/adapter.js':(Path(__file__).resolve().parents[1]/'coalescing.mjs').read_bytes().replace(b'import { EtagMismatch, FetchSource } from "pmtiles";',b'const { EtagMismatch,FetchSource }=pmtiles;')}
for name,src in [('stamen','stamen_toner(raster)CC-BY+ODbL_z3.pmtiles'),('usgs','usgs-mt-whitney-8-15-webp-512.pmtiles')]:files['/'+name]=get(base+src)
files['/']=b'<meta charset="utf-8"><link rel="stylesheet" href="/leaf.css"><style>html,body,#map{height:100%;margin:0}</style><div id="map"></div><script src="/leaf.js"></script><script src="/lib.js"></script>'
runs=[]
class H(BaseHTTPRequestHandler):
 def do_GET(self):
  if self.path not in files:self.send_error(404);return
  b=files[self.path];r=self.headers.get('Range');end=len(b);start=0
  if r:
   a,z=re.fullmatch(r'bytes=(\d+)-(\d+)',r).groups();start=int(a);end=min(end,int(z)+1);assert 0<=start<end; runs.append((self.path,start,end))
  self.send_response(206 if r else 200)
  if r:self.send_header('Content-Range',f'bytes {start}-{end-1}/{len(b)}');self.send_header('ETag','"fixture"')
  if self.path.endswith('.js'):self.send_header('Content-Type','text/javascript')
  if self.path.endswith('.css'):self.send_header('Content-Type','text/css')
  if self.path=='/':self.send_header('Content-Type','text/html')
  self.send_header('Content-Length',str(end-start));self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(b[start:end])
 def log_message(self,*a):pass
s=ThreadingHTTPServer(('127.0.0.1',0),H);threading.Thread(target=s.serve_forever,daemon=True).start()
js="""async ([name,mode])=>{const {CoalescingSource,VerifiedHttpSource}=await import('/adapter.js');const native=new pmtiles.FetchSource(location.origin+'/'+name);
const src=mode?new CoalescingSource(new VerifiedHttpSource(location.origin+'/'+name),{dedupeInFlight:mode===2}):native; const p=new pmtiles.PMTiles(src);const h=await p.getHeader();
const map=L.map('map',{zoomAnimation:false,fadeAnimation:false,zoomControl:false}).setView([(h.minLat+h.maxLat)/2,(h.minLon+h.maxLon)/2],h.maxZoom);
const result=[];const layer=pmtiles.leafletRasterLayer(p, {maxZoom:h.maxZoom,tileSize:256});
let errs=0;layer.on('tileerror',()=>errs++);const ready=()=>new Promise((res,rej)=>{let t=setTimeout(()=>rej(Error('load timeout')),10000);layer.once('load',()=>{clearTimeout(t);res()})});async function frame(move){const r=ready();move();await r;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const imgs=Object.entries(layer._tiles).map(([key,x])=>[key,x.el]).filter(([key,x])=>x.src&&x.src.startsWith('blob:'));const hashes=await Promise.all(imgs.map(async ([key,im])=>{await im.decode();let c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;let ctx=c.getContext('2d');ctx.drawImage(im,0,0);const b=await crypto.subtle.digest('SHA-256',ctx.getImageData(0,0,c.width,c.height).data);return key+":"+[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}));result.push(hashes.sort())}
await frame(()=>layer.addTo(map));for(const [x,y] of [[256,0],[0,256],[-256,0]])await frame(()=>map.panBy([x,y],{animate:false}));return {result,errs}}"""
with sync_playwright() as p:
 br=p.chromium.launch(executable_path=os.environ['CHROMIUM'],args=['--no-sandbox','--disable-dev-shm-usage'])
 for name in ('stamen','usgs'):
  outputs=[]
  for adapter in (0,1,2):
   page=br.new_page(viewport={'width':1024,'height':640});page.goto(f'http://127.0.0.1:{s.server_port}/');runs.clear();out=page.evaluate(js,[name,adapter]);page.close()
   outputs.append(out);print(name,adapter,len(runs),sum(e-b for _,b,e in runs),[len(x) for x in out['result']],out['errs'],flush=True)
  assert outputs[0]==outputs[1]==outputs[2] and any(outputs[0]['result']) and not outputs[0]['errs']
 br.close()
s.shutdown()
