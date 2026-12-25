// What the market list and the search know about a market BEYOND its ticker:
// a plain name to search by ("Nvidia" finds NVDA) and a kind. Crypto names
// come from CoinGecko with the market caps (src/app/api/perps/universe); this
// table covers the builder venues' stock, index, commodity, currency and
// pre-IPO markets, which no crypto source names. A ticker missing here is
// still listed and still found by its ticker; it only has no name to search.
// Names are words a trader types, so they include the common other name
// ("Alphabet (Google)", "Meta (Facebook)").
//
// The KIND a builder-venue market is filed under comes first from the
// venue's own category for it (`perpCategories`, read by the universe route;
// hl/universe.ts kindOfCategory), so a newly listed stock is under Stocks
// the day it lists. The kinds below are the fallback for a market the venue
// has not categorised, or while its categories cannot be read, and follow
// the venue's own filing: exchange-traded funds are stocks (as the venue
// lists them), the crypto market-cap indexes are crypto, Treasury yields
// ("rates") are indexes.

import { coinImageKey } from "../../lib/marketTokens/artShape";

export type MarketKind = "crypto" | "stock" | "preipo" | "index" | "commodity" | "fx" | "other";

type Named = readonly [name: string, kind: MarketKind];

const S = "stock" as const;
const P = "preipo" as const;
const I = "index" as const;
const C = "commodity" as const;
const F = "fx" as const;
const K = "crypto" as const;
const O = "other" as const;

/** Builder-venue tickers (the part after "dex:"), by ticker. */
export const BUILDER_NAMES: Readonly<Record<string, Named>> = {
  // Stocks
  AAPL: ["Apple", S],
  AAOI: ["Applied Optoelectronics", S],
  AMAT: ["Applied Materials", S],
  AMD: ["AMD (Advanced Micro Devices)", S],
  AMZN: ["Amazon", S],
  ARM: ["Arm Holdings", S],
  ASML: ["ASML", S],
  AVGO: ["Broadcom", S],
  BABA: ["Alibaba", S],
  BB: ["BlackBerry", S],
  BE: ["Bloom Energy", S],
  BIRD: ["Smartbird", S],
  BMNR: ["BitMine Immersion", S],
  BOT: ["RoboStrategy", S],
  BX: ["Blackstone", S],
  CAMBRICON: ["Cambricon", S],
  CBRS: ["Cerebras Systems", S],
  CIEN: ["Ciena", S],
  CIFR: ["Cipher Mining", S],
  COHR: ["Coherent", S],
  COIN: ["Coinbase", S],
  COST: ["Costco", S],
  CRCL: ["Circle", S],
  CRDO: ["Credo Technology", S],
  CRWD: ["CrowdStrike", S],
  CRWV: ["CoreWeave", S],
  CVX: ["Chevron", S],
  CXMT: ["ChangXin Memory (CXMT)", S],
  DELL: ["Dell", S],
  DKNG: ["DraftKings", S],
  EBAY: ["eBay", S],
  GEV: ["GE Vernova", S],
  GIGADEV: ["GigaDevice", S],
  GLW: ["Corning", S],
  GME: ["GameStop", S],
  GOOGL: ["Alphabet (Google)", S],
  GPRO: ["GoPro", S],
  HIMS: ["Hims & Hers", S],
  HOOD: ["Robinhood", S],
  HYUNDAI: ["Hyundai Motor", S],
  IBM: ["IBM", S],
  ICE: ["Intercontinental Exchange", S],
  INTC: ["Intel", S],
  IONQ: ["IonQ", S],
  IREN: ["IREN", S],
  JIO: ["Jio Platforms", S],
  KIOXIA: ["Kioxia", S],
  LITE: ["Lumentum", S],
  LLY: ["Eli Lilly", S],
  LRCX: ["Lam Research", S],
  MELI: ["MercadoLibre", S],
  META: ["Meta Platforms (Facebook)", S],
  MINIMAX: ["MiniMax", S],
  MRNA: ["Moderna", S],
  MRVL: ["Marvell", S],
  MSFT: ["Microsoft", S],
  MSTR: ["Strategy (MicroStrategy)", S],
  MU: ["Micron", S],
  NBIS: ["Nebius", S],
  NET: ["Cloudflare", S],
  NFLX: ["Netflix", S],
  NOK: ["Nokia", S],
  NOW: ["ServiceNow", S],
  NVDA: ["Nvidia", S],
  ORCL: ["Oracle", S],
  PANW: ["Palo Alto Networks", S],
  PLTR: ["Palantir", S],
  PURRDAT: ["Hyperliquid Strategies (PURR)", S],
  QCOM: ["Qualcomm", S],
  QNT: ["Quantinuum", S],
  RDDT: ["Reddit", S],
  RELIANCE: ["Reliance Industries", S],
  RIVN: ["Rivian", S],
  RKLB: ["Rocket Lab", S],
  SHAZ: ["Sharon AI", S],
  SHEIN: ["Shein", S],
  SKHX: ["SK hynix", S],
  SKHY: ["SK hynix (ADS)", S],
  SMCI: ["Super Micro Computer", S],
  SMSN: ["Samsung Electronics", S],
  SNDK: ["SanDisk", S],
  SOFI: ["SoFi", S],
  SOFTBANK: ["SoftBank", S],
  STRC: ["Strategy Stretch (STRC)", S],
  STX: ["Seagate", S],
  TCNT: ["Tencent", S],
  TENCENT: ["Tencent", S],
  TER: ["Teradyne", S],
  TSLA: ["Tesla", S],
  TSM: ["TSMC (Taiwan Semiconductor)", S],
  TTWO: ["Take-Two Interactive", S],
  TWST: ["Twist Bioscience", S],
  UMC: ["United Microelectronics", S],
  UNITREE: ["Unitree Robotics", S],
  USAR: ["USA Rare Earth", S],
  VST: ["Vistra", S],
  WDC: ["Western Digital", S],
  XIAOMI: ["Xiaomi", S],
  ZHIPU: ["Zhipu AI", S],
  ZM: ["Zoom", S],
  // Funds: the venue lists exchange-traded funds as stocks.
  DRAM: ["Roundhill Memory ETF", S],
  EWJ: ["iShares MSCI Japan ETF", S],
  EWT: ["iShares MSCI Taiwan ETF", S],
  EWY: ["iShares MSCI South Korea ETF", S],
  EWZ: ["iShares MSCI Brazil ETF", S],
  GDX: ["VanEck Gold Miners ETF", S],
  IGV: ["iShares Software ETF", S],
  KORU: ["Direxion South Korea Bull 3X ETF", S],
  KSTR: ["KraneShares STAR 50 ETF", S],
  LYTE: ["Roundhill Photonics & Optics ETF", S],
  MAGS: ["Roundhill Magnificent Seven ETF", S],
  MUU: ["Direxion Micron Bull 2X ETF", S],
  NCLD: ["Roundhill Neocloud ETF", S],
  SMH: ["VanEck Semiconductor ETF", S],
  SNXX: ["Tradr 2X Long SanDisk ETF", S],
  SOXL: ["Direxion Semiconductor Bull 3X ETF", S],
  SOXS: ["Direxion Semiconductor Bear 3X ETF", S],
  TLT: ["iShares 20+ Year Treasury Bond ETF", S],
  TQQQ: ["ProShares UltraPro QQQ (Nasdaq 3X)", S],
  URNM: ["Sprott Uranium Miners ETF", S],
  XBI: ["SPDR Biotech ETF", S],
  XLE: ["Energy Select Sector SPDR ETF", S],
  // Private companies (pre-IPO)
  ANT: ["Anthropic", P],
  ANTH: ["Anthropic", P],
  OAI: ["OpenAI", P],
  OURA: ["Oura", P],
  SPCX: ["SpaceX", P],
  // Indexes, and Treasury yields
  "10Y": ["US 10-year Treasury yield", I],
  "2Y": ["US 2-year Treasury yield", I],
  "30Y": ["US 30-year Treasury yield", I],
  BVIV: ["Bitcoin volatility index", I],
  JP225: ["Nikkei 225", I],
  KR200: ["KOSPI 200", I],
  NIFTY: ["Nifty 50", I],
  SP500: ["S&P 500", I],
  XYZ100: ["XYZ 100 (Nasdaq-100)", I],
  // Crypto on a builder venue: market-cap indexes and tokens
  ANSEM: ["Ansem", K],
  BTCD: ["Bitcoin dominance", K],
  DRV: ["Derive", K],
  OTHERS: ["Altcoin market cap (others)", K],
  TOTAL2: ["Crypto market cap excluding Bitcoin", K],
  TREAD: ["Tread.fi", K],
  PRL: ["Pearl", K],
  // Commodities
  BRENTOIL: ["Brent crude oil", C],
  CL: ["WTI crude oil", C],
  COPPER: ["Copper", C],
  GOLD: ["Gold", C],
  HO: ["Heating oil", C],
  NATGAS: ["Natural gas", C],
  PALLADIUM: ["Palladium", C],
  PLATINUM: ["Platinum", C],
  SILVER: ["Silver", C],
  // Currencies
  EUR: ["Euro", F],
  GBP: ["British pound", F],
  JPY: ["Japanese yen", F],
};

/** Names for the main venue's best-known crypto markets, so "Bitcoin" or
 *  "Solana" finds them even when the market-cap source is not configured
 *  (it supplies the rest). By the coin's own symbol (kPEPE → PEPE). */
export const CRYPTO_NAMES: Readonly<Record<string, string>> = {
  AAVE: "Aave",
  ADA: "Cardano",
  APT: "Aptos",
  ARB: "Arbitrum",
  ATOM: "Cosmos",
  AVAX: "Avalanche",
  BCH: "Bitcoin Cash",
  BNB: "BNB",
  BONK: "Bonk",
  BTC: "Bitcoin",
  CRV: "Curve",
  DOGE: "Dogecoin",
  DOT: "Polkadot",
  ENA: "Ethena",
  ETC: "Ethereum Classic",
  ETH: "Ethereum",
  FARTCOIN: "Fartcoin",
  FET: "Fetch.ai",
  FIL: "Filecoin",
  HBAR: "Hedera",
  HYPE: "Hyperliquid",
  ICP: "Internet Computer",
  INJ: "Injective",
  JUP: "Jupiter",
  LDO: "Lido DAO",
  LINK: "Chainlink",
  LTC: "Litecoin",
  NEAR: "NEAR Protocol",
  ONDO: "Ondo",
  OP: "Optimism",
  PAXG: "PAX Gold",
  PENDLE: "Pendle",
  PENGU: "Pudgy Penguins",
  PEPE: "Pepe",
  POL: "Polygon",
  PUMP: "Pump.fun",
  RENDER: "Render",
  SEI: "Sei",
  SHIB: "Shiba Inu",
  SOL: "Solana",
  SUI: "Sui",
  TAO: "Bittensor",
  TIA: "Celestia",
  TON: "Toncoin",
  TRUMP: "Official Trump",
  TRX: "Tron",
  UNI: "Uniswap",
  WIF: "dogwifhat",
  WLD: "Worldcoin",
  WLFI: "World Liberty Financial",
  XLM: "Stellar",
  XMR: "Monero",
  XRP: "XRP",
  ZEC: "Zcash",
};

/** The ticker a trader reads: "NVDA" for "xyz:NVDA", the coin itself on the
 *  main venue. */
export const tickerOf = (coin: string): string => {
  const i = coin.indexOf(":");
  return i < 0 ? coin : coin.slice(i + 1);
};

/** Name and kind for a coin. Main-venue coins are crypto and take the name
 *  the market-cap source gave (or none); builder-venue coins take this table's,
 *  else no name and "other". */
export function describeCoin(coin: string, cryptoName: string | null): { name: string | null; kind: MarketKind } {
  if (!coin.includes(":")) return { name: cryptoName ?? CRYPTO_NAMES[baseSymbol(coin).symbol] ?? null, kind: "crypto" };
  const hit = BUILDER_NAMES[tickerOf(coin)];
  return hit ? { name: hit[0], kind: hit[1] } : { name: null, kind: O };
}

/** The symbol a main-venue coin is known by elsewhere: the venue lists some
 *  small-priced coins in thousands with a "k" in front (kPEPE = 1,000 PEPE).
 *  Returns the symbol and the multiplier its price carries. */
export function baseSymbol(coin: string): { symbol: string; unit: number } {
  if (/^k[A-Z0-9]{2,}$/.test(coin)) return { symbol: coin.slice(1), unit: 1000 };
  return { symbol: coin, unit: 1 };
}

/** THE VENUE'S OWN ICON for one of its markets (founder, 2026-12-06: "market
 *  logos instead of letter tiles"): the picture the venue's own site shows
 *  for the market, by the market's own name there — `BTC`, `xyz:NVDA` — with
 *  a thousands market under the coin it is thousands of (kPEPE → PEPE). It is
 *  the second place the header's tile looks, after the market-cap source's
 *  row (hl/universe.ts `logo`), which has nothing for a builder venue's
 *  stocks, indexes and commodities. An address, not a promise: a market the
 *  venue has no icon for answers with a page, not a picture, so the image
 *  fails to load and the tile keeps its letter (PairLead.tsx). Keyed by the
 *  venue's exact market name: nothing is guessed from a ticker. */
export const VENUE_ICON_BASE = "https://app.hyperliquid.xyz/coins/";
export function venueIconUrl(coin: string): string | null {
  const name = coin.includes(":") ? coin : baseSymbol(coin).symbol;
  // The venue's names are letters, digits and one venue prefix; anything
  // else is not a market name and gets no address.
  if (!/^(?:[a-z0-9]+:)?[A-Za-z0-9]+$/.test(name)) return null;
  return `${VENUE_ICON_BASE}${name}.svg`;
}

/** THE MARKET'S LOGO AS THIS SITE'S OWN PICTURE (api/perps/logo): the coin's
 *  picture from the market-cap source where the list carries one (`logo`), else
 *  the venue's icon, or for a stock the venue has none for, the company's logo
 *  from elsewhere (perpLogos.ts). A page may copy it, so a trade is shared with
 *  its picture on the card. A market with no picture at all is a 404, and its
 *  tile shows the letter. Null: not a market's name. */
export function perpLogoUrl(coin: string, logo: string | null = null): string | null {
  if (!venueIconUrl(coin)) return null;
  const image = logo ? coinImageKey(logo) : null;
  return `/api/perps/logo/${coin}${image ? `?img=${encodeURIComponent(image)}` : ""}`;
}

// ── Search and order ────────────────────────────────────────────────────────

export interface Searchable {
  coin: string;
  name: string | null;
  volume24h: number;
  marketCap: number | null;
}

/** The query a trader types, reduced to what is matched: upper case, with a
 *  trailing "-PERP", "/USD", "-USD", "-USDC" or "PERP" dropped and the spaces
 *  trimmed, so "NVDA-PERP" and "nvda" are the same search. */
export function normalizeQuery(q: string): string {
  return q
    .trim()
    .toUpperCase()
    .replace(/[\s-]*(PERP|PERPETUAL)$/, "")
    .replace(/[-/\s]*USDC?$/, "")
    .trim();
}

/** How well one market answers a query; 0 = not at all. An exact ticker beats
 *  a ticker prefix, which beats a name prefix, which beats a name word, which
 *  beats anything else containing the text. */
function score(m: Searchable, q: string): number {
  const ticker = tickerOf(m.coin).toUpperCase();
  const base = baseSymbol(tickerOf(m.coin)).symbol.toUpperCase();
  if (ticker === q || base === q || m.coin.toUpperCase() === q) return 6;
  if (ticker.startsWith(q) || base.startsWith(q)) return 5;
  const name = m.name?.toUpperCase() ?? "";
  if (name.startsWith(q)) return 4;
  if (name && name.split(/[^A-Z0-9&]+/).some((w) => w.startsWith(q))) return 3;
  if (ticker.includes(q)) return 2;
  if (name.includes(q)) return 1;
  return 0;
}

export type MarketSort = "volume" | "marketCap";

/** Higher first; a market with no market cap sorts after every market that
 *  has one, and among themselves by 24h volume. */
export function compareMarkets(a: Searchable, b: Searchable, by: MarketSort): number {
  if (by === "marketCap") {
    const ac = a.marketCap ?? -1;
    const bc = b.marketCap ?? -1;
    if (ac !== bc) return bc - ac;
  }
  return b.volume24h - a.volume24h;
}

/** The list for a query and an order. With no query: every market, in that
 *  order. With one: the markets that match, best match first, then by that
 *  order — so "Nvidia" puts NVDA first and "SOL" puts SOL above SOLV. */
export function searchMarkets<T extends Searchable>(rows: readonly T[], query: string, by: MarketSort): T[] {
  const q = normalizeQuery(query);
  if (!q) return [...rows].sort((a, b) => compareMarkets(a, b, by));
  const hits: { m: T; s: number }[] = [];
  for (const m of rows) {
    const s = score(m, q);
    if (s > 0) hits.push({ m, s });
  }
  hits.sort((a, b) => b.s - a.s || compareMarkets(a.m, b.m, by));
  return hits.map((h) => h.m);
}

/** Whether a query names this market exactly: its ticker, its symbol
 *  (PEPE for kPEPE) or its full venue name ("xyz:NVDA"). */
export function isExactMatch(m: Searchable, query: string): boolean {
  const q = normalizeQuery(query);
  return q !== "" && score(m, q) === 6;
}

// ── The list's All / Crypto / Stocks filter ─────────────────────────────────

export type MarketFilter = "all" | "crypto" | "stocks";

/** Whether a market of this kind is listed under a filter (founder,
 *  2026-11-28). Stocks: what the venue lists as stocks, its exchange-traded
 *  funds included, and the pre-IPO companies (SpaceX, OpenAI, Anthropic).
 *  Indexes, commodities, Treasury yields, currencies and any market without
 *  a kind are under All only. */
export function inFilter(kind: MarketKind, filter: MarketFilter): boolean {
  if (filter === "crypto") return kind === "crypto";
  if (filter === "stocks") return kind === "stock" || kind === "preipo";
  return true;
}

// ── What the list shows: a filter, a query and the list's state ─────────────

/** The whole universe's read. Until it is "ready" the rows are the test
 *  network's own list, all crypto: they say nothing about stocks, nor about
 *  any market only mainnet lists. "error": no universe has arrived and the
 *  last read failed (the hook tries again every 20 s). */
export type UniverseState = "loading" | "ready" | "error";

/** The line an empty list shows instead of rows. */
export type EmptyLine = "loading" | "error" | "noMatchInFilter" | "noMatch" | "noneListed";

export interface ListView<T> {
  /** The markets the filter keeps, matched to the query, best first. */
  rows: T[];
  /** The market-cap order can be offered: a row the filter keeps has a cap
   *  (the caps are crypto's; under Stocks every figure would be "—"). */
  capOrder: boolean;
  /** The order used: the chosen one where `capOrder`, else volume. */
  by: MarketSort;
  /** The query has something to match (not empty, nor only "-PERP"). */
  hasQuery: boolean;
  /** Matches the filter hides (0 under All, with no query, or before the
   *  whole universe has arrived). */
  hidden: number;
  /** What Enter opens, or null. */
  best: T | null;
  /** `best` is outside the filter: the list turns to All so it is in view. */
  bestOutside: boolean;
  /** Enter must wait: the universe is still loading and the answer may be in
   *  it (no exact match among the rows yet). */
  waitForList: boolean;
  /** Which line to show while `rows` is empty; null when there are rows. */
  empty: EmptyLine | null;
}

/** Everything the market list decides for a filter, a query, the chosen
 *  order and the universe's state, as one pure function.
 *  - Search runs inside the filter. Once the universe is ready, the matches
 *    the filter hides are counted, so the list can offer them under All.
 *  - Enter opens the filter's best match, unless the filter hides an exact
 *    ticker and its own best is a weak match, a name or a substring ("HYPE"
 *    under Stocks opens HYPE, not Hyperliquid Strategies; a ticker prefix
 *    such as META for "MET" is never overridden); with no match in the
 *    filter, the best match among every market.
 *  - Before the universe is ready nothing outside the rows is known, so no
 *    match is looked for there, and an empty list says it is loading (or
 *    could not load) rather than that nothing matches. */
export function listView<T extends Searchable & { kind: MarketKind }>(
  markets: readonly T[],
  filter: MarketFilter,
  query: string,
  chosen: MarketSort,
  hasCaps: boolean,
  universe: UniverseState
): ListView<T> {
  const shown = filter === "all" ? markets : markets.filter((m) => inFilter(m.kind, filter));
  const capOrder = hasCaps && shown.some((m) => m.marketCap !== null);
  const by: MarketSort = capOrder ? chosen : "volume";
  const rows = searchMarkets(shown, query, by);
  const hasQuery = normalizeQuery(query) !== "";
  const everywhere = universe === "ready" && filter !== "all" && hasQuery ? searchMarkets(markets, query, by) : [];
  const hidden = Math.max(0, everywhere.length - rows.length);
  const inside = rows[0] ?? null;
  const outside = everywhere.find((m) => !inFilter(m.kind, filter)) ?? null;
  const insideScore = inside !== null && hasQuery ? score(inside, normalizeQuery(query)) : 0;
  const insideExact = insideScore === 6;
  // A hidden exact ticker wins only over a weak match in the filter (a name
  // or a substring, score 4 and under), never over a ticker that starts with
  // the query: "MET" under Stocks keeps Meta rather than opening the MET
  // token, "HO" keeps Robinhood rather than heating oil.
  const preferOutside = outside !== null && insideScore < 5 && isExactMatch(outside, query);
  const best = hasQuery ? (preferOutside || inside === null ? outside : inside) : null;
  let empty: EmptyLine | null = null;
  if (rows.length === 0) {
    if (universe === "loading") empty = "loading";
    else if (universe === "error") empty = "error";
    else if (hasQuery) empty = hidden > 0 ? "noMatchInFilter" : "noMatch";
    else empty = "noneListed";
  }
  return {
    rows,
    capOrder,
    by,
    hasQuery,
    hidden,
    best,
    bestOutside: best !== null && best !== inside,
    waitForList: universe === "loading" && hasQuery && !insideExact,
    empty,
  };
}

// ── The list picker's four lists ────────────────────────────────────────────

/** The lists the picker beside the market search offers (the perps mockup's
 *  Round 13; built 2026-12-06 — the row of All / Crypto / Stocks buttons it
 *  replaced had three). THE STAR IS THE WATCHLIST (founder, 2026-12-07: "a
 *  star icon for Watchlist, which holds your saved perps pairs; Trending,
 *  showing what's moving right now across tokens; Crypto, the full crypto
 *  list; and Stocks, the tokenized stock list. The star is not a perps
 *  label, it's the user's personal watchlist"; it read "Perps" and listed
 *  every perp until then). Watchlist is the pairs the reader saved
 *  (perpsWatchlist.ts); Trending is every market, by how far each has moved;
 *  Crypto and Stocks are each kind alone. */
export type MarketListId = "watchlist" | "trending" | "crypto" | "stocks";
export const MARKET_LIST_IDS: readonly MarketListId[] = ["watchlist", "trending", "crypto", "stocks"];

/** Which filter a list is: the kinds it keeps. The watchlist keeps every
 *  kind (a saved pair may be a stock) and is narrowed to the saved pairs by
 *  watchlistRows; a search from it runs over every market, which is how a
 *  pair to save is found. */
export const filterOfList = (list: MarketListId): MarketFilter =>
  list === "crypto" ? "crypto" : list === "stocks" ? "stocks" : "all";

/** The watchlist's rows: of `rows`, the pairs the reader saved, in the
 *  order `rows` is in (the list's own: by volume or market cap). A saved
 *  pair that is not listed right now is simply not in it. */
export function watchlistRows<T extends { coin: string }>(rows: readonly T[], saved: readonly string[]): T[] {
  if (saved.length === 0) return [];
  const set = new Set(saved);
  return rows.filter((m) => set.has(m.coin));
}

/** The list in use before the reader has picked one: their watchlist once it
 *  holds a pair, the crypto list until then (an empty watchlist is no list
 *  to open the page on). */
export const defaultList = (saved: readonly string[]): MarketListId => (saved.length > 0 ? "watchlist" : "crypto");

/** The list a market of this kind is in view under: where the picker turns
 *  when a search opens a market the list in use does not hold. Crypto and
 *  the stocks have lists of their own; an index, a commodity or a currency
 *  is under Trending, which holds every market. */
export const listOfKind = (kind: MarketKind): MarketListId =>
  inFilter(kind, "crypto") ? "crypto" : inFilter(kind, "stocks") ? "stocks" : "trending";

/** TRENDING's order: how far each market has moved in 24 hours, the largest
 *  move first, up or down alike; a market with no figure last; ties by 24h
 *  volume. It is a stand-in, as in the mockup: there is no trending feed,
 *  and the order is worked out from the list's own live figures. */
export function trendingOrder<T extends Searchable & { change24h: number | null }>(rows: readonly T[]): T[] {
  const move = (m: T) => (m.change24h == null || !Number.isFinite(m.change24h) ? -1 : Math.abs(m.change24h));
  return [...rows].sort((a, b) => move(b) - move(a) || b.volume24h - a.volume24h);
}
