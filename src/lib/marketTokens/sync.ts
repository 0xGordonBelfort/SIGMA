// sync — materializes DexScreener's view of the market into MarketToken.
//
// Contract: REFRESH WHAT YOU CAN, DESTROY NOTHING.
//
// The board is read by users continuously, so a vendor outage must be
// invisible rather than catastrophic. Two rules follow from that and both
// are load-bearing:
//
//   1. An EMPTY fetch is treated as a FAILED fetch, never as "the market
//      is empty". Wiping 200 real rows because DexScreener 502'd for
//      thirty seconds would be the worst possible reading of the data.
//   2. Pruning only ever runs AFTER a healthy batch landed, and only
//      removes rows the vendor has not confirmed for a week. A partial
//      outage therefore leaves stale rows in place — visibly stale via
//      lastSyncedAt — instead of deleting them.

import { prisma } from "@/lib/prisma";
import {
  boardRuleViolation,
  fetchMarketTokens,
  outranksForTicker,
  tickerSizeUsd,
  type NormalizedToken,
} from "./dexscreener";

export type SyncResult = {
  fetched: number;
  upserted: number;
  errors: number;
  pruned: number;
  /** Stored rows deleted for violating the board rules (LP tokens,
   *  or a smaller contract squatting a ticker). */
  superseded: number;
  /** The fetch came back empty — treated as an outage, not an empty market. */
  degraded: boolean;
};

/** A row the vendor has not confirmed in this long is dropped — but only
 *  on a run that actually succeeded (see the contract above). */
const PRUNE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** Below this many rows we assume a partial outage and skip pruning. */
const HEALTHY_BATCH = 20;

export async function runMarketTokenSync(now = new Date()): Promise<SyncResult> {
  const out: SyncResult = {
    fetched: 0,
    upserted: 0,
    errors: 0,
    pruned: 0,
    superseded: 0,
    degraded: false,
  };

  let tokens: NormalizedToken[] = [];
  try {
    tokens = await fetchMarketTokens();
  } catch (err) {
    console.error("[market-tokens] fetch failed:", (err as Error).message);
    out.degraded = true;
    return out;
  }

  out.fetched = tokens.length;
  if (tokens.length === 0) {
    // Rule 1. Return without touching a single row.
    console.warn("[market-tokens] empty fetch — leaving existing rows intact");
    out.degraded = true;
    return out;
  }

  for (const t of tokens) {
    const data = {
      symbol: t.symbol,
      name: t.name,
      imageUrl: t.imageUrl,
      pairAddress: t.pairAddress,
      dexId: t.dexId,
      dexUrl: t.dexUrl,
      priceUsd: t.priceUsd,
      marketCapUsd: t.marketCapUsd,
      fdvUsd: t.fdvUsd,
      volume24hUsd: t.volume24hUsd,
      liquidityUsd: t.liquidityUsd,
      change24hPct: t.change24hPct,
      change5mPct: t.change5mPct,
      change1hPct: t.change1hPct,
      change6hPct: t.change6hPct,
      txns24h: t.txns24h,
      pairCreatedAt: t.pairCreatedAt,
      lastSyncedAt: now,
    };
    try {
      await prisma.marketToken.upsert({
        where: {
          chain_tokenAddress: { chain: t.chain, tokenAddress: t.tokenAddress },
        },
        create: { chain: t.chain, tokenAddress: t.tokenAddress, ...data },
        update: data,
      });
      out.upserted++;
    } catch (err) {
      // One bad row must not abandon the other 199.
      out.errors++;
      console.error(
        "[market-tokens] upsert failed for",
        `${t.chain}:${t.tokenAddress}`,
        (err as Error).message
      );
    }
  }

  // ── Enforce the board's rules on STORED rows, not just on new ones ──
  //
  // Filtering at ingest is not enough: rows written by an EARLIER run,
  // under earlier (or absent) rules, sit in the table forever. That is
  // exactly what happened on the first sweep — it stored 5 "SOL-USDT" LP
  // tokens and three impostor tickers, and a fix that only screened new
  // fetches left every one of them on the board.
  //
  // So the sweep re-applies the current rules to everything it can see:
  //   a. drop LP/pool tokens (market cap ≈ liquidity), and
  //   b. keep exactly one contract per (chain, ticker) — the biggest.
  // Both run only after a healthy batch, so an outage can never empty the
  // board by "cleaning" it.
  if (out.upserted >= HEALTHY_BATCH) {
    try {
      const all = await prisma.marketToken.findMany({
        select: {
          id: true,
          chain: true,
          symbol: true,
          marketCapUsd: true,
          fdvUsd: true,
          liquidityUsd: true,
          volume24hUsd: true,
        },
      });

      const doomed = new Set<string>();

      // (a) Every board rule, from the SAME predicate ingest uses —
      //     stablecoins, implausible caps, LP tokens, dormant pools,
      //     thin liquidity.
      for (const r of all) {
        const violation = boardRuleViolation({
          symbol: r.symbol,
          marketCapUsd: r.marketCapUsd === null ? null : Number(r.marketCapUsd),
          liquidityUsd: r.liquidityUsd === null ? null : Number(r.liquidityUsd),
          volume24hUsd: r.volume24hUsd === null ? null : Number(r.volume24hUsd),
        });
        if (violation) doomed.add(r.id);
      }

      // (b) One contract per ticker — largest market cap wins, among the
      //     rows that survived (a).
      // `mc = marketCapUsd === null ? -1 : …` used to decide this, and the
      // loser is DELETED below — so an unpriced row lost its ticker to any
      // priced one, however small, and was removed. Same rule as the ingest
      // dedup, imported rather than restated so the two cannot drift.
      const num = (d: { toString(): string } | null): number | null =>
        d === null ? null : Number(d);
      type Held = { id: string; sizeUsd: number | null; liquidityUsd: number | null };
      const best = new Map<string, Held>();
      for (const r of all) {
        if (doomed.has(r.id)) continue;
        const key = `${r.chain}:${r.symbol.toUpperCase()}`;
        const cand: Held = {
          id: r.id,
          sizeUsd: tickerSizeUsd({
            marketCapUsd: num(r.marketCapUsd),
            fdvUsd: num(r.fdvUsd),
            volume24hUsd: num(r.volume24hUsd),
          }),
          liquidityUsd: num(r.liquidityUsd),
        };
        const prev = best.get(key);
        if (!prev) {
          best.set(key, cand);
        } else if (outranksForTicker(cand, prev)) {
          doomed.add(prev.id);
          best.set(key, cand);
        } else {
          doomed.add(r.id);
        }
      }

      if (doomed.size) {
        const res = await prisma.marketToken.deleteMany({
          where: { id: { in: [...doomed] } },
        });
        out.superseded = res.count;
      }
    } catch (err) {
      console.error("[market-tokens] rule enforcement failed:", (err as Error).message);
    }
  }

  // Rule 2. Prune only after a genuinely healthy run.
  if (out.upserted >= HEALTHY_BATCH) {
    const cutoff = new Date(now.getTime() - PRUNE_AFTER_MS);
    try {
      const res = await prisma.marketToken.deleteMany({
        where: { lastSyncedAt: { lt: cutoff } },
      });
      out.pruned = res.count;
    } catch (err) {
      console.error("[market-tokens] prune failed:", (err as Error).message);
    }
  }

  return out;
}
