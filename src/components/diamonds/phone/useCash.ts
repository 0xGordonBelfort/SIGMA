"use client";

// What the reader has to pay with on a network: its own coin in their Sigma wallet, less
// a little for the network's fee, in dollars. Every price here is paid in it.

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { createPublicClient, http } from "viem";
import { robinhoodClient } from "@/components/pools/phone/robinhoodPool";
import { HOMES } from "@/components/pools/phone/types";
import { useAnswer } from "@/components/pools/phone/useAnswer";
import { useOwners } from "@/components/pools/phone/useOwners";
import type { TradeGate } from "@/components/token/phone/usePhoneTrade";
import { useWalletMoved } from "@/components/token/phone/walletMoved";
import { openFundingSheet } from "@/components/wallet/fundingSheet";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { usePrivySdkStatus, useSigmaSessionWallet } from "@/lib/privy/PrivyAppProvider";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { ethereumChain } from "@/lib/wallets/evmChains";
import type { Money } from "./desk";
import type { Collection } from "./types";

const CASH_MS = 30_000;

const balanceOn = {
  robinhood: (address: `0x${string}`) => robinhoodClient().getBalance({ address }),
  ethereum: (address: `0x${string}`) => createPublicClient({ chain: ethereumChain, transport: http(ethereumChain.rpcUrls.default.http[0]) }).getBalance({ address }),
};

export function useCash(chain: Collection["chain"]): Money {
  const router = useRouter();
  const session = useSigmaSessionWallet();
  const sdk = usePrivySdkStatus();
  const wallet = useSigmaWallet();
  const evm = useOwners().robinhood;
  const sol = useNativeUsd("solana").price;
  const eth = useNativeUsd("robinhood").price;
  const address = chain === "solana" ? null : evm.address;
  const read = useMemo(() => (chain !== "solana" && address ? () => balanceOn[chain](address as `0x${string}`) : null), [chain, address]);
  const held = useAnswer(`${chain}:${address}`, read, CASH_MS);
  const { refresh } = wallet;
  useWalletMoved(() => {
    void refresh();
    held.again();
  });

  const signIn = () => router.push(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  const deposit = chain === "ethereum" ? null : () => openFundingSheet({ chain });
  const signedOut = session.status === "no-session";
  const has = chain === "solana" ? wallet.solBalance : held.data === null ? null : Number(held.data) / 1e18;
  const rate = chain === "solana" ? sol : eth;
  const keep = HOMES[chain === "solana" ? "solana" : "robinhood"].keep;

  let gate: TradeGate | null = null;
  if (chain === "solana" ? !wallet.address : !evm.address) {
    if (signedOut) gate = { label: "Sign in to trade", act: signIn };
    else if (chain === "solana") gate = { label: wallet.ready || session.status === "error" ? "Wallet not connected" : "Setting up your wallet\u2026" };
    else if (sdk === "failed" || sdk === "disabled") gate = { label: "Wallet unavailable", notice: "Your Sigma wallet couldn't load. Refresh the page." };
    else gate = { label: "Setting up your wallet\u2026", notice: "Your Sigma wallet is still being set up. Try again in a moment." };
  } else if (has === 0 && deposit) {
    gate = { label: "Add funds", act: deposit };
  }
  return { cashUsd: has === null || rate === null ? null : Math.max(0, has - keep) * rate, gate, deposit };
}
