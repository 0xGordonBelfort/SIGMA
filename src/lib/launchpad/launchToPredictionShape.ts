// launchToPredictionShape — adapter that converts a FakeSigmaLaunch
// into the LivePredictionCardData shape so we can reuse the
// MarketChatNewsPanel (and any future prediction-market-shaped
// social components) on the launchpad page without forking.
//
// Why an adapter vs duplicating the chat panel:
//   • The chat panel is 700+ lines of carefully-tuned UX (PFP
//     monograms, @-mentions, likes, reposts, threaded replies,
//     auto-scroll, soft simulator). Duplicating it would mean
//     every future improvement has to land in two places.
//   • The chat panel only reads 5 fields off `market`:
//     `id`, `category`, `displayNumber`, `heartCount`,
//     `recentActivity`. All are trivially synthesizable from a
//     FakeSigmaLaunch.
//   • The chat is keyed by `market.id` for its seed RNG — passing
//     the launch's `mint` here means each token has its own
//     deterministic chat thread, keyed independently from any
//     prediction market that shared the same id by accident.
//
// Synthesized fields:
//   • category = "CRYPTO" — drives the chat seed pool ("loading
//     up at this level", "TA is screaming bullish", etc.) which
//     reads naturally for token launches.
//   • heartCount = launch.holders — the holder count is the
//     closest existing "engagement" signal we have. When real
//     hearts ship for launches they replace this seed.
//   • recentActivity = [] — the panel interleaves recent bets
//     into the chat. We don't have trade activity in scope here;
//     when the indexer surfaces it via /api/launchpad/[mint]/chart
//     or similar we can synthesize a few entries.
//
// Mint pubkeys are 32-44 chars of base58, which is a fine seed
// for the chat panel's `for i in id` hash. Same determinism
// guarantee predictions get.

import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";

/**
 * The token facts a creator-token subject carries that the prediction
 * shape has NO field for — ticker, mint, and the market cap a 📣 call is
 * being made at.
 *
 * Why it rides along on the adapter's output instead of a separate prop on
 * every consumer: five surfaces already hand `launchToPredictionShape(launch)`
 * to MarketEngagementRow / MarketQuoteComposer (FeedTabs, PostCard,
 * ModalRightColumn, TokenChatHoldersPanel, TradeViewV2's TokenHeader). Adding
 * a parallel `callSubject` prop would mean the same launch → subject mapping
 * repeated at each one, and any site that forgot it would silently fall back
 * to "no market cap". One adapter, one source of truth, zero host edits.
 */
export interface TokenSubjectFacts {
  mint: string;
  name: string;
  /** Normalized with the leading `$` — "$BREAD". */
  ticker: string;
  imageUrl: string | null;
  /**
   * REAL market cap in USD, straight off the launch the calling surface is
   * ALREADY rendering (serializeForCard writes
   * `row.marketCapUsd ? Number(row.marketCapUsd) : 0`, so a real TokenLaunch
   * with no indexed cap arrives here as 0).
   *
   * 0 means NO market cap is on record. Read sites must SAY SO — never print
   * "$0" as though it were a measurement. It is also exactly what POST
   * /api/callouts will stamp on the Callout row for that mint (it re-reads
   * `TokenLaunch.marketCapUsd` itself and falls back to 0), so the composer
   * showing "no market cap on record" is a truthful preview of the record
   * that gets written.
   */
  marketCapUsd: number;
}

/**
 * A prediction-card payload that MAY also carry token facts. Only
 * `launchToPredictionShape` sets `tokenSubject`; markets that come from
 * /api/prediction-markets leave it undefined, which is the discriminator
 * the quote/call composer uses to decide whether a YES/NO readout is real.
 */
export type MarketOrTokenSubject = LivePredictionCardData & {
  tokenSubject?: TokenSubjectFacts;
};

/** Build a synthetic LivePredictionCardData from a FakeSigmaLaunch
 *  so the launchpad's right rail can render the same
 *  MarketChatNewsPanel the predictions page uses. */
export function launchToPredictionShape(
  launch: FakeSigmaLaunch
): MarketOrTokenSubject {
  // Match the prediction card's `slug` shape (URL-safe) so any
  // downstream link generation doesn't choke. Prefix with `t-` to
  // namespace token chats vs market chats in case the chat panel
  // ever shares state across surfaces.
  const slug = `t-${launch.ticker.toLowerCase()}-${launch.mint.slice(0, 8)}`;

  return {
    id: launch.mint,
    slug,
    // The chat panel renders `question` only as the modal title in
    // some surfaces; in the right rail it's unused. Set to a
    // sensible default so any sibling component that does read it
    // sees the token's name.
    question: launch.name,
    imageUrl: launch.imageUrl,
    // CRYPTO category steers the seed pool toward token-shaped
    // chat lines ("whales accumulating on chain", "loading up at
    // this level"). Better than GENERAL which has bland fallbacks.
    category: "CRYPTO",
    // No backend-set display number for launches; the chat panel's
    // resolveDisplayNumber falls back to a deterministic short
    // hash of `id`, which works fine for tokens.
    displayNumber: null,
    // No admin-configured override yet; the chat panel falls back
    // to resolveDiamondReward(id) which we ALSO call directly on
    // the cue card. Same number both places.
    diamondReward: null,
    // Cold-render heart seed. Tri-state via launch.heartCount (same
    // contract as athUsd — see FakeSigmaLaunch):
    //   • null (REAL TokenLaunch rows) → seed 0: holders labeled as
    //     likes was a real number under a WRONG label; the engagement
    //     row hydrates the true count from GET /engagement on mount.
    //   • number → explicit, pass through.
    //   • undefined (legacy fixtures) → keep the holders proxy so
    //     demo cards don't go blank.
    heartCount:
      launch.heartCount === null ? 0 : launch.heartCount ?? launch.holders,
    replyCount: 0,
    repostCount: 0,
    bookmarkCount: 0,
    shareCount: 0,
    marketType: "BINARY",
    // closesAt is unused by the chat panel directly but the
    // LivePulseDot child reads it. Tokens don't "close" — they
    // graduate or just keep trading — so we set a far-future
    // timestamp so the pulse stays lit. Drops away once we plumb
    // a real "is trading" signal through.
    closesAt: new Date(Date.now() + 365 * 86_400_000).toISOString(),
    // Volume in USDC — the chat panel's footer surface doesn't
    // read this, but other prediction-shaped consumers might.
    // Pass the launch's volume figure through.
    volumeUsdc: String(launch.volumeUsd24h ?? 0),
    liquidityUsdc: null,
    // A TOKEN HAS NO OUTCOMES. Read sites MUST gate any YES/NO readout on
    // `outcomes.length >= 2` — `pricePct(undefined)` returns 0, so an
    // ungated row renders "YES 0% NO 0%" on a token, which is an invented
    // prediction-market price. (That is the bug that got 📣 Call pulled off
    // the For You creator-token tab; see MarketQuoteComposer.)
    outcomes: [],
    topTraders: [],
    // No bet/trade activity interleaved into chat for this slice
    // — the indexer's trade feed will eventually populate this.
    recentActivity: [],
    chartSeries: [],
    // Everything the prediction shape structurally cannot hold. This is what
    // lets the quote/call composer show WHAT is being called and AT WHAT
    // market cap instead of a fabricated YES/NO split.
    tokenSubject: {
      mint: launch.mint,
      name: launch.name,
      ticker: launch.ticker.startsWith("$")
        ? launch.ticker
        : `$${launch.ticker}`,
      imageUrl: launch.imageUrl,
      marketCapUsd: launch.marketCapUsd,
    },
  };
}
