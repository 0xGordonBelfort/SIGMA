// Spot orders: Sigma's own markets on this network, read from this build. The
// browser that signs a list and the server that sends it on each read their own.

import { EVM_LAUNCHPAD_CHAIN_ID, launchpadAddress } from "@/lib/evm/launchpadConfig";
import { DEX_PROGRAM_ID, isDexConfigured } from "@/lib/solana/dexPrograms";
import { SIGMA_PROGRAM_ID, isSigmaConfigured } from "@/lib/solana/programs";
import { SOLANA_NETWORK } from "@/lib/solanaConfig";
import type { PermitChain, PermitPlaces } from "./types";

/** The network a permission is for, as text. */
export const networkOf = (chain: PermitChain): string => (chain === "solana" ? SOLANA_NETWORK : String(EVM_LAUNCHPAD_CHAIN_ID));

/** Null where Sigma has no launch market on this network. */
export function placesOn(chain: PermitChain): PermitPlaces | null {
  if (chain === "solana") {
    return isSigmaConfigured() ? { curve: SIGMA_PROGRAM_ID.toBase58(), dex: isDexConfigured() ? DEX_PROGRAM_ID.toBase58() : null } : null;
  }
  const curve = launchpadAddress();
  return curve === null ? null : { curve, dex: null };
}
