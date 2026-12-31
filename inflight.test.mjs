import test from 'node:test';
import assert from 'node:assert/strict';
import {CoalescingSource} from './coalescing.mjs';
import {EtagMismatch} from 'pmtiles';
const bytes=Uint8Array.from({length:128},(_,i)=>i).buffer;
function setup(){
 const joined=[], native=[];
 const src={getKey:()=> 'test',
  getJoinedBytes(o,l,s,t){return new Promise((resolve,reject)=>{
   joined.push({o,l,s,t,resolve:()=>resolve({data:bytes.slice(o,o+l),etag:t}),reject});
   s.addEventListener('abort',()=>reject(s.reason),{once:true});
  })},
  async getBytes(o,l,s,t){native.push({o,l,s,t});return {data:bytes.slice(o,o+l),etag:t}}
 };
 return {c:new CoalescingSource(src,{dedupeInFlight:true}),joined,native};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('explicit opt-in requires a joined reader',()=>assert.throws(()=>new CoalescingSource({getBytes(){}},{trustedRanges:true,dedupeInFlight:true}),TypeError));
test('cross-turn exact keys share only while pending, independent buffers',async()=>{
 const {c,joined}=setup(),a=c.getBytes(10,3,undefined,'"v1"');await tick();
 const b=c.getBytes(10,3,undefined,'"v1"');assert.equal(joined.length,1);joined[0].resolve();
 const [x,y]=await Promise.all([a,b]);assert.deepEqual([...new Uint8Array(x.data)],[10,11,12]);assert.deepEqual(x,y);assert.notEqual(x.data,y.data);
 new Uint8Array(x.data)[0]=99;assert.equal(new Uint8Array(y.data)[0],10);
 const z=c.getBytes(10,3,undefined,'"v1"');await tick();assert.equal(joined.length,2);joined[1].resolve();await z;
});
test('different validators, lengths, offsets and weak tags never share',async()=>{
 const {c,joined,native}=setup();let a=c.getBytes(10,3,undefined,'"v1"');await tick();
 let b=c.getBytes(10,3,undefined,'"v2"'),d=c.getBytes(10,4,undefined,'"v1"'),e=c.getBytes(20,3,undefined,'"v1"');
 let f=c.getBytes(10,3,undefined,'W/"v1"'),g=c.getBytes(10,3,undefined,'W/"v1"');await tick();
 assert.equal(joined.length,4);assert.equal(native.length,2);joined.forEach(x=>x.resolve());await Promise.all([a,b,d,e,f,g]);
});
test('one abort does not cancel another; all abort unregisters and permits retry',async()=>{
 const {c,joined}=setup(),aa=new AbortController(),bb=new AbortController();
 let a=c.getBytes(1,2,aa.signal,'"v"');await tick();let b=c.getBytes(1,2,bb.signal,'"v"');
 const ra=assert.rejects(a),rb=assert.rejects(b);aa.abort();assert.equal(joined[0].s.aborted,false);bb.abort();assert.equal(joined[0].s.aborted,true);await Promise.all([ra,rb]);
 let d=c.getBytes(1,2,undefined,'"v"');await tick();assert.equal(joined.length,2);joined[1].resolve();await d;
});
test('ordinary joined failure falls back independently; later calls do not join fallback',async()=>{
 const {c,joined,native}=setup();let a=c.getBytes(1,2,undefined,'"v"');await tick();let b=c.getBytes(1,2,undefined,'"v"');
 joined[0].reject(new Error('invalid range'));await Promise.all([a,b]);assert.equal(native.length,2);
 let d=c.getBytes(1,2,undefined,'"v"');await tick();assert.equal(joined.length,2);joined[1].resolve();await d;
});
test('etag mismatch propagates identity and is not retried',async()=>{
 const {c,joined,native}=setup();let a=c.getBytes(1,2,undefined,'"v"');await tick();let b=c.getBytes(1,2,undefined,'"v"');
 let err=new EtagMismatch(), ra=assert.rejects(a,e=>e===err),rb=assert.rejects(b,e=>e===err);joined[0].reject(err);await Promise.all([ra,rb]);assert.equal(native.length,0);
});
