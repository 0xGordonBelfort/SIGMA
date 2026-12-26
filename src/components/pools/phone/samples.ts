// The pools of the drawing (app/pools-preview). The coins are real, with the
// board's own pictures and prices; the pools they stand in are made up, but for
// what follows from them: the fees and the APR are worked out as fees.ts works
// them out for a real one.

import { DEX_CHAIN_META, type DexChain } from "@/components/launchpad/dexScreenerData";
import { DEX_LP_FEE_BPS, lpAprPct } from "@/lib/launchpad/fees";
import type { ChartPoint } from "@/components/token/phone/phoneTokenMath";

export interface PoolCoin {
  key: string;
  ticker: string;
  name: string;
  imageUrl: string | null;
  chain: DexChain;
  priceUsd: number;
  capUsd: number;
  movePct: number | null;
  /** What the reader holds of it. */
  heldUsd: number;
}

export interface PairCoin {
  ticker: "ETH" | "SOL";
  name: string;
  imageUrl: string | null;
  priceUsd: number;
}

export interface Pool {
  coin: PoolCoin;
  /** What the coin is paired with: its network's own coin. */
  pair: PairCoin;
  usd: number;
  volumeUsd: number;
  feesUsd: number;
  aprPct: number;
  /** The reader's part of it. */
  mineUsd: number;
  at: number;
}

interface BoardRow {
  chain: string;
  tokenAddress: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  change24hPct: number | null;
}

/** [chain, ticker, in the pool, traded in a day, held, in the pool of the reader's]. */
const MADE: readonly (readonly [DexChain, string, number, number, number, number])[] = [
  ["robinhood", "PONS", 1_240_000, 922_000, 0, 2_318.4],
  ["robinhood", "CASHCAT", 486_000, 312_000, 640.25, 0],
  ["solana", "SOLC", 690_000, 451_000, 0, 0],
  ["solana", "Bonk", 2_150_000, 1_241_000, 218.9, 0],
  ["robinhood", "AI", 372_000, 149_000, 1_204, 96.18],
  ["solana", "JUP", 3_420_000, 1_629_000, 0, 0],
  ["solana", "Imagine", 128_000, 43_000, 0, 540.07],
  ["solana", "RAY", 1_760_000, 522_000, 0, 0],
  ["solana", "Pyon", 74_000, 16_000, 0, 0],
];

export const CASH_USD = 1_040;

export async function readPools(): Promise<Pool[]> {
  const res = await fetch("/api/market-tokens", { cache: "no-store" });
  const body = (await res.json()) as { tokens?: BoardRow[] };
  const rows = body.tokens ?? [];
  const network = (ticker: PairCoin["ticker"], name: string, listed: string): PairCoin => {
    const row = rows.find((r) => r.symbol === listed && (r.marketCapUsd ?? 0) > 1e9);
    return { ticker, name, imageUrl: row?.imageUrl ?? null, priceUsd: row?.priceUsd ?? 0 };
  };
  const pairs = { solana: network("SOL", "Solana", "SOL"), robinhood: network("ETH", "Ethereum", "WETH") };
  return MADE.flatMap(([chain, symbol, usd, volumeUsd, heldUsd, mineUsd], i) => {
    const row = rows.find((r) => r.chain === chain && r.symbol === symbol);
    if (!row?.priceUsd || !(chain in DEX_CHAIN_META)) return [];
    return [
      {
        coin: {
          key: `${chain}:${row.tokenAddress}`,
          ticker: symbol.toUpperCase(),
          name: row.name,
          imageUrl: row.imageUrl,
          chain,
          priceUsd: row.priceUsd,
          capUsd: row.marketCapUsd ?? 0,
          movePct: row.change24hPct,
          heldUsd,
        },
        pair: chain === "robinhood" ? pairs.robinhood : pairs.solana,
        usd,
        volumeUsd,
        feesUsd: (volumeUsd * DEX_LP_FEE_BPS) / 10_000,
        aprPct: lpAprPct(volumeUsd, usd, DEX_LP_FEE_BPS),
        mineUsd,
        at: (i * 7) % 9,
      },
    ];
  });
}

/** An hour of a coin's price, ending where it stands. */
export function sampleHour(coin: PoolCoin, now: number): ChartPoint[] {
  const count = 60;
  let seed = [...coin.key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rand = () => {
    seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
    return seed / 0xffffffff;
  };
  const walk = [1];
  for (let i = 1; i < count; i++) walk.push(walk[i - 1] * (1 + (rand() - 0.46) * 0.013));
  const last = walk[count - 1];
  return walk.map((v, i) => {
    const c = (v / last) * coin.priceUsd;
    const o = i === 0 ? c : (walk[i - 1] / last) * coin.priceUsd;
    return { t: now - (count - 1 - i) * 60_000, o, c, h: Math.max(o, c) * 1.0015, l: Math.min(o, c) * 0.9985, v: 1 + rand() };
  });
}
