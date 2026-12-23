// For made-up hits only (the seed, the screens' states and tests): the page is paired with the
// names the hit itself carries, as for a reader who came from outside the instance. Ingest builds
// the pairs itself, since R411 and R412 can give them other names.
import type { CountedHit, PairNames } from "./types";

export function withPairs(
  hit: Omit<CountedHit, "pairs"> & { readonly pairs?: PairNames },
): CountedHit {
  const { referrer, campaign, country } = hit;
  return {
    ...hit,
    pairs: hit.pairs ?? { referrer, campaign: campaign === "" ? null : campaign, country },
  };
}
