// /api/launchpad/[mint]/trades — the real trade feed for a token, backing the
// expanded trade view's Trades tab and its Stats card.
//
// Reads BOTH real trade tapes and merges them chronologically:
//   • TokenTrade — bonding-curve fills (indexer writes these from TradeEvent)
//   • DexSwap    — post-graduation AMM swaps on the sigma-dex program
// The curve tape FREEZES at graduation, so a TokenTrade-only query would show an
// empty/stale tape on every graduated token. Same reasoning as
// src/app/api/wallet/creator-summary/route.ts:45-48.
//
// Each trader wallet is then resolved to a Sigma identity in ONE batch query so
// the table can show "wallet + @handle" without an N+1.
//
// Units — all derived from the indexer's own conventions, not re-invented:
//   • solLamports   → SOL  = lamports / 1e9
//   • tokensRaw     → whole tokens = raw / 10^TOKEN_DECIMALS (6, per aggregateSweep)
//   • pricePerToken → SOL per whole token = raw / 1e15
//     (aggregateSweep.ts:235 does raw /1e12 /1e9 / (1/10^6); verified to
//     reproduce TokenLaunch.lastPriceUsd exactly for an indexed mint.)
//
// USD is derived through the SOL/USD oracle. When the oracle is DOWN every usd
// field is null and `solUsd` is null — callers must render "—" rather than
// falling back to a stale or invented rate.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { resolveWalletIdentities } from "@/lib/launchpad/resolveWallets";

export const dynamic = "force-dynamic";

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;
/** Matches the on-chain mint init (src/lib/launchpad/aggregateSweep.ts:30). */
const TOKEN_DECIMALS = 6;
/** Hard cap on the aggregate scan. An active mint can hold 100K+ rows in a wide
 *  window; without this an anonymous `?window=all` would stream the token's
 *  entire history out of Postgres and into the Node heap on every request.
 *  When the cap is hit the response says so rather than quietly under-reporting. */
const MAX_AGG_ROWS = 20_000;

/** Windows the Stats card's 5m/1h/6h/24h selector can request. */
const STATS_WINDOWS: Record<string, number> = {
  "5m": 5 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
  "30d": 30 * 24 * 60 * 60_000,
  all: 100 * 365 * 24 * 60 * 60_000,
};
const STATS_WINDOW_MS = STATS_WINDOWS["24h"]!;

export async function GET(
  req: Request,
  ctx: { params: Promise<{ mint: string }> }
) {
  const { mint } = await ctx.params;
  if (!mint || !MINT_RE.test(mint)) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "Path param must be a base58 mint." },
      { status: 400 }
    );
  }
  const { searchParams } = new URL(req.url);
  const requested = Number(searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Math.max(
    1,
    Math.min(MAX_LIMIT, Number.isFinite(requested) ? requested : DEFAULT_LIMIT)
  );

  const windowMs = STATS_WINDOWS[searchParams.get("window") ?? "24h"] ?? STATS_WINDOW_MS;
  const since = new Date(Date.now() - windowMs);
  const [curveRows, swapRows, curveWindow, swapWindow] = await Promise.all([
    prisma.tokenTrade.findMany({
      where: { mint },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        side: true,
        traderAddress: true,
        solLamports: true,
        tokensRaw: true,
        pricePerToken: true,
        txHash: true,
        createdAt: true,
      },
    }),
    prisma.dexSwap.findMany({
      where: { mint },
      orderBy: { createdAt: "desc" },
      // Each tape is read at `limit` so the merged, re-sorted, re-sliced page is
      // guaranteed to be the true newest `limit` across both sources.
      take: limit,
      select: {
        id: true,
        solToToken: true,
        traderAddress: true,
        solLamports: true,
        tokensRaw: true,
        txSig: true,
        createdAt: true,
      },
    }),
    // Aggregates are computed over the whole window, NOT over the truncated page
    // above — otherwise "834 buys" would silently mean "834 of the last 50".
    prisma.tokenTrade.findMany({
      where: { mint, createdAt: { gte: since } },
      select: { side: true, solLamports: true, traderAddress: true },
      orderBy: { createdAt: "desc" },
      take: MAX_AGG_ROWS,
    }),
    prisma.dexSwap.findMany({
      where: { mint, createdAt: { gte: since } },
      select: { solToToken: true, solLamports: true, traderAddress: true },
      orderBy: { createdAt: "desc" },
      take: MAX_AGG_ROWS,
    }),
  ]);

  // Normalize both tapes into one shape, newest-first.
  const merged = [
    ...curveRows.map((r) => ({
      id: r.id,
      venue: "curve" as const,
      isBuy: r.side === "BUY",
      wallet: r.traderAddress,
      solLamports: r.solLamports,
      tokensRaw: r.tokensRaw,
      // Curve rows carry an explicit fill price; AMM rows don't.
      priceSol: Number(r.pricePerToken) / 1e15,
      tx: r.txHash,
      createdAt: r.createdAt,
    })),
    ...swapRows.map((r) => ({
      id: r.id,
      venue: "amm" as const,
      isBuy: r.solToToken,
      wallet: r.traderAddress,
      solLamports: r.solLamports,
      tokensRaw: r.tokensRaw,
      // DexSwap has no price column — derive the realized rate from the fill
      // itself (SOL in/out over tokens out/in), which is the true executed price.
      priceSol:
        Number(r.tokensRaw) > 0
          ? Number(r.solLamports) / 1e9 / (Number(r.tokensRaw) / 10 ** TOKEN_DECIMALS)
          : 0,
      tx: r.txSig,
      createdAt: r.createdAt,
    })),
  ]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, limit);

  const windowAll = [
    ...curveWindow.map((t) => ({
      isBuy: t.side === "BUY",
      solLamports: t.solLamports,
      wallet: t.traderAddress,
    })),
    ...swapWindow.map((t) => ({
      isBuy: t.solToToken,
      solLamports: t.solLamports,
      wallet: t.traderAddress,
    })),
  ];

  // Oracle failure must not fail the request — the feed is still real without
  // USD. fetchSolUsd throws SolOracleError; null means "we don't know".
  const solUsd = await fetchSolUsd().catch(() => null);

  const identities = await resolveWalletIdentities(merged.map((r) => r.wallet));

  const trades = merged.map((r) => {
    const sol = Number(r.solLamports) / 1e9;
    const id = identities.get(r.wallet);
    return {
      id: r.id,
      venue: r.venue,
      side: r.isBuy ? "buy" : "sell",
      wallet: r.wallet,
      // null handle/avatar = no Sigma user owns this wallet. Callers render the
      // truncated address; they must NOT invent a name or a stock avatar.
      handle: id?.handle ?? null,
      displayName: id?.displayName ?? null,
      avatarUrl: id?.avatarUrl ?? null,
      sol,
      // NOTE: `usd` uses the CURRENT spot SOL/USD, not the rate at fill time —
      // it is an approximation of today's value, not the settled trade value.
      usd: solUsd != null ? sol * solUsd : null,
      tokens: Number(r.tokensRaw) / 10 ** TOKEN_DECIMALS,
      priceSol: r.priceSol,
      priceUsd: solUsd != null ? r.priceSol * solUsd : null,
      txHash: r.tx,
      at: r.createdAt.toISOString(),
    };
  });

  let buys = 0;
  let sells = 0;
  let buySol = 0;
  let sellSol = 0;
  const buyers = new Set<string>();
  const sellers = new Set<string>();
  for (const t of windowAll) {
    const sol = Number(t.solLamports) / 1e9;
    if (t.isBuy) {
      buys++;
      buySol += sol;
      buyers.add(t.wallet);
    } else {
      sells++;
      sellSol += sol;
      sellers.add(t.wallet);
    }
  }

  // Surface truncation instead of letting a capped scan read as a full count.
  const truncated =
    curveWindow.length >= MAX_AGG_ROWS || swapWindow.length >= MAX_AGG_ROWS;

  return NextResponse.json({
    mint,
    solUsd,
    trades,
    stats: {
      windowHours: windowMs / 3_600_000,
      /** True → buys/sells/volume cover only the newest MAX_AGG_ROWS trades. */
      truncated,
      buys,
      sells,
      buyers: buyers.size,
      sellers: sellers.size,
      buySol,
      sellSol,
      volumeSol: buySol + sellSol,
      buyUsd: solUsd != null ? buySol * solUsd : null,
      sellUsd: solUsd != null ? sellSol * solUsd : null,
      volumeUsd: solUsd != null ? (buySol + sellSol) * solUsd : null,
    },
  });
}
