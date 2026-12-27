"use client";

import { usePrivySdkStatus, usePrivySnapshot, useSigmaSessionWallet } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import type { PoolHome } from "./types";

/** The reader's wallet on each network: the one its trades are signed by. `known`
 *  is false until that is settled. */
export function useOwners(): Record<PoolHome, { address: string | null; known: boolean }> {
  const { address: solana } = useSigmaWallet();
  const { status } = useSigmaSessionWallet();
  const sdk = usePrivySdkStatus();
  const { linkedWallets, ready } = usePrivySnapshot();
  const robinhood = findEmbeddedWallet(linkedWallets, "ethereum")?.address ?? null;
  const signedOut = status === "no-session";
  return {
    robinhood: { address: robinhood, known: robinhood !== null || signedOut || ready || sdk === "failed" || sdk === "disabled" },
    solana: { address: solana, known: solana !== null || (status !== "idle" && status !== "loading") },
  };
}
