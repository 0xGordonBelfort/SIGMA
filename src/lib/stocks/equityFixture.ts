// equityFixture — the Stocks board's rows: the registry's tickers, with the
// live prices laid over them.
//
// REAL, every part of it. The ticker, the company name, the issuer and the
// Solana mint are read from PUMP_PAIRS (src/lib/launchpad/pumpPairs.ts): its
// `class: "equity"` rows are xStocks / Backpack Securities tokenised equities
// whose mints were read off mainnet-beta on 2026-09-22. The price, the 24h
// move and the market cap are the token's own mark (the pool it trades in, as
// lib/stocks/stockPrices.ts reads it for the portfolio), served by
// /api/stocks/marks: the price a buy here fills near.
//
// NO FIGURE HERE IS EVER MADE UP. The file is named for the sample prices the
// board drew before it had a feed (founder 2026-10-09), which the demo switch
// still brought back when the feed did not answer, until the founder asked on
// 2026-12-25 for every price and market cap to be the right one. A stock has a
// real price: a row that has none yet reads an em dash, switch on or off.

import { PUMP_PAIRS, type PumpPair } from "@/lib/launchpad/pumpPairs";

export type EquityFixtureRow = {
  /** `equity:<SYMBOL>`. */
  key: string;
  /** REAL — from PUMP_PAIRS. */
  symbol: string;
  /** REAL — from PUMP_PAIRS. */
  name: string;
  /** REAL — the tokenising issuer (xStocks / Backpack Securities). */
  issuer: string;
  /** REAL — the Solana mint, read off mainnet-beta on 2026-09-22. */
  mint: string;
  /** Its mark's (equityBoardRows). Null until there is one. */
  priceUsd: number | null;
  change24hPct: number | null;
  /** Its company's (companies.ts). */
  marketCapUsd: number | null;
};

/** The favourites-store key for an equity row.
 *
 *  `solana:<mint>` on purpose — that is the house `chain:address` shape the
 *  DEX board's own watchlist already uses (TokensPanel checks
 *  `favorites.has(r.key)` where key is `chain:address`), so a ticker starred
 *  from the docking station's ticket (a Stocks row's key IS this key) is the
 *  SAME entry a real Solana row for that mint would read. The
 *  alternative — a bare mint, or the fixture key — would have made the
 *  Stocks watchlist a private little store that nothing else could ever see. */
export function equityFavoriteKey(mint: string): string {
  return `solana:${mint}`;
}

/** The registry's equities, from the real PUMP_PAIRS table.
 *
 *  `address` is nullable on PumpPair (it is null for native SOL), so the
 *  filter below narrows on it as well as on the class — an equity row
 *  without a mint would be a registry bug, and dropping it beats rendering a
 *  row whose identity is `equity:undefined`. */
function buildRows(): readonly EquityFixtureRow[] {
  return (
    PUMP_PAIRS.filter(
      (p): p is PumpPair & { address: string } =>
        p.class === "equity" && typeof p.address === "string" && p.address.length > 0
    )
      .map((p) => ({
        key: `equity:${p.symbol}`,
        symbol: p.symbol,
        name: p.name,
        issuer: p.issuer,
        mint: p.address,
        priceUsd: null,
        change24hPct: null,
        marketCapUsd: null,
      }))
      // Alphabetical by ticker is the board's "All" order, so the default view
      // needs no sort of its own.
      .sort((a, b) => a.symbol.localeCompare(b.symbol))
  );
}

let registry: readonly EquityFixtureRow[] | null = null;

/** The registry's rows, with no figures. Built once, so the board keeps a
 *  stable array across renders: callers must not mutate it, and every caller
 *  below copies before sorting. */
export function equityFixtureRows(): readonly EquityFixtureRow[] {
  return (registry ??= buildRows());
}

// ── The live board ───────────────────────────────────────────────────────

/** One stock's venue mark, as /api/stocks/marks serves it. */
export type EquityMark = {
  priceUsd: number;
  change24hPct: number | null;
  marketCapUsd: number | null;
};

/** The feed as a page holds it: the marks by mint, or why there are none yet
 *  ("loading": not answered yet; "failed": it never has). */
export type EquityMarks = ReadonlyMap<string, EquityMark> | "loading" | "failed";

const liveRows = new WeakMap<ReadonlyMap<string, EquityMark>, readonly EquityFixtureRow[]>();

/** The Stocks board's rows, with the venue's prices laid over the registry: a
 *  stock the venue cannot mark, and every stock while there is no answer,
 *  keeps its em dashes. */
export function equityBoardRows(marks: EquityMarks): readonly EquityFixtureRow[] {
  const unpriced = equityFixtureRows();
  if (typeof marks === "string") return unpriced;
  let rows = liveRows.get(marks);
  if (!rows) {
    rows = unpriced.map((r) => {
      const m = marks.get(r.mint);
      return m ? { ...r, priceUsd: m.priceUsd, change24hPct: m.change24hPct, marketCapUsd: m.marketCapUsd } : r;
    });
    liveRows.set(marks, rows);
  }
  return rows;
}
