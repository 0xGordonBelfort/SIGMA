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
import { isValidMintParam, isEvmMintParam } from "@/lib/launchpad/mintParam";
import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { resolveWalletIdentities } from "@/lib/launchpad/resolveWallets";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";
import { readEvmTradeTape } from "@/lib/evm/evmTradesFeed";

export const dynamic = "force-dynamic";

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;
/** Matches the on-chain mint init (src/lib/launchpad/aggregateSweep.ts:30). */
const TOKEN_DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS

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

  // ── ROBINHOOD: A BOUNDED LIVE TAPE, AND STATS STAY UNKNOWN ──
  // Both tables read below are Solana's: TokenTrade is written by the Solana
  // indexer from TradeEvent, and DexSwap by the sigma-dex program. Nothing
  // writes an EVM trade table yet (prisma/sql/2026-11-13-evm-trade.sql is
  // written and NOT applied), so for a Robinhood mint every query below would
  // match nothing and this route used to answer buys: 0, sells: 0, volumeSol: 0
  // with `truncated: false` — "$0 volume" as measured fact on a live market.
  //
  // Phase 2 serves the TAPE from a bounded live scan of the chain itself
  // (src/lib/evm/evmTradesFeed.ts): pool Swap events once a market is on its
  // provenance-checked pool, curve Trade events before. `stats` stays NULL —
  // a scan capped at ~6 h cannot honestly fill a 24h/7d/all card — and every
  // USD figure is ETH × the ETH/USD spot AT READ TIME (`usdAtReadTime`), or
  // null. Anything the scan cannot cover still answers the null tape below,
  // naming why: never a zeroed one.
  if (mint && isEvmMintParam(mint)) {
    const sp = new URL(req.url).searchParams;
    const want = Number(sp.get("limit") ?? DEFAULT_LIMIT);
    const evmLimit = Math.max(1, Math.min(MAX_LIMIT, Number.isFinite(want) ? want : DEFAULT_LIMIT));
    const tape = await readEvmTradeTape(mint, {
      limit: evmLimit,
      window: sp.get("window") ?? "24h",
    }).catch((e: unknown) => ({
      unsupported: "EVM_TRADES_NOT_INDEXED",
      detail: `READ_FAILED: ${String((e as Error)?.message ?? e).slice(0, 160)}`,
    }));
    if (!("unsupported" in tape)) return NextResponse.json(tape);
    return NextResponse.json({
      mint,
      solUsd: null,
      trades: [],
      stats: null,
      unsupported: tape.unsupported,
      ...(tape.detail ? { detail: tape.detail } : {}),
    });
  }

  if (!mint || !isValidMintParam(mint)) {
    // Terminal-board fixture mints fail base58 by design — answer the
    // no-trades shape (useTv2Tables' DEMO_MODE fallback fills the tab)
    // instead of 400-spamming the console on every poll.
    if (mint && isFixtureMint(mint)) {
      const windowMs =
        STATS_WINDOWS[new URL(req.url).searchParams.get("window") ?? "24h"] ??
        STATS_WINDOW_MS;
      return NextResponse.json({
        mint,
        solUsd: null,
        trades: [],
        stats: {
          windowHours: windowMs / 3_600_000,
          truncated: false,
          buys: 0,
          sells: 0,
          buyers: 0,
          sellers: 0,
          buySol: 0,
          sellSol: 0,
          volumeSol: 0,
          buyUsd: null,
          sellUsd: null,
          volumeUsd: null,
        },
      });
    }
    return NextResponse.json(
      { error: "BAD_MINT", message: "Path param must be a base58 Solana mint or a 0x EVM address." },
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
  const sinceIso = since.toISOString();
  const [curveRows, swapRows, curveAgg, swapAgg, traderCounts] = await Promise.all([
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
    //
    // They are also computed DB-SIDE, never by folding rows in Node. This route
    // is public and `?window=all` is a 100-year window, so an active mint's
    // history (100K+ rows) would otherwise be serialized out of Postgres and
    // into the heap on every Stats-card window change. These are index-only
    // aggregates over @@index([mint, createdAt]); do not "simplify" them back
    // into a findMany.
    prisma.tokenTrade.groupBy({
      by: ["side"],
      where: { mint, createdAt: { gte: since } },
      _count: { _all: true },
      _sum: { solLamports: true },
    }),
    prisma.dexSwap.groupBy({
      by: ["solToToken"],
      where: { mint, createdAt: { gte: since } },
      _count: { _all: true },
      _sum: { solLamports: true },
    }),
    // Distinct traders must be counted across the UNION of both tapes: a wallet
    // that bought on the curve AND on the AMM is ONE buyer, so adding two
    // per-table DISTINCT counts would double it. No groupBy expresses that,
    // hence the raw query.
    //
    // The cutoff is bound as an ISO string cast to `timestamp` (not as a Date)
    // because Prisma stores DateTime as UTC in a naive `timestamp` column —
    // matching that on both sides keeps the comparison out of the session
    // timezone entirely.
    prisma.$queryRaw<Array<{ isBuy: boolean; traders: number }>>`
      SELECT "isBuy", COUNT(DISTINCT "wallet")::int AS "traders"
      FROM (
        SELECT ("side"::text = 'BUY') AS "isBuy", "traderAddress" AS "wallet"
          FROM "TokenTrade"
         WHERE "mint" = ${mint} AND "createdAt" >= ${sinceIso}::timestamp
        UNION ALL
        SELECT "solToToken" AS "isBuy", "traderAddress" AS "wallet"
          FROM "DexSwap"
         WHERE "mint" = ${mint} AND "createdAt" >= ${sinceIso}::timestamp
      ) tape
      GROUP BY "isBuy"
    `,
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

  // Oracle failure must not fail the request — the feed is still real without
  // USD. fetchSolUsd throws SolOracleError; null means "we don't know".
  const solUsd = await fetchSolUsd().catch(() => null);

  const identities = await resolveWalletIdentities(merged.map((r) => r.wallet));
  // The dev's wallet (the holders route's rule) so a swap row can wear the
  // Dev tag (beta item 25). Null when the launch has no creator address.
  const devWallet =
    (
      await prisma.tokenLaunch.findUnique({
        where: { mint },
        select: { creatorAddress: true },
      })
    )?.creatorAddress ?? null;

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
      isDev: devWallet != null && r.wallet === devWallet,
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
  for (const g of curveAgg) {
    // BigInt lamports → Number SOL. Precision loss above 2^53 lamports
    // (~9M SOL in one window) is acceptable for a display aggregate.
    const sol = Number(g._sum.solLamports ?? 0n) / 1e9;
    if (g.side === "BUY") {
      buys += g._count._all;
      buySol += sol;
    } else {
      sells += g._count._all;
      sellSol += sol;
    }
  }
  for (const g of swapAgg) {
    const sol = Number(g._sum.solLamports ?? 0n) / 1e9;
    if (g.solToToken) {
      buys += g._count._all;
      buySol += sol;
    } else {
      sells += g._count._all;
      sellSol += sol;
    }
  }
  const buyers = traderCounts.find((r) => r.isBuy)?.traders ?? 0;
  const sellers = traderCounts.find((r) => !r.isBuy)?.traders ?? 0;

  return NextResponse.json({
    mint,
    solUsd,
    trades,
    stats: {
      windowHours: windowMs / 3_600_000,
      /** Kept in the response shape for callers that already read it. The
       *  aggregates are exact now that they are computed DB-side, so there is
       *  no capped scan left to report. */
      truncated: false,
      buys,
      sells,
      buyers,
      sellers,
      buySol,
      sellSol,
      volumeSol: buySol + sellSol,
      buyUsd: solUsd != null ? buySol * solUsd : null,
      sellUsd: solUsd != null ? sellSol * solUsd : null,
      volumeUsd: solUsd != null ? (buySol + sellSol) * solUsd : null,
    },
  });
}
