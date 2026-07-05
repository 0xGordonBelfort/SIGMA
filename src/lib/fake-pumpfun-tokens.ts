// DEV-ONLY: placeholder Pump.fun token directory used by the Trade
// view's search bar. Search filters this list by ticker / contract
// address. Replace with the real Pump.fun search API (or our own
// indexer) once the Trade view is wired up.
//
// Search for "FAKE_PUMPFUN_TOKENS" to find every reference at cleanup.

export interface FakePumpFunToken {
  /** Trading symbol — what users will type to find this token. */
  ticker: string;
  /** Long-form name shown next to the ticker. */
  name: string;
  /** Solana mint address — accepted as a search term so traders can
   *  paste a contract from anywhere and immediately load the chart. */
  address: string;
  /** Last-trade price in USD. Cosmetic only — chart shows live data. */
  priceUsd: number;
  /** 24h % change. Negative for red tickers, positive for green. */
  change24h: number;
  /** Market cap in USD — small social-proof line under the price. */
  marketCapUsd: number;
  /** All-time high in USD. Fixture rows carry a real number (always
   *  >= `priceUsd`); REAL Sigma launches carry `null` because nothing
   *  indexes their price history yet. Consumers must HIDE their ATH
   *  readout on `null` rather than invent a figure — the same
   *  no-ATH-source policy as FakeSigmaLaunch.athUsd → serializeForCard
   *  (`athUsd: null`) → LaunchCueCard hiding the stat. When present,
   *  surfaces in the live-room chart pill so the audience can see how
   *  far the token has retraced from its peak. */
  athUsd: number | null;
}

export const FAKE_PUMPFUN_TOKENS: FakePumpFunToken[] = [
  {
    ticker: "BONK",
    name: "Bonk",
    address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    priceUsd: 0.0000245,
    change24h: 12.4,
    marketCapUsd: 1_820_000_000,
    athUsd: 0.00006841,
  },
  {
    ticker: "WIF",
    name: "dogwifhat",
    address: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    priceUsd: 1.85,
    change24h: -3.2,
    marketCapUsd: 1_840_000_000,
    athUsd: 4.83,
  },
  {
    ticker: "POPCAT",
    name: "Popcat",
    address: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
    priceUsd: 0.92,
    change24h: 8.7,
    marketCapUsd: 905_000_000,
    athUsd: 2.14,
  },
  {
    ticker: "MEW",
    name: "cat in a dogs world",
    address: "MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5",
    priceUsd: 0.0061,
    change24h: -1.4,
    marketCapUsd: 540_000_000,
    athUsd: 0.01183,
  },
  {
    ticker: "PNUT",
    name: "Peanut the Squirrel",
    address: "2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump",
    priceUsd: 1.12,
    change24h: 24.6,
    marketCapUsd: 1_120_000_000,
    athUsd: 2.53,
  },
  {
    ticker: "GOAT",
    name: "Goatseus Maximus",
    address: "CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump",
    priceUsd: 0.74,
    change24h: -5.8,
    marketCapUsd: 740_000_000,
    athUsd: 1.36,
  },
  {
    ticker: "MOODENG",
    name: "Moo Deng",
    address: "ED5nyyWEzpPPiWimP8vYm7sD7TD3LAt3Q3gRTWHzPJBY",
    priceUsd: 0.21,
    change24h: 15.3,
    marketCapUsd: 210_000_000,
    athUsd: 0.7384,
  },
  {
    ticker: "SIGMA",
    name: "Sigma Reserve",
    address: "Sigma11111111111111111111111111111111111111",
    priceUsd: 0.0042,
    change24h: 41.2,
    marketCapUsd: 4_200_000,
    athUsd: 0.0042,
  },
  {
    ticker: "FWOG",
    name: "Fwog",
    address: "A8C3xuqscfmyLrte3VmTqrAq8kgMASius9AFNANwpump",
    priceUsd: 0.083,
    change24h: 6.1,
    marketCapUsd: 83_000_000,
    athUsd: 0.142,
  },
  {
    ticker: "MICHI",
    name: "michi",
    address: "5mbK36SZ7J19An8jFochhQS4of8g6BwUjbeCSxBSoWdp",
    priceUsd: 0.31,
    change24h: -2.7,
    marketCapUsd: 310_000_000,
    athUsd: 0.485,
  },
];

/**
 * Search the placeholder token list. Matches against ticker (case-insensitive)
 * and contract address. Returns up to `limit` results in priority order:
 * exact ticker → ticker prefix → ticker contains → address contains.
 */
export function searchFakePumpFunTokens(
  query: string,
  limit = 8
): FakePumpFunToken[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const exact: FakePumpFunToken[] = [];
  const prefix: FakePumpFunToken[] = [];
  const contains: FakePumpFunToken[] = [];
  const byAddress: FakePumpFunToken[] = [];

  for (const t of FAKE_PUMPFUN_TOKENS) {
    const tk = t.ticker.toLowerCase();
    const ad = t.address.toLowerCase();
    if (tk === q) exact.push(t);
    else if (tk.startsWith(q)) prefix.push(t);
    else if (tk.includes(q)) contains.push(t);
    else if (ad.includes(q)) byAddress.push(t);
  }

  return [...exact, ...prefix, ...contains, ...byAddress].slice(0, limit);
}
