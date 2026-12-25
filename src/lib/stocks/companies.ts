// The company (or fund) behind each stock token Sigma lists: how many shares of
// it there are, and its logo.
//
// Founder, 2026-12-25: "make sure the prices and the markets are correct
// metrics for these tokens", and "Make sure all the stocks and equities have
// graphics as well."
//
// ── THE SHARES ──
// A venue's market cap for a stock token is its price times the tokens its
// issuer has minted on that one chain: NVIDIA read $16.2M on Base. A stock's
// market cap is its company's, every share of it at today's price: about $3.4T.
// SHARES is that count in millions, from each company's own filings (a
// fund's units from its listing), read on STOCK_SHARES_READ_ON.
// ⚠️ A stock split changes its row that same day, and buybacks move one by a
// few percent a year: read them again every quarter.
//
// ── THE LOGOS ──
// Each company's is served from this site (api/stocks/logo), which knows where
// it comes from (companyLogos.ts).
//
// Looked up through a stock's registry row (spotEquities companyFor), never by
// a ticker alone: a meme can call itself AAPL.
//
// Pure: no React, no fetch.

export interface Company {
  ticker: string;
  /** Shares outstanding, in millions. */
  shares: number;
  /** An address on this site. */
  logo: string;
}

export const STOCK_SHARES_READ_ON = "2026-12-25";

/** What the whole company is worth, in dollars, at this price for a share. */
export const companyCap = (c: Pick<Company, "shares">, shareUsd: number): number => c.shares * 1e6 * shareUsd;

const SHARES: Readonly<Record<string, number>> = {
  AAPL: 14532.182,
  AMC: 892.605,
  AMZN: 10813.138,
  AVGO: 4783.976,
  BA: 792.45,
  BABA: 2503.686,
  BB: 584.022,
  BOT: 24.495,
  "BRK.B": 2125.297,
  BULL: 461.451,
  COIN: 264.756,
  COST: 443.773,
  CRCL: 256.553,
  DELL: 623.532,
  DFDV: 40.053,
  DJT: 586.845,
  DKNG: 466.242,
  DNUT: 173.5,
  DRAM: 300.21,
  GME: 504.885,
  GOOGL: 12223,
  GPRO: 223.476,
  GRND: 176.73,
  HIMS: 234.413,
  HOOD: 900.491,
  HTZ: 357.466,
  IBM: 945.121,
  INTC: 5315,
  JNJ: 2407.31,
  KO: 4301.902,
  LLY: 940.745,
  LMT: 231.005,
  LULU: 102.802,
  MCD: 705.785,
  META: 2556.241,
  MGM: 253.011,
  MRNA: 404.621,
  MRVL: 878.2,
  MSFT: 7426.195,
  MSTR: 422.354,
  MU: 1130.655,
  NBIS: 292.902,
  NKE: 1485.309,
  NVDA: 24000,
  PFE: 5699.854,
  PLTR: 2409.502,
  QQQ: 704.95,
  QUBT: 226.932,
  RBLX: 715.713,
  RDDT: 193.094,
  RIVN: 1463.799,
  SHOP: 1286.953,
  SKHY: 6874.232,
  SNAP: 1726.577,
  SNDK: 1138.315,
  SPCX: 13581.064,
  SPHR: 35.914,
  SPY: 1065.632,
  STRC: 263.425,
  TSLA: 3952.758,
  TTWO: 187.213,
  UPS: 851.469,
  VIDA: 15.332,
  WEN: 191.243,
};

/** Two registry symbols are not their ticker with an issuer's letter behind it. */
const TICKER_OF: Readonly<Record<string, string>> = { APPLX: "AAPL", BRKX: "BRK.B" };

function listed(ticker: string): Company | null {
  const shares = SHARES[ticker];
  // Asked its type, not whether it is there: every object has a "constructor".
  return typeof shares === "number" ? { ticker, shares, logo: `/api/stocks/logo/${ticker}` } : null;
}

/** The company with exactly this ticker, for a list that names companies by
 *  theirs. companyOf below would take "MUU", a fund, for Micron. */
export const companyByTicker = (ticker: string): Company | null => listed(ticker);

/** The company a registry symbol is a share of: "NVDA" itself, or the same
 *  with its issuer's letter ("NVDAX", "NVDAc"). */
export function companyOf(symbol: string): Company | null {
  return listed(TICKER_OF[symbol] ?? symbol) ?? listed(symbol.slice(0, -1));
}
