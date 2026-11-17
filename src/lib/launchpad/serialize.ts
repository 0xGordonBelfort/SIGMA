// Shared TokenLaunch → FakeSigmaLaunch-shape serializer. Lives in
// /lib so multiple consumers can import it:
//   • /api/launchpad/live (HTTP feed endpoint)
//   • /dex page (direct Prisma server-component query)
//   • /launchpad page (same)
//
// Lives outside `app/api/.../route.ts` because Next.js 13+ rejects
// extra named exports from route files (only POST/GET/etc + config
// + runtime are allowed).

import type { TokenLaunch } from "@prisma/client";

import { raisedNativeWhole } from "@/lib/launchpad/bondingProgress";
import { toFeeChain } from "@/lib/launchpad/fees";
import { displayableBuybackBps } from "@/lib/feeSharing/constants";

export interface LaunchCardData {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  imageUrl: string | null;
  /** S3 URL of the wide banner graphic shown in the DexScreener-style profile
   *  hover. null → readers render a handle-keyed gradient fallback. */
  bannerUrl: string | null;
  /** Renderer hints — "image"/"gif" → <img>, "video" → <video>. Omitted
   *  (undefined) when not set; readers treat that as "image". */
  imageMediaType?: "image" | "gif" | "video";
  bannerMediaType?: "image" | "gif" | "video";
  tagline: string;
  creator: string;
  kind: "fair" | "max";
  phase: "presale" | "live" | "graduated";
  priceUsd: number;
  change24h: number;
  marketCapUsd: number;
  volumeUsd24h: number;
  /** Always null for real rows — the indexer has no ATH aggregate yet.
   *  Explicit null (vs undefined) tells honest card surfaces to HIDE
   *  the ATH readout rather than derive a placeholder (the undefined
   *  legacy-fixture path). See FakeSigmaLaunch.athUsd. */
  athUsd: null;
  /** Always null for real rows — no diamond-reward pipeline exists for
   *  launches yet, so the cue card hides its 💎 chip instead of
   *  rendering the fixture-era hash-seeded number as if it were real. */
  diamondReward: null;
  /** Always null for real rows — no per-mint heart aggregate is
   *  indexed; the cue card hides its ♥ chip and real engagement
   *  hydrates via MarketEngagementRow's GET /engagement instead. */
  heartCount: null;
  holders: number;
  raisedSol: number | null;
  /** The presale/curve target in SOL. ZERO off Solana — Robinhood's
   *  graduation point is 4.2 ETH and has no SOL expression, and 0 is the
   *  established "no target" sentinel here (consumers guard `> 0`). */
  graduationSol: number;
  chartSeries: number[];
  launchedAt: string;
  socials?: { twitter?: string; telegram?: string; website?: string };
  /** Creator enabled Degen Mode at launch. (DB column is `degenMode`;
   *  exposed as `degen` on the wire to match the launch contract.) */
  degen: boolean;
  /** End of the 24h Degen window as an ISO string, or null when not a
   *  Degen launch / not yet armed. The card shows the Degen badge while
   *  `degen` is true and `now < degenUntil`. */
  degenUntil: string | null;
  /** Pre-sale raise deadline (liveAt + 10 days, stamped by the indexer)
   *  as an ISO string. null = fair launch, or a presale row from before
   *  the policy — readers show NO clock rather than inventing one. */
  presaleEndsAt: string | null;
  /** Creator-set launch timer: the ISO instant trading opens, or null =
   *  trading opened immediately. Enforced ON-CHAIN (every swap refuses before
   *  Market.trading_starts_at — see TokenLaunch.launchOpensAt); the
   *  pre-buy gate /api/launchpad/whitelist/check also refuses before it, and
   *  cards can render an "Opens in …" countdown from this field. Optional
   *  (not `| null` alone) so legacy adapters that build this shape by
   *  hand — fixture/community quoters, not real rows — stay valid;
   *  readers treat undefined exactly like null (no timer). */
  launchOpensAt?: string | null;
  /** The blockchain this token lives on (founder 2026-08-24 — drives
   *  the DEX rows' chain icon). Stamped SERVER-side; every TokenLaunch
   *  row is a Solana mint today, so the serializer states "solana" as a
   *  fact — when Base/BNB/Robinhood listings become real rows, this is
   *  the ONE field they stamp and every surface follows. */
  chain: LaunchChain;
  /** The launch's token-side contract flags, READ FROM THE ROW — never
   *  hashed from the mint (docs/TOKEN_CONTRACTS_SPEC.md §6.1). RAW facts:
   *  `teamBps` / `devBps` / `holdersBps` are the locked fee split as stored
   *  (absent on a pre-pivot row), `bigRed` is Big Red armed, `gold` /
   *  `goldenHour` are the LEGACY whole-leg Gold flags, `marketing` is the
   *  MarketingCampaign relation's presence. Which glyph a row wears is
   *  DERIVED by the one pure resolver in src/lib/launchpad/badges.ts, not
   *  here and not in the DB, so surfaces call the resolver rather than
   *  reading these fields. */
  features: LaunchCardFeatures;
  /** Registry key of the paired asset (src/lib/launchpad/quoteAssets.ts),
   *  e.g. "solana:sol" / "solana:strcx". null on rows that predate the
   *  column — readers show the chain's native coin and never backfill. The
   *  stock chip keys off isEquityQuote(quoteAssetKey) (quoteClass.ts). */
  quoteAssetKey: string | null;
  /** Big Red's buyback/liquidity split in bps (2000–8000) as the creator
   *  picked it. null = Big Red off, or a row written before the split was
   *  recorded. NOT a default of 5000 — the chain's BigRedState.buyback_bps
   *  is the authority once configure_big_red lands. */
  bigRedBuybackBps: number | null;
  /** Gold's one UTC hour (0–23) in which the creator leg is not charged.
   *  null whenever the launch is not Gold. */
  goldHourUtc: number | null;
  /** Community.chatEnabled — the creator's community-chat toggle (founder
   *  2026-10-17, audit §9). false → the trading view offers no community
   *  chat (the dock's footer Chat seat and TradeViewV2's "Join community"
   *  stand down; the rooms API answers 409 CHAT_DISABLED anyway). ABSENT
   *  when the caller's read did not include the relation — read as ON, the
   *  column's default — exactly like `features.marketing`'s documented
   *  limitation; /api/launchpad/[mint] (the cold deep link and every
   *  communities ticket) includes it. */
  chatEnabled?: boolean;
  /** The Sigma account behind the launch (TokenLaunch.createdBy): its
   *  @username and avatar. `creator` stays the creator WALLET; these say who
   *  that wallet is. ABSENT when the caller's read did not include the
   *  relation (like `chatEnabled`); null when it did and the launch has no
   *  account (a wallet-only creator — readers show the short address, no @,
   *  no Follow, no badge probe). /api/launchpad/live, /api/launchpad/[mint]
   *  and /api/launchpad/newest include it. */
  creatorUsername?: string | null;
  creatorAvatarUrl?: string | null;
  /** Zero Capital: when the creator's `claim` moved the grant out of the
   *  vault, ISO; null while it sits there. Optional so hand-built adapters
   *  stay valid; absent and null read the same (not claimed / not a Zero
   *  Capital launch — `features.zeroCapGrant` says which). */
  zeroCapClaimedAt?: string | null;
}

/** The raw contract flags a card carries. Shape shared with the badge
 *  resolver's input (TokenBadgeInput) so a surface can spread it straight in. */
export interface LaunchCardFeatures {
  /** The locked fee split (docs/fee-split-pivot-2026-10-11.md §6): whole bps
   *  of the chain's creator leg, team + dev + holders == 50 Solana / 70 EVM.
   *  Optional: a row written before the pivot has none and reads as legacy;
   *  a row with all three is a split launch. Numbers off the TokenLaunch
   *  columns of the same names. */
  teamBps?: number;
  devBps?: number;
  holdersBps?: number;
  /** LEGACY Gold (pre-pivot: the whole creator leg to holders). New launches
   *  express holders through `holdersBps`. */
  gold: boolean;
  bigRed: boolean;
  /** Legacy standalone Golden Hour card — read-only, folded into Gold by the
   *  resolver. */
  goldenHour: boolean;
  tokenizedAgent: boolean;
  /** A MarketingCampaign row is attached to this launch. ⚠️ Only REAL when
   *  the caller's Prisma read included the relation — see CardLaunchRow. */
  marketing: boolean;
  /** ZERO CAPITAL (docs/zero-capital-launch-2026-11-06.md §8.1): the creator
   *  grant in BASE UNITS as a decimal string (3e13 is past Number's safe range
   *  and a BigInt does not survive JSON). Absent on every standard launch and
   *  on a row/client from before the column (prisma/sql/2026-11-06-zero-
   *  capital.sql). Any present value is the resolver's `zeroCap` flag. */
  zeroCapGrant?: string;
}

/** The rails a listed token can live on: the two Sigma curves (what
 *  serializeForCard stamps — the DB CHECK bounds TokenLaunch.chain to those)
 *  plus the four EVM chains an EXTERNAL DexScreener pair can carry, so a
 *  quoted external pair keeps its chain instead of becoming a Solana row. */
export type LaunchChain = "solana" | "base" | "bnb" | "robinhood" | "ethereum" | "hyperevm";

/**
 * The row shape serializeForCard reads.
 *
 * `marketingCampaign` is OPTIONAL so every existing caller — most of them
 * fetch bare TokenLaunch rows — keeps typechecking. But the flag it feeds can
 * only be TRUE when the relation was loaded: a caller that wants
 * `features.marketing` to mean something adds
 *
 *     include: { marketingCampaign: { select: { id: true } } }
 *
 * to its findMany/findUnique. Without it the field is `false`, which is
 * "not loaded", not "no campaign" — the honest alternative (a tri-state) was
 * rejected because every badge input is a boolean. Every route behind a §6.1
 * surface includes it — /api/launchpad/newest, /api/terminal/board,
 * /api/launchpad/live (the DEX screener's join) and /api/launchpad/[mint]
 * (the cold ?token= deep link) — and verify-badges §3 pins those four. The
 * server pages (/dex, /launchpad, trade-view-v2), posts.ts and feed scoring
 * still read bare rows, so the flag they serialize is false until they add it.
 */
export type CardLaunchRow = TokenLaunch & {
  marketingCampaign?: { id: string } | null;
  /** Loaded → `chatEnabled` is on the wire; a launch with no Community row
   *  reads chat ON (the back-fill creates one with the column defaults). */
  community?: { chatEnabled: boolean } | null;
  /** Loaded → `creatorUsername` / `creatorAvatarUrl` are on the wire (null
   *  for a launch with no Sigma account behind it). */
  createdBy?: { username: string; avatarUrl: string | null } | null;
};

/** Map a Prisma TokenLaunch row into the same shape FakeSigmaLaunch
 *  uses, so the UI components don't need a separate adapter. */
export function serializeForCard(row: CardLaunchRow): LaunchCardData {
  const phase: "presale" | "live" | "graduated" =
    row.status === "GRADUATED"
      ? "graduated"
      : row.status === "LIVE"
        ? "live"
        : "presale";
  return {
    mint: row.mint,
    ticker: row.ticker,
    name: row.name,
    // Cheap placeholder — first char of ticker. The bubble + cue
    // card components both fall back to this when imageUrl is null.
    emoji: row.ticker.slice(0, 1) || "🪙",
    imageUrl: row.imageUrl,
    bannerUrl: row.bannerUrl,
    imageMediaType: mediaType(row.imageMediaType),
    bannerMediaType: mediaType(row.bannerMediaType),
    tagline: row.tagline,
    creator: row.creatorAddress ?? "anon",
    kind: row.kind === "PUMP_MAX" ? "max" : "fair",
    phase,
    priceUsd: row.lastPriceUsd ? Number(row.lastPriceUsd) : 0,
    change24h: row.change24hPct ? Number(row.change24hPct) : 0,
    marketCapUsd: row.marketCapUsd ? Number(row.marketCapUsd) : 0,
    volumeUsd24h: row.volume24hUsd ? Number(row.volume24hUsd) : 0,
    // No ATH aggregate in the indexer yet — explicit null so cards
    // hide the readout instead of fabricating a plausible number.
    athUsd: null,
    // Same honesty contract for the cue card's engagement chips —
    // null hides them; the fixture hash-seeds stay fixture-only.
    diamondReward: null,
    heartCount: null,
    holders: row.holderCount,
    // PUMP_MAX is Solana-only (the Robinhood form refuses presale mode), so the
    // raw column is lamports on this branch. Stated through the helper rather
    // than a bare /1e9, because that divisor is a factor-of-a-billion error on
    // the other chain and nothing in a magic number says which one it assumes.
    raisedSol:
      row.kind === "PUMP_MAX" ? raisedNativeWhole("solana", row.raisedLamports) : null,
    // MIRRORS programs/sigma-launchpad/src/constants.rs —
    // GRADUATION_SOL_THRESHOLD (85 SOL) for bonding curves and
    // PRESALE_FIXED_TARGET_LAMPORTS (1,000 SOL) for the fixed-raise presale.
    // The fair-launch arm said 116, which /api/terminal/board's header already
    // called "the stale 116 figure that lingers elsewhere" — and it made
    // /api/launchpad/newest contradict itself inside ONE payload, since the
    // bondPct it adds beside this field divides by 85. Do not reintroduce 116.
    // ⚠️ SOLANA-ONLY, AND NULL ELSEWHERE. The fair-launch arm returned 85 for
    // EVERY chain, so a Robinhood market was published with Solana's graduation
    // point as its target — in SOL, against a raise this row reports in wei.
    // Robinhood's point is 4.2 ETH and is not expressible here; PUMP_MAX is a
    // Solana-only presale mode, so its 1,000 SOL target is safe.
    graduationSol:
      row.kind === "PUMP_MAX" ? 1000 : toFeeChain(row.chain) === "solana" ? 85 : 0,
    chartSeries: [],
    launchedAt: (row.liveAt ?? row.createdAt).toISOString(),
    socials: socialsObject(row),
    degen: row.degenMode,
    degenUntil: row.degenUntil ? row.degenUntil.toISOString() : null,
    presaleEndsAt: row.presaleEndsAt ? row.presaleEndsAt.toISOString() : null,
    launchOpensAt: row.launchOpensAt ? row.launchOpensAt.toISOString() : null,
    // Read from the row, not assumed. This used to hardcode "solana" with the
    // comment "a fact, not a default" — true only while TokenLaunch could hold
    // nothing else. A Robinhood launch makes it false, and a hardcoded chain
    // would have priced it with Solana's fee split and indexed it on the wrong
    // rail. The column defaults to "solana", so every pre-existing row
    // serializes exactly as before.
    chain: (row.chain === "robinhood" ? "robinhood" : "solana") as LaunchChain,
    // Raw facts off the row. This is deliberately NOT where any contract
    // reading lives (one pure resolver, never a DB rewrite), so a legacy row
    // serializes exactly what it holds and the resolver decides — a row with
    // no split, no Gold and no Big Red is plain (no contract glyph); a row
    // with the three split columns is a split launch.
    //
    // The split columns are read STRUCTURALLY rather than off the generated
    // `TokenLaunch` type: Stream C2 adds `teamBps` / `devBps` / `holdersBps`
    // to prisma/schema.prisma (hand-applied SQL, never `db push`), and this
    // file must compile whichever side lands first. A row from before the
    // columns, or a client generated before them, reads them as absent — the
    // legacy reading — which is the truth for such a row. The retired rebate
    // column stays in the schema, dead: nothing reads it any more.
    features: {
      teamBps: splitColumn(row, "teamBps"),
      devBps: splitColumn(row, "devBps"),
      holdersBps: splitColumn(row, "holdersBps"),
      gold: row.gold,
      bigRed: row.bigRedButton,
      goldenHour: row.goldenHour,
      tokenizedAgent: row.tokenizedAgent,
      // `!= null` and not `!!`: undefined (relation not loaded) and null (no
      // campaign) both read false here — see CardLaunchRow for why that is a
      // documented limitation rather than a claim.
      marketing: row.marketingCampaign != null,
      // Structural like the split columns: the client and the live database
      // learn the column from the hand-applied SQL, and a row from before it
      // is a standard launch, which is what an absent key says.
      ...(zeroCapGrantColumn(row) !== undefined ? { zeroCapGrant: zeroCapGrantColumn(row) } : {}),
    },
    zeroCapClaimedAt: zeroCapClaimedAtColumn(row),
    quoteAssetKey: row.quoteAssetKey,
    // Pass-through, nullable. A null split is "not recorded", and the panel
    // that used to print 50 for it now has to say so.
    // The DB mirror only ever holds a real share (the write routes bound it
    // and the chain sync stores null when Big Red is off), but the field it
    // mirrors carries the handed-over flag on a shared market — never let
    // that value through as a figure.
    bigRedBuybackBps: displayableBuybackBps(row.bigRedBuybackBps),
    goldHourUtc: row.goldHourUtc,
    // Only when the read included the relation, so every caller that does
    // not keeps serializing exactly the payload it did.
    ...(row.community !== undefined ? { chatEnabled: row.community?.chatEnabled ?? true } : {}),
    // The creator's account, again only when the read joined it: a read
    // without the relation keeps the payload it had, and a joined launch with
    // no account says null (wallet-only) rather than nothing.
    ...(row.createdBy !== undefined
      ? {
          creatorUsername: row.createdBy?.username ?? null,
          creatorAvatarUrl: row.createdBy?.avatarUrl ?? null,
        }
      : {}),
  };
}

/** One of the three fee-split columns off a row, as a number or undefined
 *  (NULL in the database, or a row/client from before the columns existed —
 *  both the legacy reading). Structural on purpose; see the `features` note
 *  in serializeForCard. */
export function splitColumn(
  row: object,
  key: "teamBps" | "devBps" | "holdersBps"
): number | undefined {
  const v = (row as Record<string, unknown>)[key];
  return typeof v === "number" ? v : undefined;
}

/** `TokenLaunch.zeroCapGrant` off a row as a decimal string, or undefined for
 *  NULL / a client from before the column — both "not a Zero Capital launch".
 *  Structural for the same reason as splitColumn. */
export function zeroCapGrantColumn(row: object): string | undefined {
  const v = (row as Record<string, unknown>)["zeroCapGrant"];
  return typeof v === "bigint" && v > 0n ? v.toString() : undefined;
}

/** `TokenLaunch.zeroCapClaimedAt` as ISO, or null (unclaimed / not Zero
 *  Capital / a client from before the column). */
function zeroCapClaimedAtColumn(row: object): string | null {
  const v = (row as Record<string, unknown>)["zeroCapClaimedAt"];
  return v instanceof Date ? v.toISOString() : null;
}

/** Narrow a stored media-type string to the renderer union, or undefined
 *  (treated as "image") for NULL / legacy / unexpected values. */
function mediaType(
  v: string | null
): "image" | "gif" | "video" | undefined {
  return v === "image" || v === "gif" || v === "video" ? v : undefined;
}

function socialsObject(row: TokenLaunch):
  | { twitter?: string; telegram?: string; website?: string }
  | undefined {
  const out: { twitter?: string; telegram?: string; website?: string } = {};
  if (row.twitterUrl) out.twitter = row.twitterUrl;
  if (row.telegramUrl) out.telegram = row.telegramUrl;
  if (row.websiteUrl) out.website = row.websiteUrl;
  return Object.keys(out).length > 0 ? out : undefined;
}
