"use client";

// The pools that hold a company's stock (lib/stocks/stockPools.ts), read while there is
// something on screen that wants them.

import { useRead } from "@/components/token/phone/useRead";
import { POOL_CHAINS, type StockPools } from "@/lib/stocks/stockPools";

/** The server asks for them every few minutes. */
const AGAIN_MS = 60_000;

export const useStockPools = (on: boolean) => useRead<StockPools>(on ? "/api/stocks/pools" : null, AGAIN_MS);

/** Whether that is one of theirs, and not the address of a coin of ours: in the page's
 *  address, and among the starred ones. */
export const isStockPool = (id: string) => POOL_CHAINS.some((chain) => id.startsWith(`${chain}:`));
