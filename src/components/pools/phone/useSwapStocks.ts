"use client";

// The companies' stocks on Swap: every listed one on Solana and Robinhood, at its market's
// price, the biggest company first, with what the reader has of it in shares. (A stock on
// Base is traded on its own page: nothing else here is on that network.)

import { useMemo } from "react";
import { useRead } from "@/components/token/phone/useRead";
import { useWalletMoved } from "@/components/token/phone/walletMoved";
import { FEE_TIERS } from "@/lib/launchpad/fees";
import { EVM_STOCK_TOKENS, allSpotEquities, companyFor, companyName, stockTokenFor } from "@/lib/stocks/spotEquities";
import { useStockMarks } from "@/lib/stocks/useStockMarks";
import { units, worth } from "./poolMath";
import type { PracticeMoney } from "./sampleEngine";
import { stockLaunch } from "./stockLaunch";
import { HOMES, type PoolCoin, type PoolHome } from "./types";
import { useOwners } from "./useOwners";

/** What an order for one costs: on Solana, where the reader's dollars are, and on another
 *  network. */
const FEE_BPS: Record<PoolHome, number> = { solana: FEE_TIERS.nonplatform_solana.totalBps, robinhood: FEE_TIERS.cross_chain.totalBps };

const LISTED = [...EVM_STOCK_TOKENS, ...allSpotEquities().map(({ mint }) => ({ chain: "solana" as const, address: mint }))].flatMap(({ chain, address }) => {
  const stock = stockTokenFor(chain, address);
  return stock && chain !== "base" ? [{ stock, home: chain, imageUrl: companyFor(chain, address)?.logo ?? null }] : [];
});

interface Holdings {
  tokens?: { mint: string; priceUsd: number | null; valueUsd: number | null }[];
  /** Nobody could say which stocks there are. */
  stocksUnavailable?: boolean;
}

/** `on`: Swap is on screen. `moved`: what a practice run has done to what is held. */
export function useSwapStocks(on: boolean, moved: PracticeMoney["held"]): readonly PoolCoin[] {
  const marks = useStockMarks();
  const { solana } = useOwners();
  const { data, reload } = useRead<Holdings>(on && solana.address !== null ? "/api/portfolio/holdings" : null);
  useWalletMoved(reload);
  return useMemo(() => {
    const rows = new Map((data?.tokens ?? []).map((one) => [one.mint, one]));
    // Nobody signed in holds nothing; a wallet that was not read is not known, and that read
    // is of Solana alone.
    const read = data !== null && !data.stocksUnavailable;
    const none = { solana: read || (solana.known && solana.address === null) ? 0n : null, robinhood: null };
    return LISTED.map(({ stock, home, imageUrl }): PoolCoin => {
      const { address: key, symbol: ticker } = stock;
      const name = companyName(stock);
      const mark = typeof marks === "string" ? undefined : marks.get(key);
      const { priceUsd = null, marketCapUsd: capUsd = null } = mark ?? {};
      const row = rows.get(key);
      const shares = !row ? none[home] : row.priceUsd && row.valueUsd !== null ? units(row.valueUsd / row.priceUsd, HOMES[home].coinDecimals) : null;
      const held = moved[key] ?? shares;
      const launch = stockLaunch(home, { ...stock, imageUrl, priceUsd, capUsd, change24hPct: mark?.change24hPct });
      return { key, home, stock, sample: false, pooled: false, ticker, name, imageUrl, priceUsd, capUsd, feeBps: FEE_BPS[home], held, heldUsd: worth(held, home, priceUsd), launch };
    }).sort((a, b) => (b.capUsd ?? 0) - (a.capUsd ?? 0));
  }, [marks, data, moved, solana.known, solana.address]);
}
