"use client";

// Cash out, for whatever screen it leaves from: the wallet that signs, this page's
// network, and where the person is in it. What happens in which order, and what becomes of
// a lost answer, is cashOutAttempt.ts.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE USER SIGNS. THE BACKEND ONLY BROADCASTS.
// ══════════════════════════════════════════════════════════════════════════
// Identical posture to useSignAndSubmit, and it deliberately reuses that
// module's helpers rather than re-deriving them: the signer is read from the
// transaction itself, and signing goes through the snapshot bridge because no
// page is inside PrivyProvider. See PrivySnapshot's signing-bridge block.
//
// `ok` means it has arrived. Only one that is still on its way after a minute and a half
// answers `ok` before that, and is then followed on behind.

import { useCallback, useEffect, useRef, useState } from "react";
import { findDisplayWallet, findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { usePrivySnapshot, useSigmaSessionWallet } from "@/lib/privy/PrivyAppProvider";
import { evmSponsorshipEnabled } from "@/lib/gas/policy";
import {
  bytesToHex,
  hexToBytes,
  requiredSignerOf,
} from "@/lib/execution/useSignAndSubmit";
import { cashOut, takeUpCashOuts, walletsOn, type CashOutResult, type CashOutSaid, type EvmCall, type Hands } from "@/lib/execution/cashOutAttempt";
import { ledgerMoved } from "@/lib/ledger/useLedgerBalance";
import { toast } from "@/lib/ui/toast";
import type { SigmaChain } from "@/lib/wallets/chains";

export type WithdrawState =
  | { phase: "idle" }
  | { phase: "building" }
  | { phase: "signing" }
  | { phase: "submitting" }
  | { phase: "submitted"; txId: string }
  | { phase: "error"; message: string; detail?: string };

export type WithdrawResult = CashOutResult;

/** Longer than any of the three routes takes to answer. */
const ANSWER_MS = 25_000;

async function post(path: string, body?: object): Promise<CashOutSaid | null> {
  // A timer, not `AbortSignal.timeout`, which older Safari lacks.
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), ANSWER_MS);
  try {
    const res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      signal: late.signal,
      ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    return (await res.json()) as CashOutSaid | null;
  } finally {
    clearTimeout(timer);
  }
}

export function useWithdraw() {
  const [state, setState] = useState<WithdrawState>({ phase: "idle" });
  const { signSolanaTransaction, signEvmEoaTransaction, sendEvmEoaTransaction, linkedWallets } = usePrivySnapshot();
  const { address } = useSigmaSessionWallet();
  /** Whose attempts on this device are theirs. */
  const owner = address ?? findDisplayWallet(linkedWallets, "solana")?.address ?? "";

  const now = useRef({ signSolanaTransaction, signEvmEoaTransaction, sendEvmEoaTransaction, linkedWallets, owner });
  now.current = { signSolanaTransaction, signEvmEoaTransaction, sendEvmEoaTransaction, linkedWallets, owner };
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const [hands] = useState((): Hands => {
    /**
     * ⚠️ THE EMBEDDED WALLET, EXPLICITLY — NEVER `find(chainType === "ethereum")`. Privy
     * lists the most recently connected one first, so that picks whichever wallet the user
     * connected last: connect MetaMask once from Settings → Wallet, which the app invites,
     * and every EVM withdrawal is sent from it instead of the Sigma-custodied wallet the
     * balance actually lives in. findEmbeddedWallet has NO fallback, deliberately: signing
     * from the wrong address is worse than not signing.
     */
    const wanted = (call: EvmCall) => {
      const from = findEmbeddedWallet(now.current.linkedWallets, "ethereum")?.address;
      if (!from) throw new Error("NO_EVM_WALLET");
      return { evmChainId: call.chainId, address: from, to: call.to, data: call.data, value: BigInt(call.value) };
    };
    return {
      post,
      offline: () => !navigator.onLine,
      wallets: (chain) => walletsOn(chain, now.current.linkedWallets),
      signSolana: async (built) => {
        const transaction = hexToBytes(built);
        // The transaction names its own signer; the bridge refuses an address
        // Privy has not linked for this user.
        return bytesToHex(await now.current.signSolanaTransaction({ transaction, address: requiredSignerOf(transaction) }));
      },
      signEvm: async (call, hand) => now.current.signEvmEoaTransaction(wanted(call), ({ raw }) => hand(raw)),
      // ONLY when it is configured. Privy REJECTS sponsor:true when smart wallets are
      // disabled rather than falling back to the user paying.
      ...(evmSponsorshipEnabled() ? { sendEvm: async (call: EvmCall) => now.current.sendEvmEoaTransaction({ ...wanted(call), sponsor: true }) } : {}),
      here: () => here.current,
      say: (words) => void toast(words),
      moved: ledgerMoved,
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    };
  });

  useEffect(() => {
    if (owner) takeUpCashOuts(owner, hands);
  }, [owner, hands]);

  const withdraw = useCallback(
    async ({ chain = "solana", amountMicroUsd, destination }: {
      /** Which chain the value leaves on. */
      chain?: SigmaChain;
      /** Micro-USD, as an integer string. Never a float. */
      amountMicroUsd: string;
      /** Destination OWNER address on that chain. */
      destination: string;
    }): Promise<WithdrawResult> => {
      const res = await cashOut(now.current.owner, { chain, amountMicroUsd, destination }, hands, (phase) => setState({ phase }));
      setState(res.ok ? { phase: "submitted", txId: res.txId } : { phase: "error", message: res.error, detail: res.detail });
      return res;
    },
    [hands]
  );

  return { state, withdraw };
}
