// equityFixture — the Stocks board's rows: the registry's tickers, the LIVE
// prices laid over them (equityBoardRows, at the foot), and the SAMPLE rows
// the board drew before there was a feed and still falls back to.
//
// ── 2026-12-23: THE FEED IS WIRED ──
// Founder: "put real prices on the stocks list." The three steps this file
// lists further down ("WHAT HAS TO HAPPEN FOR THIS TO BECOME REAL") are done,
// with one difference: the feed is not Pyth's quote for the underlying share
// but the VENUE MARK of the token itself (the pool it trades in, as
// lib/stocks/stockPrices.ts reads it for the portfolio), served by
// /api/stocks/marks. That is the price a buy here actually fills near.
// Everything below about sample rows still holds, for the one case left: the
// feed has not answered at all. Then the board draws exactly what it drew
// before (sample prices under their banner with the demo switch on, dashes
// with it off).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THIS FILE EXISTS, IN THE FOUNDER'S OWN WORDS
// ─────────────────────────────────────────────────────────────────────────────
// "Stocks ships as chrome with mock data — a fixture set of equity tickers —
// until the Pyth API is piped in." (2026-10-09.) So the Stocks tab is a real
// tab with a real layout over figures that are NOT quotes, and everything
// below is built so that can never be mistaken for anything else.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT IS REAL HERE AND WHAT IS NOT
// ─────────────────────────────────────────────────────────────────────────────
//   REAL   the ticker, the company name, the issuer and the Solana mint. All
//          four are read from PUMP_PAIRS (src/lib/launchpad/pumpPairs.ts) —
//          the 65 `class: "equity"` rows, which are xStocks / Backpack
//          Securities tokenised equities whose mints were read off
//          mainnet-beta on 2026-09-22. No company name on this board was
//          invented; inventing one would have been the easy path and the
//          wrong one, because a made-up ticker makes the whole tab a prop.
//   SAMPLE the price and the 24h move — WITH THE VIEWER'S DEMO SWITCH ON
//          ONLY. Both are a DETERMINISTIC function of the ticker string (see
//          `hash` below) — not random, so the server render and the client
//          render agree and a reload never reshuffles the board, and not a
//          quote, so nobody should ever act on it.
//   NULL   the price and the 24h move with the switch OFF (founder
//          2026-10-19, reversing the 2026-10-09 sanction above for real
//          viewers): the real tickers, an em dash for both figures and an
//          "Equity prices coming soon" note. No sample number reaches a
//          viewer who has not asked for demo content.
//
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ THE SAMPLE MARKING IS DERIVED, NEVER TRACKED
// ─────────────────────────────────────────────────────────────────────────────
// There is deliberately NO `sample: true` field on these rows. A boolean
// beside the data is how a label drifts out of step with the screen — the
// board filters, sorts and slices these rows, and any one of those steps can
// forget to carry a flag. Instead the marking lives IN the identity that is
// actually rendered: every SAMPLE key is `fixture:equity:<SYMBOL>`, and the
// panel asks `isEquityFixtureKey()` of the rows it just drew. An UNPRICED row
// (switch off) carries no sample figure, so it is not a fixture row and its
// key is `equity:<SYMBOL>` — the banner then has nothing to describe. The
// same reasoning (and the same ⚠️) is already written down in the dock's
// CollectionsModule, which derives its banner from `rows === FIXTURE_ROWS`.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT HAS TO HAPPEN FOR THIS TO BECOME REAL
// ─────────────────────────────────────────────────────────────────────────────
// Exactly one thing: a price feed. Concretely —
//   1. A server route that reads Pyth for these mints' underlying equities
//      (the Pyth key already exists in the environment; nothing here reads
//      it, because a client-side key read is a leak and this file is shared
//      with the browser).
//   2. That route returns priceUsd + change24hPct per ticker, nulls included
//      — a feed with a gap must hand back `null`, never 0, so money()'s
//      fail-closed em dash still does its job.
//   3. The panel swaps `equityFixtureRows(demo)` for that fetch. Nothing else in
//      the board changes: the board maps each row onto TokenRow — the same
//      card the Memes board draws (stockBoardToken in the feed's
//      TokensPanel) — and that mapping, the sort orders and the watchlist
//      all read the fields below by name. The docking station gets the price
//      the moment a row's key stops carrying the fixture prefix: until then
//      dockTokenFor() strips the sample figures before a row opens it.
// Until step 3 lands, every SAMPLE row keeps the `fixture:equity:` prefix and
// the board keeps its banner (an unpriced board keeps its "coming soon" note).
// Do NOT strip the prefix as a shortcut to hide the banner — the banner IS
// the prefix, and hiding it is the one failure this whole file is shaped to
// prevent.

import { PUMP_PAIRS, type PumpPair } from "@/lib/launchpad/pumpPairs";

/** The marking. Every fixture row's key starts with this, and the panel's
 *  "sample data" banner is a question asked of the rendered keys rather than
 *  of a flag stored next to them. */
export const EQUITY_FIXTURE_PREFIX = "fixture:equity:";

/** True when `key` identifies a sample equity row. The panel calls this on
 *  the list it has just built, so the banner can never describe a different
 *  set of rows than the one on screen. */
export function isEquityFixtureKey(key: string): boolean {
  return key.startsWith(EQUITY_FIXTURE_PREFIX);
}

/** The key prefix of an UNPRICED registry row (the demo switch off). NOT a
 *  sample marking — these rows carry no sample figure. */
const EQUITY_UNPRICED_PREFIX = "equity:";

export type EquityFixtureRow = {
  /** `fixture:equity:<SYMBOL>` on a sample row, `equity:<SYMBOL>` on an
   *  unpriced one. React key AND sample marking — see above. */
  key: string;
  /** REAL — from PUMP_PAIRS. */
  symbol: string;
  /** REAL — from PUMP_PAIRS. */
  name: string;
  /** REAL — the tokenising issuer (xStocks / Backpack Securities). */
  issuer: string;
  /** REAL — the Solana mint, read off mainnet-beta on 2026-09-22. */
  mint: string;
  /** SAMPLE (demo switch on): a deterministic function of `symbol`, never a
   *  quote. NULL with the switch off — there is no equity price feed yet. */
  priceUsd: number | null;
  /** SAMPLE (demo switch on): a deterministic function of `symbol`, never a
   *  quote. NULL with the switch off — there is no equity price feed yet. */
  change24hPct: number | null;
  /** LIVE rows only (equityBoardRows): the token's market cap as its venue
   *  reports it. A sample row and an unpriced row carry none. */
  marketCapUsd?: number | null;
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

/** FNV-1a (32-bit), the smallest stable string hash worth writing down.
 *
 *  Deterministic is the whole point: Math.random() here would reshuffle the
 *  board between the server HTML and the client's first render, which is a
 *  hydration mismatch, and would reshuffle it again on every reload, which
 *  makes a "price" that visibly isn't one — but as an accident rather than as
 *  a stated fact, which is worse than either. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** $12.00 … $491.99 — the band real tokenised equities actually trade in, so
 *  the column's width and decimal alignment are exercised honestly even
 *  though the figure itself is not a quote. */
function samplePrice(symbol: string): number {
  return Math.round((12 + (hash(symbol) % 48_000) / 100) * 100) / 100;
}

/** −6.00% … +6.00%, so both tones of the change column render. A different
 *  shift of the same hash, so a ticker's price and its move are not visibly
 *  the same number twice. */
function sampleChange(symbol: string): number {
  const raw = ((hash(symbol) >>> 7) % 1201) / 100 - 6;
  return Math.round(raw * 100) / 100;
}

/** The registry's equities, from the real PUMP_PAIRS table.
 *
 *  `address` is nullable on PumpPair (it is null for native SOL), so the
 *  filter below narrows on it as well as on the class — an equity row
 *  without a mint would be a registry bug, and dropping it beats rendering a
 *  row whose identity is `fixture:equity:undefined`. */
function buildRows(sample: boolean): readonly EquityFixtureRow[] {
  return (
    PUMP_PAIRS.filter(
      (p): p is PumpPair & { address: string } =>
        p.class === "equity" && typeof p.address === "string" && p.address.length > 0
    )
      .map((p) => ({
        key: `${sample ? EQUITY_FIXTURE_PREFIX : EQUITY_UNPRICED_PREFIX}${p.symbol}`,
        symbol: p.symbol,
        name: p.name,
        issuer: p.issuer,
        mint: p.address,
        priceUsd: sample ? samplePrice(p.symbol) : null,
        change24hPct: sample ? sampleChange(p.symbol) : null,
      }))
      // Alphabetical by ticker is the board's "All" order, so the default view
      // needs no sort of its own.
      .sort((a, b) => a.symbol.localeCompare(b.symbol))
  );
}

/** Built lazily, once per variant, so the board keeps a stable array across
 *  renders. Both are viewer-independent: the unpriced rows are the registry
 *  alone, and the sample memo is only ever built for — and read by — a
 *  demo-switch-on caller. */
let unpricedRows: readonly EquityFixtureRow[] | null = null;
let sampleRows: readonly EquityFixtureRow[] | null = null;

/** The Stocks board. `demo` is the viewer's demo switch: ON → the sample
 *  prices; OFF → the same real tickers with null price and 24h move. Returns
 *  a shared array — callers must not mutate it, and every caller below
 *  copies before sorting. */
export function equityFixtureRows(demo: boolean): readonly EquityFixtureRow[] {
  if (!demo) return (unpricedRows ??= buildRows(false));
  return (sampleRows ??= buildRows(true));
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

/** The Stocks board's rows, with the venue's prices laid over the registry.
 *
 *   marks by mint   every ticker, each with its own mark's price, 24h move
 *                   and market cap. A stock the venue cannot mark keeps its
 *                   em dashes: a LIVE board never mixes a sample figure in,
 *                   so the demo switch changes nothing here.
 *   "loading"       the tickers with no figures, for the moment before the
 *                   first answer (never a flash of sample prices).
 *   "failed"        no feed at all: equityFixtureRows(demo), exactly what the
 *                   board drew before it had one.
 *
 *  A live row's key is `equity:<SYMBOL>`, never the fixture prefix: the
 *  "Sample prices" banner asks its question of the keys on screen, so it is
 *  gone the moment the rows are real and back the moment they are not. */
export function equityBoardRows(demo: boolean, marks: EquityMarks): readonly EquityFixtureRow[] {
  if (marks === "failed") return equityFixtureRows(demo);
  const unpriced = equityFixtureRows(false);
  if (marks === "loading") return unpriced;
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
