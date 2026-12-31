import { PMTiles, Protocol, type Source, FetchSource } from 'pmtiles';
import { CoalescingSource, VerifiedHttpSource } from 'pmtiles-coalescing-source';
const verified = new VerifiedHttpSource('https://example.org/public.pmtiles');
const source: Source = new CoalescingSource(verified);
new Protocol().add(new PMTiles(source));
new CoalescingSource(new FetchSource('mock'), {trustedRanges:true});
// @ts-expect-error A reader with no joined-range contract needs an explicit opt-in.
new CoalescingSource(new FetchSource('mock'));
new CoalescingSource(new VerifiedHttpSource('https://example.org/archive.pmtiles'), {
  dedupeInFlight: true
});
