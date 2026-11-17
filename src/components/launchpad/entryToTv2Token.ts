// entryToTv2Token — TerminalEntry → Tv2TokenData.
//
// WHY THIS FILE EXISTS AT ALL (it is a two-import pure function).
// This mapper lived inside LaunchpadPageLayout.tsx, the Sigma Terminal
// PAGE component: ~1900 lines that statically pull in the whole Terminal
// surface — TerminalBoard, DexScreener, LiquiditySection, the create
// flow's Solana stack (@solana/web3.js + the wallet adapters), the
// prediction-markets embed, the Live Spaces drawer, half a dozen modals.
// Anything that wanted the mapper inherited that entire module graph.
//
// That was fine while the only callers were the Terminal itself and the
// /cue-card-review dev tool. It stopped being fine when the For You feed's
// Creators tab started docking the SEMI-EXPANDED trade ticket
// (CreatorTokenTimelineList): importing the mapper from the page module
// would have dragged the whole Terminal into the feed's client bundle for
// the sake of one object spread.
//
// ⚠️ BE PRECISE ABOUT WHAT THIS DOES AND DOESN'T SAVE. It keeps the Terminal
// page out — board, DexScreener, liquidity, the create flow, the
// prediction-markets embed, the modals. It does NOT keep Solana out: this
// file needs TV2_DEMO_TOKEN from ./tradeViewV2/TradeViewV2, which imports
// @solana/spl-token and @solana/web3.js at module scope, and the feed
// statically imports DockTokenSemiView anyway. An earlier version of this
// comment claimed the Solana stack was excluded; it isn't, and saying so
// would have sent the next person hunting for a regression that was never
// there.
//
// So the mapper moved here, next to the types it maps between, and
// LaunchpadPageLayout RE-EXPORTS it (`export { entryToTv2Token }`) so every
// pre-existing importer keeps working byte-for-byte unchanged. New callers
// should import from THIS module; the re-export exists for compatibility,
// not as a second blessed path.
//
// The move itself changed nothing — the later edits to the body are the
// creator follower/banner override and the field-by-field launch (no fixture
// spread), both noted inline below. Its only dependencies are the
// TV2_DEMO_TOKEN fixture and types, which is precisely what makes it safe to
// lift out.

import { TV2_DEMO_TOKEN } from "./tradeViewV2/TradeViewV2";
import type { Tv2TokenData } from "./tradeViewV2/tokenContext";
import type { TerminalEntry } from "./terminalData";
import type { LaunchCardData } from "@/lib/launchpad/serialize";
import { isValidMintParam } from "@/lib/launchpad/mintParam";

/** The serialized-launch facts a real row carries on its (structurally typed)
 *  launch object at runtime — a LaunchCardData handed through
 *  terminalEntryFromLaunch keeps them; a board or fixture launch has none. */
type LaunchWithCardFacts = TerminalEntry["launch"] &
  Partial<
    Pick<
      LaunchCardData,
      | "degen"
      | "degenUntil"
      | "presaleEndsAt"
      | "launchOpensAt"
      | "bigRedBuybackBps"
      | "goldHourUtc"
    >
  > & {
    /** The resolved Sigma account behind the creator wallet, when the read
     *  joined it (/api/launchpad/newest's createdBy). Absent elsewhere. */
    creatorUsername?: string | null;
    creatorAvatarUrl?: string | null;
  };

/** The creator's @handle, or null when none is known. A real row's
 *  `launch.creator` is the creator WALLET (serializeForCard), never a handle:
 *  printed as "@<wallet>" it offered "Follow @<wallet>" and probed
 *  /api/users/<wallet>/badges (404). A known username wins; a wallet-shaped
 *  creator reads as no handle (the view shows the short address, no @, no
 *  Follow, no badge probe); a fixture's creator IS its handle. */
function creatorHandleOf(r: LaunchWithCardFacts): string | null {
  const username = r.creatorUsername?.trim();
  if (username) return username.replace(/^@/, "");
  const c = r.creator?.trim();
  if (!c || c === "anon" || isValidMintParam(c)) return null;
  return c.replace(/^@/, "");
}

/** TerminalEntry → Tv2TokenData (round 15). The V2 view's context wants
 *  the serialized-launch shape + creator; our board entries carry the
 *  fixture twin of that shape, so real fields map across directly. The
 *  launch is the token's own fields only; the creator still spreads the
 *  TV2_DEMO_TOKEN fixture under its overrides — the same source the
 *  /trade-view-v2 design sandbox renders. Honest-null fields stay null so the
 *  view hides them. */
export function entryToTv2Token(entry: TerminalEntry): Tv2TokenData {
  const l = entry.launch;
  const r = l as LaunchWithCardFacts;
  const f = entry.features;
  const d = TV2_DEMO_TOKEN;
  const creatorHandle = creatorHandleOf(r);
  return {
    ...d,
    // Built field by field (the fakeLaunchToTv2Token shape), NOT on top of the
    // fixture launch: spreading TV2_DEMO_TOKEN.launch gave every real token
    // the $Bread fixture's chain ("solana"), its all-false contract flags and
    // null pair key, and no presale deadline / Degen window / media type.
    // Every field is the token's own; an absent one takes the same honest
    // default the fixture held (false / null), never the fixture's data.
    launch: {
      mint: l.mint,
      ticker: l.ticker,
      name: l.name,
      emoji: l.emoji,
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
      athUsd: null,
      diamondReward: null,
      heartCount: null,
      holders: l.holders,
      raisedSol: l.raisedSol,
      graduationSol: l.graduationSol,
      chartSeries: l.chartSeries,
      launchedAt: l.launchedAt,
      socials: l.socials,
      degen: r.degen ?? false,
      degenUntil: r.degenUntil ?? null,
      presaleEndsAt: r.presaleEndsAt ?? null,
      launchOpensAt: r.launchOpensAt ?? null,
      // Chainless launches are Sigma → Solana (fakeLaunchToTv2Token's rule).
      chain: l.chain ?? "solana",
      // The entry's REAL flags (the board's API features, or featuresFromLaunch
      // for a deep-linked / fixture launch) — never hashed, never the fixture's.
      features: {
        teamBps: f.teamBps,
        devBps: f.devBps,
        holdersBps: f.holdersBps,
        gold: Boolean(f.gold),
        bigRed: f.bigRed,
        goldenHour: f.goldenHour,
        tokenizedAgent: f.tokenizedAgent,
        marketing: Boolean(f.marketing),
      },
      quoteAssetKey: f.quoteAssetKey ?? null,
      bigRedBuybackBps: r.bigRedBuybackBps ?? null,
      goldHourUtc: r.goldHourUtc ?? null,
      // The creator's community-chat choice, when the read carried it —
      // never the fixture's (absent there, which reads as on).
      chatEnabled: l.chatEnabled,
    },
    creator: {
      ...d.creator,
      wallet: l.creatorWallet ?? l.creator,
      handle: creatorHandle,
      // No name of its own: null lets the view fall back to the handle, then
      // the short wallet — never the raw address as a display name.
      displayName: creatorHandle,
      avatarUrl: r.creatorAvatarUrl ?? l.imageUrl ?? null,
      // The entry carries this creator's OWN social counts — spread them in
      // or the fixture's numbers ride along and every token's V2 header
      // reports the same follower total. The board has no creator banner, so
      // that one stays null (the header's seeded Tv2Img fallback paints it)
      // rather than inheriting the fixture's photo.
      bannerUrl: null,
      // An unindexed entry (a real token with the demo switch off) has no
      // social read: unknown, not zero.
      followers: entry.unindexed ? null : entry.creatorFollowers,
      following: entry.unindexed ? null : entry.creatorFollowing,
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
    // Sigma launched it unless the caller says otherwise (an aggregated
    // pair) or the entry is the screener's chain-scoped external shim
    // ("chain:address" with no Sigma facts).
    isSigma:
      entry.isSigma ??
      !(l.mint.includes(":") && (l as { features?: unknown }).features == null),
  };
}
