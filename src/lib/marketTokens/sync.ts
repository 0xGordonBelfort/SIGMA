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
//   3. The fetch has a wall-clock BUDGET and may return a partial plan
//      (MarketFetch.unstarted > 0). Those rows are still written — rule 1
//      is about an EMPTY result, not a short one — but the prune is
//      withheld, because a call we never made says nothing about whether a
//      token still exists. Before the budget existed the whole invocation
//      was killed mid-fetch instead and NOTHING was written even for the
//      thirty queries that had already come back. That is the failure this
//      replaced, and rules 1 and 2 are unchanged by it.

import { prisma } from "@/lib/prisma";
import { runSevenDayStep, type SevenDayResult } from "./coingecko7d";
import {
  MARKET_TOKEN_WINDOW_FIELDS,
  MISSING_WINDOWS_HINT,
  isMissingColumn,
} from "./legacyColumns";

import {
  boardRuleViolation,
  fetchMarketTokens,
  outranksForTicker,
  quoteHasPrice,
  rereadTokens,
  tickerSizeUsd,
  tokenKey,
  type MarketFetch,
  type NormalizedToken,
} from "./dexscreener";

/** Set once a write proves the window/quote columns are absent, so the rest
 *  of the sweep skips straight to the legacy write. Per process. */
let windowsMissing = false;

function withoutWindows<T extends Record<string, unknown>>(d: T): Omit<T, (typeof MARKET_TOKEN_WINDOW_FIELDS)[number]> {
  const out: Record<string, unknown> = { ...d };
  for (const k of MARKET_TOKEN_WINDOW_FIELDS) delete out[k];
  return out as Omit<T, (typeof MARKET_TOKEN_WINDOW_FIELDS)[number]>;
}

export type SyncResult = {
  fetched: number;
  upserted: number;
  errors: number;
  pruned: number;
  /** Stored rows deleted for violating the board rules (LP tokens,
   *  or a smaller contract squatting a ticker). */
  superseded: number;
  /** The fetch came back empty — treated as an outage, not an empty market.
   *  This is the ONLY condition that stops the sweep writing anything. */
  degraded: boolean;
  /** The fetch returned rows but did not cover the whole plan — some calls
   *  failed, or the wall-clock budget ran out. Those rows are still written
   *  (refresh what you can); see `pruneSkipped` for what is withheld. */
  partial: boolean;
  /** Upstream coverage for this run — the degraded marker, in numbers.
   *  `unstarted > 0` means the budget truncated the plan. There is no column
   *  to persist this to; adding one is a schema change. Both callers surface
   *  it: the cron route spreads the result into its JSON body and
   *  scripts/sync-market-tokens.ts prints it. */
  coverage: { planned: number; ok: number; failed: number; unstarted: number };
  /** True when the prune was deliberately withheld because coverage was
   *  incomplete. Distinguishes "nothing was old enough to prune"
   *  (pruned = 0, pruneSkipped = false) from "we refused to judge". */
  pruneSkipped: boolean;
  /** Stored rows this run's queries did not find, read again by name. */
  refreshed: number;
  /** The 7d step (CoinGecko) — see src/lib/marketTokens/coingecko7d.ts. */
  sevenDay: SevenDayResult | null;
};

/** What the vendor says of a token's market: every column a price moves. */
const figuresOf = (t: NormalizedToken) => ({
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
  volume5mUsd: t.volume5mUsd,
  volume1hUsd: t.volume1hUsd,
  volume6hUsd: t.volume6hUsd,
  txns5m: t.txns5m,
  txns1h: t.txns1h,
  txns6h: t.txns6h,
  quoteSymbol: t.quoteSymbol,
  quoteAddress: t.quoteAddress,
  pairCreatedAt: t.pairCreatedAt,
});

/** A row the vendor has not confirmed in this long is dropped — but only
 *  on a run that actually succeeded (see the contract above). */
const PRUNE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** The 7d step must be done this long after the sync started — the cron
 *  route's maxDuration is 60s; this leaves a margin for the response. */
const SEVEN_DAY_DEADLINE_MS = 52_000;

/** The refresh stops here, which leaves the 7d step time for a call. */
const REFRESH_DEADLINE_MS = 40_000;

/** Below this many rows we assume a partial outage and skip pruning. */
const HEALTHY_BATCH = 20;

/** `opts` exists so the budget can be exercised through the REAL call path —
 *  real vendor, real upserts, real prune gate — rather than by asserting on
 *  arithmetic. Both production callers pass nothing. */
export async function runMarketTokenSync(
  now = new Date(),
  opts: { budgetMs?: number; concurrency?: number } = {}
): Promise<SyncResult> {
  const syncStartedAt = Date.now();
  const out: SyncResult = {
    fetched: 0,
    upserted: 0,
    errors: 0,
    pruned: 0,
    superseded: 0,
    degraded: false,
    partial: false,
    coverage: { planned: 0, ok: 0, failed: 0, unstarted: 0 },
    pruneSkipped: false,
    refreshed: 0,
    sevenDay: null,
  };

  let fetched: MarketFetch;
  try {
    fetched = await fetchMarketTokens(opts);
  } catch (err) {
    console.error("[market-tokens] fetch failed:", (err as Error).message);
    out.degraded = true;
    return out;
  }
  const tokens: NormalizedToken[] = fetched.tokens;

  out.coverage = {
    planned: fetched.planned,
    ok: fetched.ok,
    failed: fetched.failed,
    unstarted: fetched.unstarted,
  };
  out.partial = fetched.failed > 0 || fetched.unstarted > 0;

  out.fetched = tokens.length;
  if (tokens.length === 0) {
    // Rule 1, unchanged and still load-bearing. Return without touching a
    // single row. Partial coverage does NOT relax this: an empty list is an
    // outage whether we asked once or forty-one times.
    console.warn("[market-tokens] empty fetch — leaving existing rows intact");
    out.degraded = true;
    return out;
  }

  // The degraded MARKER. There is no column to persist it to — that needs a
  // schema change — so it is a structured log line plus the fields on
  // SyncResult, which both callers already surface verbatim.
  if (out.partial) {
    console.warn(
      `[market-tokens] PARTIAL COVERAGE — ${fetched.ok}/${fetched.planned} ` +
        `upstream calls ok, ${fetched.failed} failed, ${fetched.unstarted} ` +
        `never started` +
        (fetched.budgetExhausted ? " (wall-clock budget exhausted)" : "") +
        " — writing what landed."
    );
  }

  for (const t of tokens) {
    const data = {
      symbol: t.symbol,
      name: t.name,
      imageUrl: t.imageUrl,
      ...figuresOf(t),
      lastSyncedAt: now,
    };
    const write = (d: typeof data | Omit<typeof data, (typeof MARKET_TOKEN_WINDOW_FIELDS)[number]>) =>
      prisma.marketToken.upsert({
        where: {
          chain_tokenAddress: { chain: t.chain, tokenAddress: t.tokenAddress },
        },
        create: { chain: t.chain, tokenAddress: t.tokenAddress, ...d },
        update: d,
        // A narrow RETURNING: the default one names every declared column,
        // so it would hit the missing window columns even on a write that
        // leaves them out.
        select: { id: true },
      });
    try {
      if (windowsMissing) {
        await write(withoutWindows(data));
      } else {
        try {
          await write(data);
        } catch (err) {
          // The database has not run the 2026-10-23 window/quote SQL: keep
          // the board's real prices fresh with the columns it does have.
          if (!isMissingColumn(err)) throw err;
          windowsMissing = true;
          console.error(`[market-tokens] ${MISSING_WINDOWS_HINT}`);
          await write(withoutWindows(data));
        }
      }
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
          tokenAddress: true,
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
      //
      //     A token this run did not find is judged on what it IS, never on
      //     having gone quiet or fallen: refreshStoredTokens keeps its figures
      //     current, and one that has dropped to less than its own pool reads
      //     just like an LP token. It leaves by the week's prune, as ever.
      const found = new Set(tokens.map(tokenKey));
      for (const r of all) {
        const violation = boardRuleViolation({
          symbol: r.symbol,
          marketCapUsd: r.marketCapUsd === null ? null : Number(r.marketCapUsd),
          liquidityUsd: r.liquidityUsd === null ? null : Number(r.liquidityUsd),
          volume24hUsd: r.volume24hUsd === null ? null : Number(r.volume24hUsd),
        });
        const faded = violation === "dormant" || violation === "lp-token";
        if (violation && !(faded && !found.has(tokenKey(r)))) doomed.add(r.id);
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

  // Rule 2, TIGHTENED. Prune only after a genuinely healthy run — and
  // "healthy" now has to mean coverage as well as volume.
  //
  // HEALTHY_BATCH alone was sufficient while the fetch was all-or-nothing:
  // either every planned call ran or the caller got nothing. Now that the
  // fetch can hand back a truncated plan, "20 rows landed" no longer implies
  // "the vendor was asked about everything" — solana's eight seed queries
  // clear 20 on their own — so a chain whose queries never ran could go
  // unrefreshed run after run until its rows aged past PRUNE_AFTER_MS and
  // were deleted here. A call we never made is not evidence the vendor
  // dropped a token.
  //
  // Only `unstarted` gates this, NOT `failed`. A failed call is the ordinary
  // vendor flakiness this sweep already tolerated (before the null-vs-empty
  // split, getJson returned null and search() reported it as an empty page,
  // and the prune ran anyway). Blocking on any single failure would mean the
  // prune essentially never ran and the table would grow without bound.
  //
  // Failure direction: withholding a prune costs a stale row lingering up to
  // one more sweep past its seventh day. Running it on incomplete coverage
  // costs live tokens. The sweep runs every 5 minutes (vercel.json), so the
  // conservative side costs a wait.
  out.pruneSkipped = out.upserted >= HEALTHY_BATCH && fetched.unstarted > 0;
  if (out.upserted >= HEALTHY_BATCH && fetched.unstarted === 0) {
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

  out.refreshed = await refreshStoredTokens(tokens, syncStartedAt);

  // 7d from CoinGecko, on its own cadence (≤ every 20 min) — never throws,
  // never blanks a stored reading, skips without a key in production. It is
  // handed what is left of the cron's 60s (maxDuration) minus a margin, and
  // starts no CoinGecko call it cannot finish inside that.
  out.sevenDay = await runSevenDayStep(now, syncStartedAt + SEVEN_DAY_DEADLINE_MS);

  return out;
}

/**
 * Read again, by name, every stored token this run's queries did not turn up,
 * and any it did only in a pool that prices nothing (betterPool). Oldest
 * first, so a run that is short of time gets to the rest on the next one.
 *
 * `lastSyncedAt` is left alone. It says when a query last FOUND the token,
 * and the week's prune counts from there. A token the vendor no longer knows
 * keeps its last figures until then.
 */
async function refreshStoredTokens(swept: readonly NormalizedToken[], startedAt: number): Promise<number> {
  const deadline = startedAt + REFRESH_DEADLINE_MS;
  // Four calls a second, two for every thirty tokens; half the time is for
  // the writes.
  const room = Math.floor((deadline - Date.now()) / 1000) * 30;
  if (room <= 0) return 0;
  let count = 0;
  try {
    const rows = await prisma.marketToken.findMany({
      where: {
        OR: [
          { updatedAt: { lt: new Date(startedAt) } },
          ...swept
            .filter((t) => !quoteHasPrice(t.chain, t.quoteAddress))
            .map((t) => ({ chain: t.chain, tokenAddress: t.tokenAddress })),
        ],
      },
      orderBy: { updatedAt: "asc" },
      take: room,
      select: { id: true, chain: true, tokenAddress: true, pairAddress: true },
    });
    const now = await rereadTokens(rows, deadline - Date.now());
    for (const r of rows) {
      const t = now.get(tokenKey(r));
      if (!t) continue;
      if (Date.now() >= deadline) break;
      const data = { ...figuresOf(t), ...(t.imageUrl ? { imageUrl: t.imageUrl } : {}) };
      try {
        await prisma.marketToken.update({
          where: { id: r.id },
          data: windowsMissing ? withoutWindows(data) : data,
          select: { id: true },
        });
        count++;
      } catch (err) {
        console.error("[market-tokens] refresh failed for", tokenKey(r), (err as Error).message);
      }
    }
  } catch (err) {
    console.error("[market-tokens] refresh failed:", (err as Error).message);
  }
  return count;
}
