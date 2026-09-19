// The ONLY mapping between the mint catalog's `MintChain` and the wallet
// registry's `SigmaChain`.
//
// WHY TWO TYPES EXIST AT ALL
//   SigmaChain (src/lib/wallets/chains.ts) is every chain we provision a wallet
//   and a ledger account on: solana, base, bsc, robinhood, ethereum, hyperevm.
//   MintChain (prisma/schema.prisma) is the subset that has a mint adapter:
//   ETHEREUM, ROBINHOOD, SOLANA. base / bsc / hyperevm can hold money but
//   cannot mint, and inventing a fourth adapter to make the enums match would
//   be building a thing nobody asked for.
//
//   So they are genuinely different sets, not a duplication — but the moment
//   TWO places convert between them they drift, and a drifted mapping puts a
//   mint on the wrong chain. This module is the single conversion point.
//
// ⚠️ THE SLUG IS `robinhood`, AND ROBINHOOD CHAIN IS EVM.
//   Verified 2026-08-30: Robinhood Chain is an Ethereum L2 on the Arbitrum
//   Orbit stack, chain id 4663, mainnet since 2026-07-01, using ETH as its gas
//   token with no native token of its own, and supported by OpenSea. It is
//   therefore ERC-721 territory — it shares the EVM adapter with Ethereum
//   rather than needing one of its own. The registry entry at
//   src/lib/wallets/chains.ts:133 already carries caip2 eip155:4663.

import { CHAINS, type SigmaChain } from "@/lib/wallets/chains";

/** Mirrors the Prisma `MintChain` enum. Kept as a literal union so a
 *  switch over it is exhaustively checked at compile time. */
export type MintChain = "ETHEREUM" | "ROBINHOOD" | "SOLANA";

export const MINT_CHAINS: readonly MintChain[] = [
  "ETHEREUM",
  "ROBINHOOD",
  "SOLANA",
] as const;

const TO_SIGMA: Record<MintChain, SigmaChain> = {
  ETHEREUM: "ethereum",
  ROBINHOOD: "robinhood",
  SOLANA: "solana",
};

/** MintChain → the wallet registry's slug. Total: every MintChain maps. */
export function toSigmaChain(chain: MintChain): SigmaChain {
  return TO_SIGMA[chain];
}

/** SigmaChain → MintChain, or null for a chain with no mint adapter
 *  (base, bsc, hyperevm). Null is a real answer here, not a failure. */
export function toMintChain(chain: SigmaChain): MintChain | null {
  const hit = (Object.keys(TO_SIGMA) as MintChain[]).find(
    (m) => TO_SIGMA[m] === chain
  );
  return hit ?? null;
}

/** True for the chains whose adapter is EVM (ERC-721). */
export function isEvmMintChain(chain: MintChain): boolean {
  return chain === "ETHEREUM" || chain === "ROBINHOOD";
}

/** The user-facing label. Used only where a chain is legitimately shown —
 *  a collapsed details affordance — never in a headline or a price. */
export function mintChainLabel(chain: MintChain): string {
  return CHAINS[toSigmaChain(chain)].label;
}

/** Native gas symbol. INTERNAL ONLY — this must never reach a user-facing
 *  string. It exists so gas maths and GasLedger rows can be read by a human
 *  debugging them, and Robinhood Chain returning "ETH" here is correct: it
 *  uses ETH as gas and has no token of its own. */
export function nativeGasSymbol(chain: MintChain): string {
  return CHAINS[toSigmaChain(chain)].nativeSymbol;
}
