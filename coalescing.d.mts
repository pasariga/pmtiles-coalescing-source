import type { Source, RangeResponse } from 'pmtiles';
type Read = (offset:number,length:number,signal?:AbortSignal,etag?:string)=>Promise<RangeResponse>;
type Joined = Source & {getJoinedBytes: Read};
export declare class VerifiedHttpSource implements Source {
  constructor(url: string | URL);
  getKey(): string;
  getBytes: Read;
  getJoinedBytes: Read;
}
export declare class CoalescingSource implements Source {
  constructor(source:Joined, options?:{maxBatchBytes?:number;trustedRanges?:boolean;dedupeInFlight?:boolean});
  constructor(source:Source, options:{maxBatchBytes?:number;trustedRanges:true});
  getKey():string;
  getBytes:Read;
}
