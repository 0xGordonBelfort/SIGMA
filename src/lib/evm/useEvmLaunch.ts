"use client";

import { useCallback } from "react";
import {
  createPublicClient,
  decodeEventLog,
  encodeFunctionData,
  http,
} from "viem";

import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { evmSponsorshipEnabled } from "@/lib/gas/policy";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import {
  EVM_LAUNCHPAD_CHAIN_ID,
  launchpadAddress,
} from "@/lib/evm/launchpadConfig";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";

/**
 * Create a bonding-curve launch on Robinhood Chain (4663).
 *
 * ── WHY THE USER SIGNS, NOT THE SERVER ──
 * The creator deploys their own token, from their own embedded wallet, and the
 * creator fee then accrues to that same address on chain. A server-side signer
 * would mean Sigma holds a key that can create markets on users' behalf, and
 * the creator's payout address would have to be a separate piece of state we
 * could get wrong. Privy signs in the browser instead — which only became
 * possible once 4663 was declared in `supportedChains`
 * (src/lib/privy/PrivySdkHost.tsx), the second of the two Robinhood blockers.
 *
 * ── ONE WALLET, NOT TWO ──
 * The same embedded EVM wallet deploys the market and receives the creator
 * leg. There is no separate "payout wallet" to manage, because
 * SigmaBondingCurve pins the creator to `msg.sender` at creation
 * (`m.creator = msg.sender`) and credits `claimable[m.creator]` on every trade.
 */

const LAUNCHPAD_ABI = [
  {
    type: "function",
    name: "createLaunch",
    stateMutability: "nonpayable",
    inputs: [
      { name: "name_", type: "string" },
      { name: "symbol_", type: "string" },
      { name: "bigRedBuybackBps", type: "uint16" },
      { name: "bigRedAutoTriggerMcap", type: "uint256" },
    ],
    outputs: [{ name: "token", type: "address" }],
  },
  {
    type: "event",
    name: "MarketCreated",
    inputs: [
      { name: "token", type: "address", indexed: true },
      { name: "creator", type: "address", indexed: true },
      { name: "virtualQuote", type: "uint256", indexed: false },
      { name: "virtualToken", type: "uint256", indexed: false },
      { name: "bigRed", type: "address", indexed: false },
    ],
  },
] as const;

export type EvmLaunchResult = {
  /** The deployed ERC-20's address — the market's identity on this chain. */
  token: `0x${string}`;
  txHash: `0x${string}`;
  /** The wallet that created it, and therefore the creator-fee recipient. */
  creator: `0x${string}`;
};

export class EvmLaunchError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "EvmLaunchError";
  }
}

export function useEvmLaunch() {
  const { sendEvmEoaTransaction, linkedWallets } = usePrivySnapshot();

  const createLaunch = useCallback(
    async (
      name: string,
      symbol: string,
      /** Big Red config. The curve DEPLOYS the vault in the same transaction
       *  when buybackBps > 0 — there is no separate address to manage, which is
       *  what made the feature unreachable when this took a pre-deployed one.
       *  Both zero = no Big Red. */
      bigRed: { buybackBps: number; autoTriggerMcapWei: bigint } = {
        buybackBps: 0,
        autoTriggerMcapWei: 0n,
      }
    ): Promise<EvmLaunchResult> => {
      const launchpad = launchpadAddress();
      if (!launchpad) {
        // Fail before signing, not after. A null address here means the
        // contract has not been deployed in this environment; sending anyway
        // would cost the user gas to revert.
        throw new EvmLaunchError(
          "LAUNCHPAD_NOT_DEPLOYED",
          "The Robinhood launchpad contract is not deployed in this environment."
        );
      }
      // ⚠️ THE EMBEDDED WALLET, EXPLICITLY. NEVER `find(chainType === "ethereum")`.
      // Privy orders linkedWallets MOST-RECENTLY-CONNECTED first, so that
      // `find` returns whichever wallet was connected last — and the app
      // invites the user to connect an external one from Settings → Wallet.
      // SigmaBondingCurve pins `m.creator = msg.sender` at createLaunch and
      // never again, so the wrong pick sends the 0.60% creator fee stream to a
      // MetaMask address for the life of the token, immutably.
      //
      // No fallback: refusing is correct. A launch signed from a wallet the
      // user does not think of as their Sigma wallet cannot be undone.
      const embedded = findEmbeddedWallet(linkedWallets, "ethereum");
      const from = embedded?.address as `0x${string}` | undefined;
      if (!from) {
        throw new EvmLaunchError(
          "NO_EVM_WALLET",
          "No Sigma embedded EVM wallet is available. A connected external wallet cannot be used to launch — the creator fee address is set once, on chain, and cannot be changed."
        );
      }

      const data = encodeFunctionData({
        abi: LAUNCHPAD_ABI,
        functionName: "createLaunch",
        args: [name, symbol, bigRed.buybackBps, bigRed.autoTriggerMcapWei],
      });

      const txHash = await sendEvmEoaTransaction({
        evmChainId: EVM_LAUNCHPAD_CHAIN_ID,
        address: from,
        to: launchpad,
        data,
        value: 0n,
        // Ask for sponsorship ONLY when it is configured. Privy REJECTS
        // sponsor:true when smart wallets are disabled rather than falling back
        // to the user paying — the same trap documented on the withdrawal path.
        sponsor: evmSponsorshipEnabled(),
      });

      // The token address is not in the tx hash; it is in the MarketCreated log.
      // Read it back rather than recomputing a CREATE address off the nonce,
      // which would be wrong the moment the contract's internals change.
      const publicClient = createPublicClient({
        chain: robinhoodChain,
        transport: http(),
      });
      const receipt = await publicClient.waitForTransactionReceipt({
        hash: txHash,
      });
      if (receipt.status !== "success") {
        throw new EvmLaunchError(
          "TX_REVERTED",
          "The launch transaction reverted on chain."
        );
      }

      for (const log of receipt.logs) {
        // Logs from the token's own constructor are in here too, so match on
        // the emitting address before decoding.
        if (log.address.toLowerCase() !== launchpad.toLowerCase()) continue;
        try {
          const decoded = decodeEventLog({
            abi: LAUNCHPAD_ABI,
            data: log.data,
            topics: log.topics,
          });
          if (decoded.eventName === "MarketCreated") {
            return {
              token: decoded.args.token,
              creator: decoded.args.creator,
              txHash,
            };
          }
        } catch {
          // Not MarketCreated — keep looking rather than failing the launch on
          // an unrelated log we cannot parse.
        }
      }

      throw new EvmLaunchError(
        "NO_MARKET_EVENT",
        "The transaction succeeded but no MarketCreated event was found."
      );
    },
    [sendEvmEoaTransaction, linkedWallets]
  );

  return { createLaunch };
}
