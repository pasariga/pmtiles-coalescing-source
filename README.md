# PMTiles coalescing source

An experimental, opt-in byte source for public PMTiles archives. Several concurrent tile reads often point to adjacent bytes. It forwards one HTTP range request for a touching run and splits the verified response back into independent buffers. It never joins over a hole or caches tile bodies. This is not a new map renderer or file format.

Source preview (not published to npm): `npm install github:pasariga/pmtiles-coalescing-source`. For reproducible builds, append `#<commit-sha>`.

```js
import { PMTiles, Protocol } from "pmtiles";
import { CoalescingSource, VerifiedHttpSource } from "pmtiles-coalescing-source";
const archive = new PMTiles(new CoalescingSource(
  new VerifiedHttpSource("https://tiles.example.org/basemap.pmtiles")
));
const protocol = new Protocol();
protocol.add(archive);
maplibregl.addProtocol("pmtiles", protocol.tile);
// In the style: {type:"vector",url:"pmtiles://https://tiles.example.org/basemap.pmtiles"}
```

Only pmtiles@4.5.0 is validated. Keep its peer module identity consistent. Construct one source per public archive. The verified HTTP source uses credentials:omit, no custom headers, and does not manage sign-in, cookies, writable archives, multiplexing multiple files, or a persistent cache. Serve an identity representation without HTTP Content-Encoding and expose Content-Range and ETag via CORS (plus Content-Encoding if configured). Header/initial directory uses native pmtiles behavior. Without a strong ETag no batch is attempted. Joined reads require HTTP 206, exact returned interval and compatible total length, matching strong ETag, identity encoding, and exact payload length. On an unsupported or ambiguous joined read, unresolved members retry individually under native behavior; this may cost one extra request. Browser caching, real provider RTT and concurrency can change performance or chargeable operations. No claim of latency improvement.

Batches close after one microtask, no fixed millisecond timer. Aborting a member does not cancel other live members; if all abort, the in-flight combined fetch is cancelled. Single calls preserve the original signal. maxBatchBytes defaults to 1 MiB and limits combined requests, not original standalone reads. Copies can cost CPU/memory; use native PMTiles if concurrent requests are sparse. For a controlled in-memory/file source that guarantees exact, stable byte slices and stable request options, opt in with `new CoalescingSource(source,{trustedRanges:true})`. Do **not** use trustedRanges to bypass checking an HTTP endpoint.

For local validation: `npm ci --ignore-scripts && npm test && npm run typecheck`. No fixtures or upstream runtime bundled in the package. Background: [PMTiles discussion #465](https://github.com/protomaps/PMTiles/discussions/465). If you already use [loaders.gl PMTilesSource](https://loaders.gl/docs/modules/tiles/pmtiles/api-reference/pmtiles-source), prefer its maintained integration unless you specifically need this adapter's behavior. The published @loaders.gl/tiles 5.0.11 also coalesces via RangeRequestScheduler and wraps a native PMTiles instance. In that version its byte source returns data alone; this preview is a narrower option for retaining the PMTiles peer path for strong ETag invalidation, cache metadata and individual fallback. Coalescing itself is not new, and the results below compare against native FetchSource, not loaders.gl. This is not affiliated with or endorsed by PMTiles.

## Reproduced browser workload

A local HTTP origin serving the upstream spec archives and real Leaflet 1.9.4 + pmtiles 4.5.0 raster plugin on headless Chromium 158, 1024×640 pixels. The same initial view and three 256-pixel pans (east, south, west), no animation or persistent HTTP caching. Stamen toner: 26 to 9 GET ranges, both 268,512 response body bytes. USGS Mt. Whitney: 25 to 8, both 893,070 bytes. All four snapshots matched by tile coordinate and decoded pixels; zero tile errors. These counts include the header. Sparse/single reads need not improve; slow or nonconforming servers may pay for a rejected combined request before fallback. This is not a MapLibre, mobile, provider-cost or latency benchmark.

To repeat: install Python Playwright and a compatible Chromium; run `CHROMIUM=/path/to/chromium python bench/browser.py`. The script downloads pinned public upstream test data and browser JS into memory; no third-party archives ship here. Its local HTTP server exposes only the in-memory fixtures. Browser verification rewires the adapter's single peer import to the official UMD global so both sides use the same classes.

## Optional in-flight deduplication

For a verified joined reader, opt in explicitly:

```js
const source = new CoalescingSource(new VerifiedHttpSource(url), {
  dedupeInFlight: true
});
```

This shares an exact `[strong ETag, offset, length]` request with callers that arrive while its underlying read is still pending, including callers in a later event-loop turn. Different ranges, tags, weak/missing tags and oversized reads never share. Completed results are not cached. Each caller receives a separate buffer and can abort independently; the combined read is aborted when its last live caller leaves. A verified joined read is also used for a singleton when opted in, so an unsupported response may cost an extra request before native fallback. Native version errors are preserved. This option is off by default.

A controlled local HTTP test uses the upstream Stamen archive, with two distinct tile coordinates pointing at the same bytes. It holds the first response open before requesting the second tile: native PMTiles and the original batch-only adapter each make two payload requests; the opt-in makes one, with identical decoded bytes. This is a deliberately interleaved workload, not a latency benchmark or a reproduction of the original reporter's unavailable server. The natural Leaflet pan benchmark may show no additional improvement; compare all three modes before enabling it.

```sh
curl -fL 'https://raw.githubusercontent.com/protomaps/PMTiles/fb83b768c4f5e42c1c4f083cbee7157a8ad4918a/spec/v3/stamen_toner(raster)CC-BY+ODbL_z3.pmtiles' -o /tmp/stamen.pmtiles
node bench/inflight.mjs /tmp/stamen.pmtiles
npm test
npm run typecheck
```
