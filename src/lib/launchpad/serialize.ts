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
  /** Creator-set launch timer: the ISO instant Sigma surfaces allow buys
   *  from, or null = trading opened immediately. APP-LAYER policy (the
   *  program has no time logic — see TokenLaunch.launchOpensAt); the
   *  pre-buy gate /api/launchpad/whitelist/check refuses before it, and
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
}

/** The rails a listed token can live on. */
export type LaunchChain = "solana" | "base" | "bnb" | "robinhood";

/** Map a Prisma TokenLaunch row into the same shape FakeSigmaLaunch
 *  uses, so the UI components don't need a separate adapter. */
export function serializeForCard(row: TokenLaunch): LaunchCardData {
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
  };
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
