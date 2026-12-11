// /api/terminal/board — the Sigma Terminal live board feed.
//
// GET ?tab=trending|dex|multidex  (see useTerminalColumns / source.ts)
// → 200 { solUsd: number | null, tokens: TerminalApiToken[] }
//
// One row per token, pre-joined server-side (TokenLaunch + creator User +
// indexer aggregate columns) so the client makes a single request per tab.
// Every item satisfies the TerminalApiToken contract in
// src/lib/terminal/source.ts; fields with no real backing source yet are
// null/0 per the fieldMap transforms — never fabricated.

import { NextResponse } from "next/server";
import { displayableBuybackBps } from "@/lib/feeSharing/constants";
import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import type { TerminalApiToken } from "@/lib/terminal/source";
import type { TerminalBucket } from "@/components/launchpad/terminalData";
import type { Prisma } from "@prisma/client";
import { bondingProgressPct } from "@/lib/launchpad/bondingProgress";
import { toFeeChain } from "@/lib/launchpad/fees";
import { splitColumn, zeroCapGrantColumn } from "@/lib/launchpad/serialize";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";

export const dynamic = "force-dynamic";

const LAMPORTS_PER_SOL = 1_000_000_000;
// MIRRORS programs/sigma-launchpad/src/constants.rs —
// GRADUATION_SOL_THRESHOLD (85 SOL) for bonding curves and
// PRESALE_FIXED_TARGET_LAMPORTS (1,000 SOL) for fixed-raise presales.
// Do NOT use the stale 116 figure that lingers elsewhere.
// FAIR_GRADUATION_SOL is gone: the graduation point is per chain and lives in
// src/lib/launchpad/bondingProgress.ts. A private copy here is how six
// surfaces ended up measuring Robinhood against Solana's threshold.
const PRESALE_TARGET_SOL = 1000;

const BOARD_INCLUDE = {
  createdBy: {
    select: {
      username: true,
      _count: { select: { followers: true, following: true } },
    },
  },
  _count: { select: { trades: true } },
  // 1:1 auto-created community — drives the card's community chip + /c/[mint] link.
  // chatEnabled / gated are the creator's two choices (founder 2026-10-17): a
  // chat-off community keeps its chip with a "Community page" card instead of
  // Join, and an ungated one is labelled open.
  community: {
    select: { memberCount: true, minHoldRaw: true, chatEnabled: true, gated: true },
  },
  // 1:1 optional marketing campaign — its PRESENCE is the Marketing glyph
  // (docs/TOKEN_CONTRACTS_SPEC.md §6.1). Nothing on TokenLaunch itself records
  // an allocation, so without this include the flag could only be false.
  marketingCampaign: { select: { id: true } },
} satisfies Prisma.TokenLaunchInclude;

type BoardRow = Prisma.TokenLaunchGetPayload<{ include: typeof BOARD_INCLUDE }>;

// Per-tab ordering, where derivable from the indexer aggregates:
// trending → hottest 24h flow; dex → newest listings; multidex → biggest caps.
const ORDER_BY_TAB: Record<
  string,
  Prisma.TokenLaunchOrderByWithRelationInput[]
> = {
  trending: [
    { volume24hUsd: { sort: "desc", nulls: "last" } },
    { createdAt: "desc" },
  ],
  dex: [{ createdAt: "desc" }],
  multidex: [
    { marketCapUsd: { sort: "desc", nulls: "last" } },
    { createdAt: "desc" },
  ],
};

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const tab = searchParams.get("tab") ?? "trending";
  const orderBy = ORDER_BY_TAB[tab] ?? ORDER_BY_TAB.trending;

  // SOL/USD is best-effort — a dead oracle degrades to null, never a 5xx.
  let solUsd: number | null = null;
  try {
    solUsd = await fetchSolUsd();
  } catch {
    solUsd = null;
  }

  try {
    const rows = await prisma.tokenLaunch.findMany({
      where: {
        status: { in: ["LIVE", "GRADUATED"] },
        // Beta (testnet-pointed) and production share this table: keep every
        // Solana row and only the Robinhood rows of the ACTIVE network
        // (src/lib/launchpad/evmNetwork.ts). The fragment is `as const`, so its
        // tuple is copied into the mutable array Prisma's `OR` is typed as.
        AND: [{ OR: [...ROBINHOOD_NETWORK_FILTER.OR] }],
      },
      orderBy,
      take: 100,
      include: BOARD_INCLUDE,
    });
    return NextResponse.json({
      solUsd,
      tokens: rows.map((row) => serializeBoardToken(row, solUsd)),
    });
  } catch (e) {
    console.error("[terminal/board] query failed:", e);
    return NextResponse.json({ error: "QUERY_FAILED" }, { status: 500 });
  }
}

function serializeBoardToken(
  row: BoardRow,
  solUsd: number | null
): TerminalApiToken {
  const graduated = row.status === "GRADUATED";
  // CHAIN-LOCAL. This divided the raw column by 1e9 and measured every launch —
  // including the ones it stamps `chain: "robinhood"` fifteen lines below —
  // against Solana's 85 SOL. Robinhood's point is 4.2 ETH, and the column holds
  // wei there, so both the numerator's unit and the denominator were wrong.
  const bondingCurvePct = bondingProgressPct(toFeeChain(row.chain), row.raisedLamports, {
    graduated,
    // PUMP_MAX is a Solana-only presale mode (the Robinhood form refuses it), so
    // its 1,000 SOL target is safe to express in lamports.
    targetRawOverride:
      row.kind === "PUMP_MAX" ? BigInt(PRESALE_TARGET_SOL) * BigInt(LAMPORTS_PER_SOL) : null,
  });
  // ⚠️ `null < 35` is TRUE in JS, so an unmeasured market would silently bucket
  // as "new". Handle unknown explicitly instead of letting a coercion decide.
  const lifecycle: TerminalBucket = graduated
    ? "graduated"
    : bondingCurvePct === null
      ? "new"
      : bondingCurvePct < 35
        ? "new"
        : "mid";
  const priceUsd = row.lastPriceUsd ? Number(row.lastPriceUsd) : 0;

  return {
    mintAddress: row.mint,
    chain: row.chain === "robinhood" ? ("robinhood" as const) : ("solana" as const),
    symbol: row.ticker,
    name: row.name,
    imageUrl: row.imageUrl,
    emoji: row.ticker.slice(0, 1) || null,

    priceUsd,
    priceSol: solUsd && priceUsd > 0 ? priceUsd / solUsd : null,
    marketCapUsd: row.marketCapUsd ? Number(row.marketCapUsd) : 0,
    volumeUsd24h: row.volume24hUsd ? Number(row.volume24hUsd) : 0,
    volumeUsd5m: null, // no 5m rolling window in the indexer aggregates yet
    change24hPct: row.change24hPct ? Number(row.change24hPct) : 0,
    tradeCount: row._count.trades,
    holderCount: row.holderCount,
    // Robinhood holders are not counted anywhere yet (janitor.ts: no ERC-20
    // Transfer indexer for chain 4663), so the column's default 0 is not a
    // measurement there.
    holdersUnmeasured: row.chain === "robinhood",
    createdAt: (row.liveAt ?? row.createdAt).toISOString(),

    lifecycle,
    bondingCurvePct,
    graduated,
    // Solana-only: PUMP_MAX cannot be created on Robinhood. Null elsewhere
    // rather than a SOL figure for a chain that has none.
    graduationSol: row.kind === "PUMP_MAX" ? PRESALE_TARGET_SOL : null,

    creator: {
      handle: row.createdBy?.username ?? row.creatorAddress ?? "unknown",
      wallet: row.creatorAddress,
      followers: row.createdBy?._count.followers ?? 0,
      following: row.createdBy?._count.following ?? 0,
      twitterUrl: row.twitterUrl,
      telegramUrl: row.telegramUrl,
      websiteUrl: row.websiteUrl,
    },

    dev: {
      wallet: row.creatorAddress ?? "",
      migrated: false, // Market.migrated isn't DB-mirrored yet
      soldAgoMinutes: null, // dev-wallet trade tracking not indexed yet
      lastActionAgoMinutes: null,
    },

    // Concentration is fetched lazily via /api/terminal/holders (the row's
    // safety popover asks when it opens). These zeros are placeholders for an
    // unmeasured field, and the mapper marks the row `riskUnmeasured` so no
    // surface prints them as measurements.
    holders: { top10Pct: 0, breakdown: [], proTraders: 0 },
    // No risk indexer yet — zeros, never fabricated, never shown as values.
    risk: { insiderPct: 0, snipers: 0, bundlePct: 0 },
    engagement: { hearts: 0, diamonds: 0, views: 0, retweets: 0, comments: 0 },

    // RAW facts off the row, never hashed. Which glyph a row wears — the Split
    // glyph for the three split columns, Big Red when armed, none for a legacy
    // row — is the badge resolver's to derive, not this route's. The split
    // columns are read structurally (serialize.ts splitColumn) so this route
    // compiles whether or not the Prisma client has been regenerated with
    // them; absent reads as the legacy row it is.
    features: {
      teamBps: splitColumn(row, "teamBps"),
      devBps: splitColumn(row, "devBps"),
      holdersBps: splitColumn(row, "holdersBps"),
      gold: row.gold,
      bigRed: row.bigRedButton,
      // Legacy standalone card — the resolver reads it as Gold.
      goldenHour: row.goldenHour,
      tokenizedAgent: row.tokenizedAgent,
      // Relation presence, loaded by BOARD_INCLUDE above.
      marketing: row.marketingCampaign != null,
      pairUsdc: row.pairUsdc,
      // Zero Capital's grant (base units as a string; absent = not one).
      // Without it the resolver reads a Zero Capital row's three split
      // columns as a plain Split launch and the board — the busiest surface —
      // hides the 1.03B supply the glyph exists to state. Structural read,
      // like the split columns, so this compiles against an older client.
      ...(zeroCapGrantColumn(row) !== undefined ? { zeroCapGrant: zeroCapGrantColumn(row) } : {}),
    },
    // Nullable, and null is "not recorded" on every one — the panel that used
    // to print a 50% split for a null has to say so instead.
    goldHourUtc: row.goldHourUtc,
    // Never the handed-over flag as a figure (feeSharing/constants.ts).
    bigRedBuybackBps: displayableBuybackBps(row.bigRedBuybackBps),
    quoteAssetKey: row.quoteAssetKey,

    community: row.community
      ? {
          members: row.community.memberCount,
          minHold: Number(row.community.minHoldRaw),
          chatEnabled: row.community.chatEnabled,
          gated: row.community.gated,
        }
      : null,
    priceSeries: null,
    userLiquidityUsd: null,
  };
}
