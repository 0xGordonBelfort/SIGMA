"use client";

// TopGainersModule — dock view (founder 2026-10-09): the board's tokens
// ranked by 24-HOUR CHANGE, in the same card grammar as Live Tokens and
// Collections.
//
// REAL SOURCE, WIRED. GET /api/market-tokens?sort=gainers&limit=N reads the
// MarketToken table the DexScreener sync sweep materializes — Solana + Base +
// BNB + the EVM rails — and `SORTS.gainers` orders by
// `change24hPct desc nulls last` in Prisma. This is NOT a design mount: no
// fixture fallback exists on this view at all, because the one figure it
// ranks on is the one figure it must never invent. An empty table reads empty
// and says why.
//
// ⚠️ THE `stale` FLAG IS NOT DECORATION. The route reports `stale: true` when
// the newest row is older than 20 minutes (the sweep runs every 5), and the
// contract is explicit that "silently serving hour-old prices as live is the
// failure mode this flag exists to prevent". A gainers board is the most
// time-sensitive list in the product, so the banner says the age out loud
// rather than letting a stalled cron look like a quiet market.
//
// ⚠️ NULLS SORT LAST AND RENDER AN EM DASH, NEVER 0. The sort is done by
// Postgres (`nulls: "last"`), so a token DexScreener has no 24h change for
// cannot float to the top of a gainers list; and `pct()` from
// lib/marketplace/money.ts withholds for null, so it cannot read as "+0.00%"
// either. Those are two independent guarantees on the same figure, deliberately
// — a client-side re-sort is the obvious future change and it must not be able
// to break the second one.
//
// ⚠️ NO CHAIN BADGE, even though every row here carries a real `chain` and a
// `chainLabel` would be trivial. That is the standing founder decision
// recorded at TokenRow.tsx:43 (2026-08-28) for exactly this card style; see
// the note in ./DockListRow.
//
// Clicking a row opens the token's pair on the source aggregator when the
// sweep gave us a `dexUrl`, and REFUSES OUT LOUD when it did not — there is no
// in-app page keyed by `chain:address` for an external pair, so a silent
// no-op is the one thing a row must not do.

import { useCallback, useEffect, useState } from "react";
import { compactMoney, pct } from "@/lib/marketplace/money";
import {
  DockEmptyState,
  DockErrorBanner,
  DockListHeader,
  DockListRow,
  DockRowArt,
  DockRowSkeleton,
} from "./DockListRow";

/** Rows requested. The route has no product cap (founder 2026-08-28: "show
 *  everything it has"), so the caller states the window it wants — a dock
 *  column is not the place to stream the whole table. */
const LIMIT = 25;

/** Refetch cadence. The sweep writes every 5 minutes; polling faster only
 *  re-reads the same rows. */
const POLL_MS = 60_000;

/** The slice of /api/market-tokens this view reads. Deliberately narrower
 *  than the route's payload: naming only the fields drawn keeps a future
 *  column from quietly depending on one nobody checked. */
interface GainerRow {
  chain: string;
  tokenAddress: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  dexUrl: string | null;
  marketCapUsd: number | null;
  change24hPct: number | null;
}

interface State {
  rows: GainerRow[] | null;
  stale: boolean;
  /** The fetch failed AND there is nothing to show. A failed REFRESH keeps
   *  the last good rows and only raises `stale`. */
  failed: boolean;
}

export function TopGainersModule() {
  const [state, setState] = useState<State>({
    rows: null,
    stale: false,
    failed: false,
  });

  const load = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/market-tokens?sort=gainers&limit=${LIMIT}`,
        { headers: { accept: "application/json" } }
      );
      if (!res.ok) throw new Error(`BAD_STATUS_${res.status}`);
      const body = (await res.json()) as {
        tokens?: GainerRow[];
        stale?: boolean;
        error?: string;
      };
      // The route degrades to `{ tokens: [], stale: true, error }` rather
      // than a 5xx, so an error in the BODY is a real failure even on a 200.
      if (body.error) throw new Error(body.error);
      setState({
        rows: Array.isArray(body.tokens) ? body.tokens : [],
        stale: body.stale === true,
        failed: false,
      });
    } catch {
      setState((s) =>
        s.rows === null
          ? { rows: null, stale: false, failed: true }
          : // Keep the rows we have and mark them old. Blanking a populated
            // board on one dropped request is worse than saying it is stale.
            { ...s, stale: true }
      );
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const { rows, stale, failed } = state;

  if (rows === null && failed) {
    return (
      <DockErrorBanner
        text="Top gainers unavailable — the market sync could not be read."
        onRetry={() => void load()}
      />
    );
  }

  if (rows === null) {
    return (
      <div className="pt-2 pb-2" aria-busy="true">
        <DockListHeader left="Token" right="24h" />
        {Array.from({ length: 6 }, (_, i) => (
          <DockRowSkeleton key={i} />
        ))}
      </div>
    );
  }

  return (
    <div className="pt-2" data-testid="dock-top-gainers">
      {stale && rows.length > 0 && (
        <DockErrorBanner
          text="Market sync is behind — these figures are not live."
          onRetry={() => void load()}
        />
      )}
      <DockListHeader
        left={
          <>
            Token
            {rows.length > 0 && (
              <span className="ml-1.5 font-bold normal-case tracking-normal text-ink-600 tabular-nums">
                {rows.length}
              </span>
            )}
          </>
        }
        right="24h"
      />
      {rows.length === 0 ? (
        /* A TRUE ANSWER, SAID OUT LOUD. An empty MarketToken table means the
           DexScreener sweep has not run (or has nothing), which a founder
           reading a blank panel would otherwise read as a broken view. NEVER
           a fixture here: the ranking figure is the product. */
        <DockEmptyState
          title="No market rows to rank"
          body="Top gainers ranks the synced DexScreener board by 24-hour change. The board is empty, so there is nothing to rank yet."
        >
          <button
            type="button"
            onClick={() => void load()}
            className="mt-3 inline-flex h-7 items-center rounded-lg border border-ink-700 px-3 text-[11.5px] font-bold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            Check again
          </button>
        </DockEmptyState>
      ) : (
        <div className="pb-2">
          {rows.map((r) => {
            // The PERCENTAGE is this view's ranking key, so it takes the top
            // line and carries the colour — the mirror of Live Tokens, where
            // the market cap leads and the change sits under it. A withheld
            // change stays neutral: a green em dash is a claim.
            const tone =
              r.change24hPct == null
                ? ("neutral" as const)
                : r.change24hPct >= 0
                  ? ("up" as const)
                  : ("down" as const);
            // Captured so the click closure does not need a non-null
            // assertion on a field the refusal branch below depends on.
            const dexUrl = r.dexUrl;
            return (
              <DockListRow
                // `chain:address` — the same stable cross-chain identity the
                // middle column keys on. Two chains can hold the same symbol.
                key={`${r.chain}:${r.tokenAddress}`}
                art={<DockRowArt src={r.imageUrl} initials={r.symbol} />}
                name={r.symbol}
                sub={r.name}
                value={pct(r.change24hPct, 2)}
                valueTone={tone}
                valueSub={compactMoney(r.marketCapUsd, "USD")}
                valueSubTone="muted"
                valueSubTitle={
                  r.marketCapUsd == null
                    ? "DexScreener reported no market cap for this pair."
                    : undefined
                }
                ariaLabel={`Open ${r.symbol} on its source DEX`}
                onOpen={
                  dexUrl
                    ? () => window.open(dexUrl, "_blank", "noopener,noreferrer")
                    : undefined
                }
                refusal={
                  dexUrl
                    ? undefined
                    : "The sync has no pair link for this token, and there is no in-app page for an external pair yet."
                }
              />
            );
          })}
          {/* The window has a stated size, so a reader can tell "the top 25"
              from "everything there is". The route serves the whole table by
              default; this view asks for a page of it on purpose. */}
          <p className="px-4 pt-1 text-center text-[11px] text-ink-500">
            Ranked by 24-hour change — top {rows.length}
          </p>
        </div>
      )}
    </div>
  );
}
