// fakeLaunchToTv2Token — FakeSigmaLaunch → Tv2TokenData.
//
// WHY THIS FILE EXISTS.
// The live room (the DEX drawer's token detail sheet + the room's own Chart
// mode) must render the DOCK's semi-expanded trading card — DockTokenChartCard
// — rather than a look-alike. That card is not a pure props component: its
// chart leg is DockTokenChartCard → Tv2Chart → useTv2Display → useTv2TokenData,
// and useTv2TokenData reads REACT CONTEXT. Outside <Tv2TokenProvider> it throws
//   "useTv2TokenData must be used inside <Tv2TokenProvider>"
// which is exactly how the first attempt at this died. The dock modal supplies
// that provider from a real serialized launch; the live room's token universe
// is the FakeSigmaLaunch fixture set, so it needs this adapter to build the
// SAME context value.
//
// SIBLING PRECEDENT, DELIBERATELY NOT COPIED.
// ./entryToTv2Token.ts does the same job for TerminalEntry. It builds on top of
// the TV2_DEMO_TOKEN fixture (`...d`, `...d.creator`) so unmapped fields fall
// back to the design sandbox's bread-token data. That is the wrong shape here
// for two reasons:
//   1. HONESTY. Spreading the demo creator is how "12,840 followers" ended up
//      reported for every token in the V2 header (audit finding, since patched
//      by overriding the fields one at a time). A FakeSigmaLaunch carries no
//      follower counts at all, so this mapper states zero explicitly and never
//      inherits somebody else's numbers — and it carries no creator banner, no
//      long-form description and no community, so those are null, not borrowed.
//   2. BUNDLE. TV2_DEMO_TOKEN lives in TradeViewV2.tsx, which pulls
//      @solana/web3.js + @solana/spl-token in at module scope. The live room
//      has no other reason to import that module graph, and this mapper's only
//      imports are TYPES — it compiles to a single pure function with no
//      runtime dependencies whatsoever.
//
// Everything below is the launch row's OWN data or an explicit null. Nothing is
// derived, hashed or seeded to make a readout look populated: on a trading
// surface a plausible-looking invented number is worse than an absent one.

import type { FakeSigmaLaunch } from "./fakeLaunches";
import type { LaunchCardData } from "@/lib/launchpad/serialize";
import type { Tv2TokenData } from "./tradeViewV2/tokenContext";

/**
 * Map one fixture launch onto the context value the V2 token components read.
 *
 * ── Fields the FakeSigmaLaunch genuinely cannot supply ────────────────────
 * `degen` / `degenUntil` — the fixture predates the Degen-window contract and
 *   has no such field. `false` / `null` is the "not a Degen launch" state, i.e.
 *   the honest reading of "this row never opted in", not a guess.
 * `athUsd` / `diamondReward` / `heartCount` — LaunchCardData types all three as
 *   the literal `null` (the serializeForCard honesty contract: no indexer
 *   aggregate exists, so read sites HIDE the readout). The fixture does carry
 *   optional numbers for them, but they are fixture decoration, and widening
 *   the shared type to smuggle them through would weaken that contract for
 *   /dex, /launchpad and every real row. They stay null.
 * `creator.followers` / `creator.following` — no social counts exist on a
 *   fixture launch. Stated as 0 because Tv2Creator types them as `number`;
 *   nothing on the chart card paints them, and inheriting a demo token's
 *   follower total (the entryToTv2Token bug) would have been a fabrication.
 * `description`, `communityMembers` — null. The fixture's one-liner is the
 *   launch TAGLINE and is mapped as such; there is no About copy and no
 *   Community row behind these tokens. The V2 surfaces hide both when null.
 */
export function fakeLaunchToTv2Token(l: FakeSigmaLaunch): Tv2TokenData {
  const launch: LaunchCardData = {
    mint: l.mint,
    ticker: l.ticker,
    name: l.name,
    emoji: l.emoji,
    // The TOKEN's own artwork. `logoUrl` is the token graphic; `imageUrl` on a
    // FakeSigmaLaunch is the CREATOR's face (see the field docs on the fixture
    // type), so it is only the fallback — same precedence entryToTv2Token uses.
    imageUrl: l.logoUrl ?? l.imageUrl ?? null,
    bannerUrl: l.bannerUrl ?? null,
    imageMediaType: l.imageMediaType,
    bannerMediaType: l.bannerMediaType,
    tagline: l.tagline,
    creator: l.creator,
    kind: l.kind,
    phase: l.phase,
    priceUsd: l.priceUsd,
    change24h: l.change24h,
    marketCapUsd: l.marketCapUsd,
    volumeUsd24h: l.volumeUsd24h,
    // Honest nulls — see the header note. Read sites hide these.
    athUsd: null,
    diamondReward: null,
    heartCount: null,
    holders: l.holders,
    raisedSol: l.raisedSol,
    graduationSol: l.graduationSol,
    chartSeries: l.chartSeries,
    launchedAt: l.launchedAt,
    socials: l.socials,
    degen: false,
    degenUntil: null,
    presaleEndsAt: null,
    // Propagate the fixture's chain; chainless fixtures are Sigma → Solana.
    chain: l.chain ?? "solana",
    // The fixture predates the token-contracts pass and records no destination,
    // pair or split. All false / null is the honest reading ("never opted in"),
    // which the badge resolver shows as PLAIN — no contract glyph; Cashback
    // only when the row's kind is Cashback. Nothing is rolled off the mint —
    // see the header note on invented readouts.
    features: { cashback: false, gold: false, bigRed: false, goldenHour: false, tokenizedAgent: false, marketing: false },
    quoteAssetKey: null,
    bigRedBuybackBps: null,
    goldHourUtc: null,
  };

  return {
    launch,
    creator: {
      // The fixture's `creator` is a HANDLE, not an address. When the row also
      // carries a real creatorWallet we use it; otherwise the handle stands in,
      // which is what every other fixture-backed surface already displays.
      wallet: l.creatorWallet ?? l.creator,
      handle: l.creator,
      // mockHost is the fixture's OWN host profile (seeded on live rows for the
      // Host Info panel) — the launch row's data, not an invention. Absent →
      // fall back to the handle rather than making up a display name.
      displayName: l.mockHost?.displayName ?? l.creator,
      // FakeSigmaLaunch.imageUrl is documented as the creator's face.
      avatarUrl: l.mockHost?.avatarUrl ?? l.imageUrl ?? null,
      // The fixture's bannerUrl belongs to the TOKEN, not the person — do not
      // pass a token banner off as a creator banner.
      bannerUrl: null,
      followers: 0,
      following: 0,
    },
    description: null,
    communityMembers: null,
    // Tv2TokenData carries the raise in RAW units of the launch's own chain
    // (see tokenContext). LaunchCardData.raisedSol is whole SOL and is only
    // ever populated for Solana PUMP_MAX rows (serializeForCard), so scaling by
    // 1e9 here is chain-correct — and unreachable for a Robinhood row, where
    // that field is null.
    raisedRaw:
      l.raisedSol != null && l.chain !== "robinhood"
        ? BigInt(Math.round(l.raisedSol * 1e9)).toString()
        : null,
  };
}
