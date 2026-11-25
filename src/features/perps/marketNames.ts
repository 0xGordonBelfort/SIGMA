// What the market list and the search know about a market BEYOND its ticker:
// a plain name to search by ("Nvidia" finds NVDA) and a kind. Crypto names
// come from CoinGecko with the market caps (src/app/api/perps/universe); this
// table covers the builder venues' stock, index, commodity, currency and
// pre-IPO markets, which no crypto source names. A ticker missing here is
// still listed and still found by its ticker; it only has no name to search.
// Names are words a trader types, so they include the common other name
// ("Alphabet (Google)", "Meta (Facebook)").

export type MarketKind = "crypto" | "stock" | "index" | "commodity" | "fx" | "other";

type Named = readonly [name: string, kind: MarketKind];

const S = "stock" as const;
const I = "index" as const;
const C = "commodity" as const;
const F = "fx" as const;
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
  BMNR: ["BitMine Immersion", S],
  BX: ["Blackstone", S],
  CAMBRICON: ["Cambricon", S],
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
  OURA: ["Oura", S],
  PANW: ["Palo Alto Networks", S],
  PLTR: ["Palantir", S],
  QCOM: ["Qualcomm", S],
  RDDT: ["Reddit", S],
  RELIANCE: ["Reliance Industries", S],
  RIVN: ["Rivian", S],
  RKLB: ["Rocket Lab", S],
  SHEIN: ["Shein", S],
  SKHX: ["SK hynix", S],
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
  ZM: ["Zoom", S],
  // Private companies (pre-IPO)
  ANT: ["Anthropic", S],
  ANTH: ["Anthropic", S],
  MINIMAX: ["MiniMax", S],
  OAI: ["OpenAI", S],
  SPCX: ["SpaceX", S],
  ZHIPU: ["Zhipu AI", S],
  // Indexes and funds
  "10Y": ["US 10-year Treasury yield", I],
  "2Y": ["US 2-year Treasury yield", I],
  "30Y": ["US 30-year Treasury yield", I],
  BTCD: ["Bitcoin dominance", I],
  BVIV: ["Bitcoin volatility index", I],
  EWJ: ["iShares MSCI Japan ETF", I],
  EWT: ["iShares MSCI Taiwan ETF", I],
  EWY: ["iShares MSCI South Korea ETF", I],
  EWZ: ["iShares MSCI Brazil ETF", I],
  GDX: ["VanEck Gold Miners ETF", I],
  IGV: ["iShares Software ETF", I],
  JP225: ["Nikkei 225", I],
  KORU: ["Direxion South Korea Bull 3X ETF", I],
  KR200: ["KOSPI 200", I],
  MAGS: ["Roundhill Magnificent Seven ETF", I],
  NIFTY: ["Nifty 50", I],
  OTHERS: ["Altcoin market cap (others)", I],
  SMH: ["VanEck Semiconductor ETF", I],
  SOXL: ["Direxion Semiconductor Bull 3X ETF", I],
  SOXS: ["Direxion Semiconductor Bear 3X ETF", I],
  SP500: ["S&P 500", I],
  TLT: ["iShares 20+ Year Treasury Bond ETF", I],
  TOTAL2: ["Crypto market cap excluding Bitcoin", I],
  TQQQ: ["ProShares UltraPro QQQ (Nasdaq 3X)", I],
  URNM: ["Sprott Uranium Miners ETF", I],
  XBI: ["SPDR Biotech ETF", I],
  XLE: ["Energy Select Sector SPDR ETF", I],
  XYZ100: ["XYZ 100 (Nasdaq-100)", I],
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
