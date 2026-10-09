// equityFixture — the Stocks board's SAMPLE rows.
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
//   SAMPLE the price and the 24h move. Both are a DETERMINISTIC function of
//          the ticker string (see `hash` below) — not random, so the server
//          render and the client render agree and a reload never reshuffles
//          the board, and not a quote, so nobody should ever act on it.
//
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ THE SAMPLE MARKING IS DERIVED, NEVER TRACKED
// ─────────────────────────────────────────────────────────────────────────────
// There is deliberately NO `sample: true` field on these rows. A boolean
// beside the data is how a label drifts out of step with the screen — the
// board filters, sorts and slices these rows, and any one of those steps can
// forget to carry a flag. Instead the marking lives IN the identity that is
// actually rendered: every key is `fixture:equity:<SYMBOL>`, and the panel
// asks `isEquityFixtureKey()` of the rows it just drew. The same reasoning
// (and the same ⚠️) is already written down in the dock's CollectionsModule,
// which derives its banner from `rows === FIXTURE_ROWS`.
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
//   3. The panel swaps `equityFixtureRows()` for that fetch. Nothing else in
//      the board changes: the row, the sort orders and the watchlist all read
//      the fields below by name.
// Until step 3 lands, every row keeps the `fixture:equity:` prefix and the
// board keeps its banner. Do NOT strip the prefix as a shortcut to hide the
// banner — the banner IS the prefix, and hiding it is the one failure this
// whole file is shaped to prevent.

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

export type EquityFixtureRow = {
  /** `fixture:equity:<SYMBOL>`. React key AND sample marking — see above. */
  key: string;
  /** REAL — from PUMP_PAIRS. */
  symbol: string;
  /** REAL — from PUMP_PAIRS. */
  name: string;
  /** REAL — the tokenising issuer (xStocks / Backpack Securities). */
  issuer: string;
  /** REAL — the Solana mint, read off mainnet-beta on 2026-09-22. */
  mint: string;
  /** SAMPLE. A deterministic function of `symbol`. Never a quote. */
  priceUsd: number;
  /** SAMPLE. A deterministic function of `symbol`. Never a quote. */
  change24hPct: number;
};

/** The favourites-store key for an equity row.
 *
 *  `solana:<mint>` on purpose — that is the house `chain:address` shape the
 *  DEX board's own watchlist already uses (TokensPanel checks
 *  `favorites.has(r.key)` where key is `chain:address`), so a ticker starred
 *  here is the SAME entry a real Solana row for that mint would read. The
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

/** Built ONCE at module load, from the real registry.
 *
 *  `address` is nullable on PumpPair (it is null for native SOL), so the
 *  filter below narrows on it as well as on the class — an equity row
 *  without a mint would be a registry bug, and dropping it beats rendering a
 *  row whose identity is `fixture:equity:undefined`. */
const ROWS: readonly EquityFixtureRow[] = PUMP_PAIRS.filter(
  (p): p is PumpPair & { address: string } =>
    p.class === "equity" && typeof p.address === "string" && p.address.length > 0
)
  .map((p) => ({
    key: `${EQUITY_FIXTURE_PREFIX}${p.symbol}`,
    symbol: p.symbol,
    name: p.name,
    issuer: p.issuer,
    mint: p.address,
    priceUsd: samplePrice(p.symbol),
    change24hPct: sampleChange(p.symbol),
  }))
  // Alphabetical by ticker is the board's "All" order, so the default view
  // needs no sort of its own.
  .sort((a, b) => a.symbol.localeCompare(b.symbol));

/** The sample board. Returns the shared frozen array — callers must not
 *  mutate it, and every caller below copies before sorting. */
export function equityFixtureRows(): readonly EquityFixtureRow[] {
  return ROWS;
}
