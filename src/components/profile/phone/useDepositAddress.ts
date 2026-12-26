"use client";

import { practiceOn } from "@/components/token/phone/practice";
import { usePrivySnapshot, useSigmaSessionWallet } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { chainTypeFor, isValidAddressFor, type SigmaChain } from "@/lib/wallets/chains";

/** A practice run has no wallet, and an address on a screen may be sent to: no
 *  wallet takes these as one. */
const DRAWN = { SOLANA: "SampleAddressNothingIsSentHereAtA11AskItOnBeta", EVM: "0xSampleAddressNothingIsSentHereAskOnBeta0" } as const;

/** The reader's own address on a network: the wallet Sigma made for them, never
 *  one they connected. A deposit is counted on what this account can move. */
export function useDepositAddress(chain: SigmaChain): string | null {
  const { linkedWallets } = usePrivySnapshot();
  const session = useSigmaSessionWallet();
  const kind = chainTypeFor(chain);
  const own = findEmbeddedWallet(linkedWallets, kind === "SOLANA" ? "solana" : "ethereum")?.address ?? (kind === "SOLANA" ? session.address : null);
  if (own && isValidAddressFor(chain, own)) return own;
  return practiceOn() ? DRAWN[kind] : null;
}
