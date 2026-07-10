// Bag Work — reward helpers shared by server (getBounties/demo) and client
// (the reward-token picker). Isomorphic: no server-only imports.

import { USDC_MINT_ADDRESS } from "@/lib/solanaConfig";
import {
  SOL_DECIMALS,
  USDC_DECIMALS,
  displayAmount,
  displayCompact,
  rawToNumber,
} from "./format";
import type { BountyCurrency, RewardTokenOption, RewardVM } from "./types";

export const SOL_OPTION: RewardTokenOption = {
  currency: "SOL",
  mint: null,
  symbol: "SOL",
  name: "Solana",
  decimals: SOL_DECIMALS,
  imageUrl: null,
};

export const USDC_OPTION: RewardTokenOption = {
  currency: "USDC",
  mint: USDC_MINT_ADDRESS,
  symbol: "USDC",
  name: "USD Coin",
  decimals: USDC_DECIMALS,
  imageUrl: null,
};

export const PRESET_OPTIONS: RewardTokenOption[] = [SOL_OPTION, USDC_OPTION];

export function buildRewardVM(input: {
  currency: BountyCurrency;
  mint: string | null;
  symbol: string;
  decimals: number;
  raw: bigint | string;
  usd: number | null;
  imageUrl: string | null;
}): RewardVM {
  const raw = typeof input.raw === "bigint" ? input.raw.toString() : String(input.raw);
  return {
    currency: input.currency,
    mint: input.mint,
    symbol: input.symbol,
    decimals: input.decimals,
    raw,
    display: displayAmount(raw, input.decimals),
    compact: displayCompact(raw, input.decimals),
    usd: input.usd,
    imageUrl: input.imageUrl,
  };
}

/** Best-effort USD value for a reward given a SOL/USD price + optional token price. */
export function estimateRewardUsd(
  currency: BountyCurrency,
  raw: bigint | string,
  decimals: number,
  solUsd: number | null,
  tokenPriceUsd?: number | null
): number | null {
  const n = rawToNumber(raw, decimals);
  if (currency === "USDC") return n;
  if (currency === "SOL") return solUsd ? n * solUsd : null;
  if (tokenPriceUsd) return n * tokenPriceUsd;
  return null;
}
