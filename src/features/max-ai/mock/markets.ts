// MOCK DATA — every number in this file is invented for the design pass.
// Nothing here is a live price, a real volume or a real event.
import type { Market, MarketKind } from "../types";
import type { BookSnapshot, MarketEvent } from "../core/riskCheck";

export const MOCK_EXCHANGE = "Hyperliquid";

export const MOCK_MARKETS: Market[] = [
  { symbol: "BTC-PERP", name: "Bitcoin", kind: "perps", price: 104210.5, change24h: 1.8, volume24h: 2_840_000_000, fundingPct: 0.011, openInterest: 3_120_000_000 },
  { symbol: "ETH-PERP", name: "Ethereum", kind: "perps", price: 3862.4, change24h: -0.9, volume24h: 1_460_000_000, fundingPct: 0.008, openInterest: 1_780_000_000 },
  { symbol: "SOL-PERP", name: "Solana", kind: "perps", price: 182.44, change24h: 4.6, volume24h: 912_000_000, fundingPct: 0.019, openInterest: 644_000_000 },
  { symbol: "HYPE-PERP", name: "Hyperliquid", kind: "perps", price: 41.27, change24h: -3.2, volume24h: 388_000_000, fundingPct: -0.004, openInterest: 291_000_000 },
  { symbol: "WIF", name: "dogwifhat", kind: "memes", price: 1.84, change24h: 12.4, volume24h: 148_000_000 },
  { symbol: "BONK", name: "Bonk", kind: "memes", price: 0.00002481, change24h: -6.1, volume24h: 96_000_000 },
  { symbol: "DOGE", name: "Dogecoin", kind: "memes", price: 0.4127, change24h: 2.2, volume24h: 610_000_000 },
  { symbol: "STRCX", name: "Strategy", kind: "stocks", price: 412.6, change24h: 3.1, volume24h: 74_000_000 },
  { symbol: "TSLAX", name: "Tesla", kind: "stocks", price: 348.2, change24h: -1.4, volume24h: 58_000_000 },
  { symbol: "NVDAX", name: "Nvidia", kind: "stocks", price: 141.9, change24h: 0.7, volume24h: 66_000_000 },
  { symbol: "MAD LADS", name: "Mad Lads floor", kind: "nfts", price: 6120, change24h: -2.6, volume24h: 1_900_000 },
  { symbol: "SMB", name: "Solana Monkey Business floor", kind: "nfts", price: 2440, change24h: 5.3, volume24h: 820_000 },
];

export const marketsOf = (kind: MarketKind) => MOCK_MARKETS.filter((m) => m.kind === kind);
export const findMarket = (symbol: string) =>
  MOCK_MARKETS.find((m) => m.symbol === symbol) ?? MOCK_MARKETS[0];

const by = (f: (m: Market) => number) => [...MOCK_MARKETS].sort((a, b) => f(b) - f(a));

export const MOCK_PULSE = {
  trending: by((m) => m.volume24h).slice(0, 4),
  dumping: by((m) => -m.change24h).slice(0, 4),
  hot: by((m) => m.change24h).slice(0, 4),
  meta: [
    { label: "Stock-paired memes", share: 0.34 },
    { label: "AI agent tokens", share: 0.27 },
    { label: "Perp majors", share: 0.22 },
    { label: "Dog coins", share: 0.17 },
  ],
};

/** Scheduled events per market, hours from now. Feeds the pre-trade check. */
export const MOCK_EVENTS: Record<string, MarketEvent[]> = {
  "SOL-PERP": [{ label: "Solana token unlock", inHours: 14, impact: "minor" }],
  "ETH-PERP": [{ label: "Fed rate decision", inHours: 19, impact: "major" }],
};

/** A demo account and a healthy demo order book, for the mock surfaces. */
export const MOCK_EQUITY = 10_000;
export const mockBook = (price: number): BookSnapshot => ({
  bid: price * 0.9998,
  ask: price * 1.0002,
  depthUsd: 400_000,
});
