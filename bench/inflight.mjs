import {PMTiles,FetchSource,tileIdToZxy} from 'pmtiles';
import {CoalescingSource,VerifiedHttpSource} from '../coalescing.mjs';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const file=readFileSync(process.argv[2]??(()=>{throw Error('Pass the pinned Stamen archive path')})());
assert.equal(createHash('sha256').update(file).digest('hex'),'b96efe3ea10b98632c0c0dc229d000b604ebdad6b2f1321ea11d9de931df1ce5');
for(const mode of ['native','coalescing','dedupe']){
 let start,release,gate=new Promise(r=>release=r),started=new Promise(r=>start=r),tileOffset=Infinity,requests=[];
 const server=createServer(async(req,res)=>{
  const m=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range??'');if(!m){res.writeHead(400).end();return}
  const lo=Number(m[1]),hi=Math.min(Number(m[2]),file.length-1);
  requests.push([lo,hi+1-lo]);
  if(lo>=tileOffset){start();await gate}
  res.writeHead(206,{'Content-Range':`bytes ${lo}-${hi}/${file.length}`,'Content-Length':hi+1-lo,'ETag':'"fixture"','Cache-Control':'no-store'});
  res.end(file.subarray(lo,hi+1));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const url='http://127.0.0.1:'+server.address().port+'/archive';
  const src=mode==='native'?new FetchSource(url):new CoalescingSource(new VerifiedHttpSource(url),{dedupeInFlight:mode==='dedupe'});
  const p=new PMTiles(src),h=await p.getHeader();tileOffset=h.tileDataOffset;
  let a=p.getZxy(...tileIdToZxy(21));
  await Promise.race([started,new Promise((_,r)=>setTimeout(()=>r(Error('no payload')),3000).unref())]);
  let b=p.getZxy(...tileIdToZxy(39));await new Promise(r=>setTimeout(r,75));release();
  const [x,y]=await Promise.all([a,b]);assert(x&&y);assert.deepEqual(Buffer.from(x.data),Buffer.from(y.data));
  const payload=requests.filter(([o])=>o>=tileOffset);assert.equal(payload.length,mode==='dedupe'?1:2);
  console.log(JSON.stringify({mode,requests:requests.length,payload,bytes:x.data.byteLength}));
 }finally{release();await new Promise(r=>server.close(r))}
}
