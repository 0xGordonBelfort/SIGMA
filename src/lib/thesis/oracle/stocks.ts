// Stock thesis markets: which market prices a stock token, and the check
// against a second source (founder, 2026-12-11).
//
// "Stock thesis markets resolve from Hyperliquid equity perp marks, EVM oracle
// stays as the cross-check, Pith remains stubbed for liquidity pairs only."
//
// ONE CANONICAL PRICE PER SHARE. NVDAX on Solana, NVDAc on Base and the xyz
// venue's NVDA perp are one asset with one price, whichever chain the token
// settles on. A token is mapped by its exact registry identity
// (src/lib/stocks/spotEquities.ts), never by a ticker. Each row below was
// generated from the registry on 2026-12-11 and kept only where the registry's
// company name matched the share mainnet's xyz venue lists. BOT (RoboStrategy),
// DRAM (an ETF), SPCX (pre-IPO SpaceX) and SKHY (a Korean listing) were left
// out: nothing here proves they are the xyz market of the same name.
//
// The marks are mainnet's. Sigma's perps trade on the test network, whose
// prices are not the market's. The reads are read-only and public.

import type { PriceReading, PriceResult } from "./types";

/** The builder venue whose equity perps price stock thesis markets. */
export const HL_EQUITY_VENUE = "xyz";

/** Share → its equity perp on mainnet's xyz venue (listed on 2026-12-11). */
export const HL_EQUITY_COINS = {
  AAPL: "xyz:AAPL",
  AMZN: "xyz:AMZN",
  AVGO: "xyz:AVGO",
  BABA: "xyz:BABA",
  BB: "xyz:BB",
  COIN: "xyz:COIN",
  COST: "xyz:COST",
  CRCL: "xyz:CRCL",
  DELL: "xyz:DELL",
  DKNG: "xyz:DKNG",
  GME: "xyz:GME",
  GOOGL: "xyz:GOOGL",
  HIMS: "xyz:HIMS",
  HOOD: "xyz:HOOD",
  IBM: "xyz:IBM",
  INTC: "xyz:INTC",
  LLY: "xyz:LLY",
  META: "xyz:META",
  MRNA: "xyz:MRNA",
  MRVL: "xyz:MRVL",
  MSFT: "xyz:MSFT",
  MSTR: "xyz:MSTR",
  MU: "xyz:MU",
  NBIS: "xyz:NBIS",
  NVDA: "xyz:NVDA",
  PLTR: "xyz:PLTR",
  RBLX: "xyz:RBLX",
  RDDT: "xyz:RDDT",
  RIVN: "xyz:RIVN",
  SNDK: "xyz:SNDK",
  STRC: "xyz:STRC",
  TSLA: "xyz:TSLA",
  TTWO: "xyz:TTWO",
} as const;

export type StockUnderlying = keyof typeof HL_EQUITY_COINS;

/** Registry stock token (`chain:address`, Solana verbatim, EVM lowercased) →
 *  its share. */
export const STOCK_UNDERLYING_BY_TOKEN: Readonly<Record<string, StockUnderlying>> = {
  "base:0xb200000000000000000000c2e324d24d7eecd1fb": "AAPL", // AAPLc · Apple Inc.
  "solana:Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg": "AMZN", // AMZNX · Amazon · xStocks
  "solana:XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo": "AVGO", // AVGOX · Broadcom · xStocks
  "solana:BABANGA4JE7Kkam4nTrALAwAVgsNJUuFJnnkF7S16BZp": "BABA", // BABA · Alibaba Group · Backpack Securities
  "robinhood:0x48e39e56acdba37b09020c0b734a613c9a2f100a": "BB", // BB · Blackberry • Robinhood Token
  "solana:Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu": "COIN", // COINX · Coinbase · xStocks
  "solana:CZEB3WNZuF2Yz1z2H81RcCk8T7fsw82KB33zqamASVsg": "COST", // COST · Costco · Backpack Securities
  "robinhood:0xdf0992e440dd0be65bd8439b609d6d4366bf1cb5": "CRCL", // CRCL · Circle Internet Group • Robinhood Token
  "solana:XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1": "CRCL", // CRCLX · Circle · xStocks
  "solana:DELL2aRKQz7DMq5DrKLtkn47ZCnbxXPZXrSGbkmd13wy": "DELL", // DELL · Dell Technologies · Backpack Securities
  "solana:DKNGQFNGQmoBdXSRGKJ8tTu7uPDasw5JDcfMmWniNfow": "DKNG", // DKNG · DraftKings · Backpack Securities
  "solana:Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc": "GME", // GMEX · GameStop · xStocks
  "base:0xb2000000000000000000002d0ba3164cc74f58b7": "GOOGL", // GOOGLc · Alphabet Inc.
  "solana:XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN": "GOOGL", // GOOGLX · Alphabet · xStocks
  "solana:HiMSSzzwkZkrXJ4PGVJRdtfLaANeAztjjcgk5Dxe7Lwx": "HIMS", // HIMS · Hims & Hers Health · Backpack Securities
  "solana:HooDYv5RewLRiMLnEVq3VJqdqxhuE6c5eYvqejMC3e9A": "HOOD", // HOOD · Robinhood Markets · Backpack Securities
  "solana:XsvNBAYkrDRNhA7wPHQfX3ZUXZyZLdnCQDfHZ56bzpg": "HOOD", // HOODX · Robinhood · xStocks
  "solana:BMKdM4yUxX12moFqVk195k7coMbaybd4RUKCUdm7D1Sk": "IBM", // IBM · IBM · Backpack Securities
  "solana:iNTCy1qTsUEZQe3DSocLz1ZXXai34Gdw8THQh5rxFaF": "INTC", // INTC · Intel · Backpack Securities
  "solana:XshPgPdXFRWB8tP1j82rebb2Q9rPgGX37RuqzohmArM": "INTC", // INTCX · Intel · xStocks
  "solana:LLYuwZ33keFihgwoxXsBawy31AiRFLFSva32TYq5TvD": "LLY", // LLY · Eli Lilly · Backpack Securities
  "base:0xb2000000000000000000008bc8786b856e61707c": "META", // METAc · Meta Platforms Inc.
  "solana:Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu": "META", // METAX · Meta · xStocks
  "solana:MRNAzXzhNcaEXJPibHEn8cd4vyekCDiivTyEwswLUCT": "MRNA", // MRNA · Moderna · Backpack Securities
  "solana:MRVLSjkR2ceUBukujaD3xCyHP1H3B2SzpsNTZF546jo": "MRVL", // MRVL · Marvell · Backpack Securities
  "solana:XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX": "MSFT", // MSFTX · Microsoft · xStocks
  "solana:XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ": "MSTR", // MSTRX · Strategy (MicroStrategy) · xStocks
  "solana:MUxEsUKSMACyw5fZf68wxf5FLnZVhtU9CwH8uNNGay1": "MU", // MU · Micron · Backpack Securities
  "solana:NBiSF3UaVUFtRzHwAfxyHsBCAZWGEKnMpewAE4oh7BG": "NBIS", // NBIS · Nebius · Backpack Securities
  "base:0xb20000000000000000000078ee7ce2fe4908108c": "NVDA", // NVDAc · NVIDIA Corporation
  "solana:Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh": "NVDA", // NVDAX · NVIDIA · xStocks
  "solana:XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4": "PLTR", // PLTRX · Palantir · xStocks
  "solana:RBLXDGRD64AtRamHMFVcjqne3Ar7NLWtFtYNtsrf1cE": "RBLX", // RBLX · Roblox · Backpack Securities
  "solana:RDDTGbhHwVXfyCvQMXzzowKjf5qrYBZAnehoXW83ooh": "RDDT", // RDDT · Reddit · Backpack Securities
  "solana:RcZmt84VMJv9bDhKqmw1uWDahYrUT468VwAChTnfD8p": "RIVN", // RIVN · Rivian Automotive · Backpack Securities
  "base:0xb200000000000000000000397293cb8cda9a10c5": "SNDK", // SNDKc · Sandisk Corporation
  "solana:SNDKbwMUQvZhnLnxLduradgLHG5KrPuKwpnrkkGRhfH": "SNDK", // SNDK · SanDisk · Backpack Securities
  "solana:Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH": "STRC", // STRCX · Strategy STRC · xStocks
  "solana:XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB": "TSLA", // TSLAX · Tesla · xStocks
  "base:0xb200000000000000000000f720c26062bc3067da": "TTWO", // TTWOc · Take-Two Interactive Software, Inc.
  "solana:TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo": "TTWO", // TTWO · Take-Two · Backpack Securities
};

/* ── The EVM-oracle cross-check ────────────────────────────────────────── */
//
// The mark is the price; the EVM oracle (Chainlink, where a feed exists) only
// checks it. US equity feeds write during market hours while the perp trades
// around the clock, so the two are compared only when the oracle's round was
// fresh at the deadline. Otherwise the check is skipped and says why, never
// failed: the founder made Hyperliquid the source, not the oracle.

/** The largest gap between mark and oracle that still passes (2%). */
export const CROSS_CHECK_BAND = 0.02;
/** The oracle's round must be this fresh at the deadline to be compared. */
export const CROSS_CHECK_MAX_AGE_MS = 2 * 3600 * 1000;

export type CrossCheck =
  | { kind: "PASS" | "SKIPPED"; note: string }
  | { kind: "DIVERGED"; detail: string };

export function crossCheckStock(mark: PriceReading, oracle: PriceResult, atMs: number): CrossCheck {
  if (!oracle.ok) return { kind: "SKIPPED", note: `EVM oracle cross-check skipped (${oracle.code})` };
  const age = atMs - oracle.reading.observedAtMs;
  if (age > CROSS_CHECK_MAX_AGE_MS) {
    return {
      kind: "SKIPPED",
      note: `EVM oracle cross-check skipped: its round was ${Math.round(age / 3_600_000)}h old at the deadline`,
    };
  }
  const ref = oracle.reading.priceUsd;
  const gap = Math.abs(mark.priceUsd - ref) / ref;
  if (gap > CROSS_CHECK_BAND) {
    return {
      kind: "DIVERGED",
      detail: `The mark $${mark.priceUsd} is ${(gap * 100).toFixed(2)}% from the EVM oracle's $${ref} (band ${CROSS_CHECK_BAND * 100}%).`,
    };
  }
  return { kind: "PASS", note: `EVM oracle cross-check passed: $${ref}, ${(gap * 100).toFixed(2)}% apart` };
}
