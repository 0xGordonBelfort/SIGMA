// GET /api/market-tokens — the real multi-chain board.
//
// Reads MarketToken (DexScreener-sourced) and NEVER TokenLaunch: this
// endpoint is about tokens that already trade elsewhere, not about
// Sigma's own launches.
//
// The response carries a `stale` flag rather than hiding old data. If the
// sync cron has stopped, the board keeps rendering the last known figures
// and the client says so — silently serving hour-old prices as live is
// the failure mode this flag exists to prevent.

import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { CHAINS, type Chain } from "@/lib/marketTokens/dexscreener";
import {
  MARKET_TOKEN_LEGACY_7D_SELECT,
  MARKET_TOKEN_LEGACY_SELECT,
  MARKET_TOKEN_WINDOWS_SELECT,
  MISSING_7D_HINT,
  MISSING_WINDOWS_HINT,
  isMissingColumn,
} from "@/lib/marketTokens/legacyColumns";
import { servable7d } from "@/lib/marketTokens/coingecko7d";
import { stockTokenFor, type StockToken } from "@/lib/stocks/spotEquities";
import { sharesPerToken } from "@/lib/stocks/stockShares";

export const dynamic = "force-dynamic";

/** What every read tier returns: the windows' columns (nulls when absent)
 *  and the 7d pair (nulls when absent). */
type BoardRow = Prisma.MarketTokenGetPayload<{ select: typeof MARKET_TOKEN_WINDOWS_SELECT }> & {
  change7dPct: Prisma.Decimal | null;
  change7dAt: Date | null;
};

/** Rows older than this are reported as stale. The sync runs every 5
 *  minutes, so 20 covers a couple of missed passes without crying wolf. */
const STALE_AFTER_MS = 20 * 60 * 1000;

const SORTS = {
  volume: [{ volume24hUsd: { sort: "desc" as const, nulls: "last" as const } }],
  mcap: [{ marketCapUsd: { sort: "desc" as const, nulls: "last" as const } }],
  gainers: [{ change24hPct: { sort: "desc" as const, nulls: "last" as const } }],
  liquidity: [{ liquidityUsd: { sort: "desc" as const, nulls: "last" as const } }],
};

export async function GET(req: Request) {
  const url = new URL(req.url);
  const sortKey = url.searchParams.get("sort") ?? "volume";
  const orderBy = SORTS[sortKey as keyof typeof SORTS] ?? SORTS.volume;
  const chainParam = url.searchParams.get("chain");
  // ── NO DEFAULT CAP: THE BOARD SHOWS EVERYTHING IT HAS ──
  //
  // This used to default to 100 and hard-cap at 200, which silently
  // truncated the board — the same class of decision as the invented
  // liquidity floor: a filter imposed on the user's behalf that they never
  // asked for and could not see. Founder 2026-08-28: show everything.
  //
  // `limit` is still honoured when a CALLER asks for one, so a small
  // surface can request a short list on purpose. The ceiling below is a
  // runaway-query guard, not a product cap — it sits far above the size
  // this table is expected to reach, and if it is ever hit the answer is
  // pagination, not a lower number.
  const RUNAWAY_GUARD = 5_000;
  const requested = url.searchParams.get("limit");
  const limit =
    requested === null
      ? RUNAWAY_GUARD
      : Math.min(RUNAWAY_GUARD, Math.max(1, Number(requested) || RUNAWAY_GUARD));

  const where =
    chainParam && (CHAINS as readonly string[]).includes(chainParam)
      ? { chain: chainParam as Chain }
      : {};

  try {
    // Real data ALWAYS loads (founder 2026-10-24): a database that has not
    // run the 2026-10-23 window/quote SQL answers the legacy columns, the
    // windows read null (an em dash on the board), and the log says why.
    // Tiers, most complete first: everything → without the 7d columns →
    // without the 2026-10-23 windows (7d kept) → the legacy columns. A tier
    // is tried only when the one before it failed on a MISSING COLUMN; each
    // missing group reads null on the board, and the log names the group.
    let windowsMissing = false;
    let sevenDayMissing = false;
    const noWindows = {
      volume5mUsd: null,
      volume1hUsd: null,
      volume6hUsd: null,
      txns5m: null,
      txns1h: null,
      txns6h: null,
      quoteSymbol: null,
      quoteAddress: null,
    };
    const noSevenDay = { change7dPct: null, change7dAt: null };
    const tiers: Array<() => Promise<BoardRow[]>> = [
      () => prisma.marketToken.findMany({ where, orderBy, take: limit }),
      async () => {
        const r = await prisma.marketToken.findMany({ where, orderBy, take: limit, select: MARKET_TOKEN_WINDOWS_SELECT });
        sevenDayMissing = true;
        return r.map((x) => ({ ...x, ...noSevenDay }));
      },
      async () => {
        const r = await prisma.marketToken.findMany({ where, orderBy, take: limit, select: MARKET_TOKEN_LEGACY_7D_SELECT });
        windowsMissing = true;
        sevenDayMissing = false;
        return r.map((x) => ({ ...x, ...noWindows }));
      },
      async () => {
        const r = await prisma.marketToken.findMany({ where, orderBy, take: limit, select: MARKET_TOKEN_LEGACY_SELECT });
        windowsMissing = true;
        sevenDayMissing = true;
        return r.map((x) => ({ ...x, ...noWindows, ...noSevenDay }));
      },
    ];
    const loadRows = async (): Promise<BoardRow[]> => {
      for (const tier of tiers) {
        try {
          return await tier();
        } catch (err) {
          if (!isMissingColumn(err)) throw err;
        }
      }
      throw new Error("no MarketToken select tier succeeded");
    };
    const rows = await loadRows();
    if (windowsMissing) console.error(`[market-tokens] ${MISSING_WINDOWS_HINT}`);
    if (sevenDayMissing) console.error(`[market-tokens] ${MISSING_7D_HINT}`);

    const newest = rows.reduce<number>(
      (acc, r) => Math.max(acc, r.lastSyncedAt.getTime()),
      0
    );
    const stale = rows.length === 0 || Date.now() - newest > STALE_AFTER_MS;

    // A stock's pool prices a raw token, which can stand for several shares.
    // The row says what one share costs, as the stock's own page does.
    const stocks = [...new Set(rows.flatMap((r) => stockTokenFor(r.chain, r.tokenAddress)?.chain ?? []))];
    const shares = new Map<string, (address: string) => number>(
      await Promise.all(stocks.map(async (c: StockToken["chain"]) => [c, await sharesPerToken(c)] as const))
    );
    const perShare = (chain: string, address: string, usd: number) => usd / (shares.get(chain)?.(address) ?? 1);

    return NextResponse.json({
      tokens: rows.map((r) => ({
        chain: r.chain,
        tokenAddress: r.tokenAddress,
        symbol: r.symbol,
        name: r.name,
        imageUrl: r.imageUrl,
        pairAddress: r.pairAddress,
        dexId: r.dexId,
        dexUrl: r.dexUrl,
        // Decimals cross the wire as numbers here (the board only ever
        // formats them); null stays null so the UI can print an em dash
        // instead of inventing a zero.
        priceUsd: r.priceUsd === null ? null : perShare(r.chain, r.tokenAddress, Number(r.priceUsd)),
        marketCapUsd: r.marketCapUsd === null ? null : Number(r.marketCapUsd),
        fdvUsd: r.fdvUsd === null ? null : Number(r.fdvUsd),
        volume24hUsd: r.volume24hUsd === null ? null : Number(r.volume24hUsd),
        liquidityUsd: r.liquidityUsd === null ? null : Number(r.liquidityUsd),
        change24hPct: r.change24hPct === null ? null : Number(r.change24hPct),
        change5mPct: r.change5mPct === null ? null : Number(r.change5mPct),
        change1hPct: r.change1hPct === null ? null : Number(r.change1hPct),
        change6hPct: r.change6hPct === null ? null : Number(r.change6hPct),
        // 7d from CoinGecko — served only within 24h of our fetch.
        change7dPct: servable7d(r.change7dPct === null ? null : Number(r.change7dPct), r.change7dAt),
        txns24h: r.txns24h,
        volume5mUsd: r.volume5mUsd === null ? null : Number(r.volume5mUsd),
        volume1hUsd: r.volume1hUsd === null ? null : Number(r.volume1hUsd),
        volume6hUsd: r.volume6hUsd === null ? null : Number(r.volume6hUsd),
        txns5m: r.txns5m,
        txns1h: r.txns1h,
        txns6h: r.txns6h,
        quoteSymbol: r.quoteSymbol,
        quoteAddress: r.quoteAddress,
        pairCreatedAt: r.pairCreatedAt?.toISOString() ?? null,
        lastSyncedAt: r.lastSyncedAt.toISOString(),
      })),
      stale,
      syncedAt: newest ? new Date(newest).toISOString() : null,
      ...(windowsMissing
        ? { degraded: "WINDOW_COLUMNS_MISSING" }
        : sevenDayMissing
          ? { degraded: "SEVEN_DAY_COLUMNS_MISSING" }
          : {}),
    });
  } catch (err) {
    // Degrade to an honest failure, never a 5xx that takes the tab down.
    console.error("[market-tokens] read failed:", (err as Error).message);
    return NextResponse.json({ tokens: [], stale: true, error: "READ_FAILED" });
  }
}
