import { EtagMismatch, FetchSource } from "pmtiles";
// PMTiles Source adapter. Combines only touching/overlapping slices of one Source.
export class CoalescingSource {
  #base; #pending=[]; #limit; #dedupe; #inflight=new Map();
  constructor(source,{maxBatchBytes=1048576,trustedRanges=false,dedupeInFlight=false}={}) {
    if(!Number.isSafeInteger(maxBatchBytes)||maxBatchBytes<=0)throw new RangeError("maxBatchBytes");
    if(typeof source.getJoinedBytes!=="function" && !trustedRanges)throw new TypeError("A verified joined reader or explicit trustedRanges is required");
    if(dedupeInFlight && typeof source.getJoinedBytes!=="function")throw new TypeError("A verified joined reader is required for dedupe");
    this.#base=source;this.#limit=maxBatchBytes;this.#dedupe=dedupeInFlight;
  }
  #key(x){return JSON.stringify([x.etag,x.o,x.l])}
  #unregister(g){for(const k of g.keySet??[])if(this.#inflight.get(k)===g)this.#inflight.delete(k)}
  getKey(){return this.#base.getKey()}
  getBytes(o,l,signal,etag) {
    if(signal?.aborted)return Promise.reject(signal.reason??new DOMException("Aborted","AbortError"));
    if((this.#base.getJoinedBytes && !strong(etag))||!Number.isSafeInteger(o)||o<=0||!Number.isSafeInteger(l)||l<=0||l>this.#limit||!Number.isSafeInteger(o+l))return this.#base.getBytes(o,l,signal,etag);
    return new Promise((res,rej)=>{
      const x={o,l,etag,signal,done:false,g:null};
      function finish(ok,val){
        if(x.done)return; x.done=true;signal?.removeEventListener("abort",onAbort);(ok?res:rej)(val);
      }
      const onAbort=()=>{finish(false,signal.reason??new DOMException("Aborted","AbortError"));if(x.g){const i=x.g.indexOf(x);if(i!==-1)x.g.splice(i,1);if(!x.g.length){this.#unregister(x.g);x.g.controller.abort()}}};
      x.finish=finish;signal?.addEventListener("abort",onAbort,{once:true});
      const g=this.#dedupe && strong(etag) && this.#inflight.get(this.#key(x));
      if(g && !g.controller.signal.aborted){x.g=g;g.push(x);return}
      if(!this.#pending.length)queueMicrotask(()=>this.#flush());this.#pending.push(x);
    });
  }
  #flush(){
    const q=this.#pending;this.#pending=[]; const versions=new Map();
    for(const x of q){if(x.done)continue;if(!versions.has(x.etag))versions.set(x.etag,[]);versions.get(x.etag).push(x)}
    for(const xs of versions.values()){
      let g;
      for(const x of xs.sort((a,b)=>a.o-b.o)){
        if(!g||x.o>g.end||Math.max(g.end,x.o+x.l)-g.o>this.#limit){
          if(g)this.#read(g);g=[];g.o=x.o;g.end=x.o;
        }
        g.end=Math.max(g.end,x.o+x.l);g.push(x);
      }
      if(g)this.#read(g);
    }
  }
  async #read(g) {
    if(g.length===1&&!this.#dedupe){const x=g[0];try{x.finish(true,await this.#base.getBytes(x.o,x.l,x.signal,x.etag))}catch(e){x.finish(false,e)}return}
    g.controller=new AbortController();for(const x of g)x.g=g;
    if(this.#dedupe){g.keySet=new Set();for(const x of g)if(strong(x.etag)){const k=this.#key(x);g.keySet.add(k);this.#inflight.set(k,g)}}
    const originalReads=()=>Promise.all(g.filter(x=>!x.done).map(async x=>{try{x.finish(true,await this.#base.getBytes(x.o,x.l,x.signal,x.etag))}catch(e){x.finish(false,e)}}));
    try{
      const reader=this.#base.getJoinedBytes??this.#base.getBytes;
      const r=await reader.call(this.#base,g.o,g.end-g.o,g.controller.signal,g[0].etag);
      this.#unregister(g);
      if(r.data.byteLength!==g.end-g.o){
        // Preserve underlying source's native EOF/short-read behaviour per original request.
        await originalReads();return;
      }
      for(const x of g)if(!x.done)x.finish(true,{...r,data:r.data.slice(x.o-g.o,x.o-g.o+x.l)});
     }catch(e){
      this.#unregister(g);
      // pmtiles.FetchSource throws a distinct EtagMismatch subclass on 416/version changes.
      // Preserve error identity for PMTiles' invalidate-and-retry path. Never replay aborted groups.
      if(!(e instanceof EtagMismatch) && !g.controller.signal.aborted){await originalReads();return}
      for(const x of g)x.finish(false,e)
    }
  }
}

const strong=tag=>typeof tag==="string" && /^"[^"\r\n]*"$/.test(tag);
// Public HTTP archives only. No custom headers/credentials; never join without a strong ETag.
// Strict checks apply only to joined reads. Ordinary requests stay under pmtiles.FetchSource.
export class VerifiedHttpSource {
  #base; #url;
  constructor(url){const u=new URL(url);if(!["http:","https:"].includes(u.protocol)||u.username||u.password)throw new TypeError("Public HTTP URL required");this.#url=u.href;this.#base=new FetchSource(u.href,new Headers(),"omit")}
  getKey(){return this.#base.getKey()}
  getBytes(...args){return this.#base.getBytes(...args)}
  async getJoinedBytes(o,l,signal,tag){
    if(!strong(tag))throw new RangeError("Strong ETag required");
    const end=o+l-1;
    const r=await fetch(this.#url,{headers:{Range:"bytes="+o+"-"+end},credentials:"omit",cache:this.#base.mustReload?"reload":this.#base.chromeWindowsNoCache?"no-store":undefined,signal});
    const h=r.headers,cr=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(h.get("Content-Range")??"");
    if(r.status!==206||h.get("ETag")!==tag||!cr||Number(cr[1])!==o||Number(cr[2])!==end||!Number.isSafeInteger(Number(cr[3]))||Number(cr[3])<=end||(h.get("Content-Encoding")??"identity").toLowerCase()!=="identity"){
      await r.body?.cancel();throw new RangeError("Unverified range; use original reads");
    }
    const data=await r.arrayBuffer();return {data,etag:tag,cacheControl:h.get("Cache-Control")||undefined,expires:h.get("Expires")||undefined};
  }
}
