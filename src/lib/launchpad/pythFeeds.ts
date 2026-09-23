// Pyth price-feed IDs, per quote asset. THE OTHER HALF OF THE PYTH INTEGRATION.
//
// ── WHY THIS FILE EXISTS AND IS EMPTY ──
// scripts/pull-pyth-calibrations.ts can fetch a price the moment an API key
// exists. It cannot know WHICH FEED to fetch for APPLX, and no key answers
// that. resolvers.ts records what happens when you guess by ticker instead:
//
//   "A price source must be addressed by something that IDENTIFIES the asset —
//    a feed id, a contract address — never by ticker symbol. Tickers are not
//    unique: the token sync carries two rows symbolled 'SOL', priced
//    $0.0000002886 and $101.73, and neither is Solana."
//
// So the puller refuses any asset that is not in this map. An absent entry
// means "no verified feed", which is an honest exclusion; a guessed entry
// would be a fabricated price wearing a feed id's clothes.
//
// ── HOW TO POPULATE ──
// Feed ids come from https://pyth.network/developers/price-feed-ids (or the
// Hermes /v2/price_feeds endpoint). Match on the ASSET, not the symbol, and
// record where each id came from. A 64-hex id with no 0x prefix is the
// canonical form; the puller normalises either.
//
// Expect partial coverage and DO NOT paper over it. Pyth carries the major
// equities and metals; most of the 51 memecoins in PUMP_PAIRS have no feed at
// all, and those rows stay unpriced rather than being filled from a thinner
// source that happens to return a number.

export type PythFeedEntry = {
  /** 64-hex Pyth price-feed id. */
  readonly feedId: string;
  /** Where this id was read from, and when — the same provenance rule the
   *  quote registry's `verification` field carries. */
  readonly source: string;
  readonly checkedOn: string;
};

/** quote-asset key (as in PUMP_PAIRS) -> Pyth feed. Empty until populated. */
export const PYTH_FEEDS: Readonly<Record<string, PythFeedEntry>> = {
  // Example of the shape — SOL is already calibrated as a native reserve and
  // does not need a feed, so this is documentation rather than a live entry:
  //
  // "solana:applx": {
  //   feedId: "<64 hex chars>",
  //   source: "pyth.network/developers/price-feed-ids (Equity.US.AAPL/USD)",
  //   checkedOn: "2026-09-23",
  // },
};

/** Normalise `0x…` / bare hex to the bare lowercase form Hermes expects. */
export function normaliseFeedId(id: string): string {
  return (id.startsWith("0x") ? id.slice(2) : id).toLowerCase();
}
