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
 * (`m.creator = msg.sender`) and credits `claimable[m.creator]` on every trade
 * (on a Cash back market, the trader's ledger instead — spec §1.1).
 *
 * ── THREE ENTRY POINTS, ONE SEND PATH ──
 * `createLaunch` (plain, or Big Red when buybackBps > 0), `createCashbackLaunch`
 * (the creator leg redirected to the trader, docs/TOKEN_CONTRACTS_SPEC.md §1.1)
 * and `createGoldLaunch` (§1.2 / §4) differ only in
 * the calldata; the wallet pick, the sponsorship rule, the receipt wait and
 * the MarketCreated decode are the same and live once in `sendCreate` — so a
 * fix to one cannot miss the other, which is how E3's delaySeconds was missed
 * here the first time.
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
      // ⚠️ E3 ADDED THIS AND THIS FILE DID NOT FOLLOW, WHICH BROKE EVERY EVM LAUNCH.
      // encodeFunctionData derives the SELECTOR from this literal, so a missing
      // input does not send a short call — it names a different function. Measured:
      // the four-input spelling is 0x4aaffa57, the deployed five-input one is
      // 0x2ddcc51a. Every launch would have hit the fallback and reverted with NO
      // DATA, so the UI would have shown a bare failure with nothing to read.
      // TypeScript could not see it: viem types the call FROM this literal, so the
      // file was self-consistent and wrong. verify-curve-parity §7 now pins it.
      { name: "delaySeconds", type: "uint32" },
    ],
    outputs: [{ name: "token", type: "address" }],
  },
  {
    // SigmaBondingCurve.createGoldLaunch(string,string,uint32,uint8) — the Gold
    // destination's own entry point: the curve asks the gold factory for a
    // SigmaGoldToken with the hour pinned and marks the market `isGold`, so
    // the creator leg routes to the token's holders from the first trade.
    // Same selector rule as above: this literal IS the signature, so it must
    // match the Solidity parameter list exactly — a drift reverts with no data.
    type: "function",
    name: "createGoldLaunch",
    stateMutability: "nonpayable",
    inputs: [
      { name: "name_", type: "string" },
      { name: "symbol_", type: "string" },
      { name: "delaySeconds", type: "uint32" },
      { name: "hourUtc", type: "uint8" },
    ],
    outputs: [{ name: "token", type: "address" }],
  },
  {
    // SigmaBondingCurve.createCashbackLaunch(string,string,uint32) — the Cash
    // back destination's own entry point (docs/TOKEN_CONTRACTS_SPEC.md §1.1):
    // a binary fork locked at creation. The curve marks the market
    // `isCashback`, so from the first trade the creator's leg is credited to
    // the trader who paid it — on the curve, and on the pool once migrate()
    // tells it (setCashback). Sigma's 40 and the LP's 20 are untouched. No Big
    // Red parameters: the kinds are one-of (D1). Same selector rule as above:
    // this literal IS the signature.
    type: "function",
    name: "createCashbackLaunch",
    stateMutability: "nonpayable",
    inputs: [
      { name: "name_", type: "string" },
      { name: "symbol_", type: "string" },
      { name: "delaySeconds", type: "uint32" },
    ],
    outputs: [{ name: "token", type: "address" }],
  },
  {
    // SigmaBondingCurve.setLaunchReferral(address,address) — the launch
    // referral (docs/TOKEN_CONTRACTS_SPEC.md §1.6): creator-only, ONE SHOT,
    // and from then on 10 of the creator's own 70 bps goes to `wallet` on
    // every curve trade while the remaining 60 follows the market's
    // destination. Sigma's 40 and the liquidity 20 are untouched and the
    // trader pays the same total — this divides the creator's cut, it does
    // not add to the fee.
    //
    // Same selector rule as the two creators above: this literal IS the
    // signature, so a drift from the Solidity parameter list reverts with no
    // data rather than failing to compile.
    type: "function",
    name: "setLaunchReferral",
    stateMutability: "nonpayable",
    inputs: [
      { name: "token", type: "address" },
      { name: "wallet", type: "address" },
    ],
    outputs: [],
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
  /**
   * Unix SECONDS at which trading opens, as the chain computed it.
   *
   * ⚠️ THE POINT OF RETURNING THIS IS THAT NOBODY RECOMPUTES IT. The server used
   * to stamp `launchOpensAt = Date.now() + hours*3600000`, which is a second,
   * independent answer to a question the contract had already answered — and the
   * two drift by however long the tx sat in the mempool, plus any clock skew. The
   * contract stamped `block.timestamp + delaySeconds`; this is that same figure,
   * derived from the block the launch actually landed in.
   */
  tradingStartsAt: number;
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

  /**
   * The launchpad address and the wallet that must send to it — the two
   * refusals every call here shares, in ONE place.
   *
   * Extracted when `setLaunchReferral` arrived: both rules are load-bearing
   * and neither is obvious. The launchpad address is null while the contract
   * is undeployed in this environment, and sending anyway costs the user gas
   * to revert. The wallet MUST be the Sigma embedded one — see the note at the
   * use site below — and a second copy of that rule is how one of them ends up
   * with the fallback the other deliberately refuses.
   */
  const requireLaunchpadAndCreator = useCallback((): {
    launchpad: `0x${string}`;
    from: `0x${string}`;
  } => {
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
    // never again, so the wrong pick sends the creator fee stream to a
    // MetaMask address for the life of the token, immutably. The same pick
    // decides whether `setLaunchReferral` is accepted at all: it is
    // creator-only, so a call from any other wallet reverts.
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
    return { launchpad, from };
  }, [linkedWallets]);

  /**
   * The shared send path: refuse while undeployed, pick the embedded wallet,
   * send the calldata to the launchpad, wait for the receipt, read the token
   * back out of MarketCreated. `delaySeconds` is only used to derive
   * `tradingStartsAt` from the block the launch landed in.
   */
  const sendCreate = useCallback(
    async (data: `0x${string}`, delaySeconds: number): Promise<EvmLaunchResult> => {
      const { launchpad, from } = requireLaunchpadAndCreator();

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
            // The block the launch landed in IS the contract's own clock reading:
            // it stamped block.timestamp + delaySeconds inside this very tx. One
            // extra read, and the alternative is a positional decode of the
            // 18-field markets() tuple, which is the fragility E3 already had to
            // work around once.
            const block = await publicClient.getBlock({
              blockNumber: receipt.blockNumber,
            });
            return {
              token: decoded.args.token,
              creator: decoded.args.creator,
              txHash,
              tradingStartsAt: Number(block.timestamp) + delaySeconds,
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
    [sendEvmEoaTransaction, requireLaunchpadAndCreator]
  );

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
      },
      /** On-chain launch delay in SECONDS, 0-86400. The contract stamps
       *  `tradingStartsAt = block.timestamp + this` and refuses every swap before
       *  it. 0 means open immediately, which is what every launch did before E3. */
      delaySeconds: number = 0
    ): Promise<EvmLaunchResult> => {
      const data = encodeFunctionData({
        abi: LAUNCHPAD_ABI,
        functionName: "createLaunch",
        args: [name, symbol, bigRed.buybackBps, bigRed.autoTriggerMcapWei, delaySeconds],
      });
      return sendCreate(data, delaySeconds);
    },
    [sendCreate]
  );

  /**
   * The Gold destination (spec §1.2): the creator leg reflects to the token's
   * holders, and `hourUtc` (0–23) is the daily hour in which it is not charged
   * at all. Refuses before signing while the launchpad is undeployed, exactly
   * as `createLaunch` does; the curve itself reverts `BadHour` above 23 and
   * `ZeroAddress` while its gold factory is unset — the client bounds the hour
   * here so that revert is never reached with a creator's gas.
   */
  const createGoldLaunch = useCallback(
    async (
      name: string,
      symbol: string,
      /** On-chain launch delay in SECONDS, 0-86400 — same meaning as createLaunch. */
      delaySeconds: number,
      /** The fee-free hour, UTC 0–23. */
      hourUtc: number
    ): Promise<EvmLaunchResult> => {
      if (!Number.isInteger(hourUtc) || hourUtc < 0 || hourUtc > 23) {
        throw new EvmLaunchError(
          "GOLD_HOUR_INVALID",
          "Gold's fee-free hour must be a UTC hour from 0 to 23."
        );
      }
      const data = encodeFunctionData({
        abi: LAUNCHPAD_ABI,
        functionName: "createGoldLaunch",
        args: [name, symbol, delaySeconds, hourUtc],
      });
      return sendCreate(data, delaySeconds);
    },
    [sendCreate]
  );

  /**
   * The Cash back destination (spec §1.1): the creator's leg of every trade is
   * credited to the trader who paid it, locked at creation. Refuses before
   * signing while the launchpad is undeployed, exactly as `createLaunch` does.
   */
  const createCashbackLaunch = useCallback(
    async (
      name: string,
      symbol: string,
      /** On-chain launch delay in SECONDS, 0-86400 — same meaning as createLaunch. */
      delaySeconds: number = 0
    ): Promise<EvmLaunchResult> => {
      const data = encodeFunctionData({
        abi: LAUNCHPAD_ABI,
        functionName: "createCashbackLaunch",
        args: [name, symbol, delaySeconds],
      });
      return sendCreate(data, delaySeconds);
    },
    [sendCreate]
  );

  /**
   * The launch referral (spec §1.6) — name this market's partner wallet.
   *
   * Creator-only and ONE SHOT on chain: from here on 0.10% of every curve
   * trade goes to `wallet` INSTEAD of the creator (0.60% + 0.10% on this
   * chain), the liquidity and Sigma legs are untouched, and the trader pays
   * the same total. It is a delegation of the creator's own cut.
   *
   * Sent as its own transaction AFTER the launch, not inside it: the market
   * has to exist for the curve's creator check to have anything to check
   * against. The caller treats a failure here as a failure to SET A PARTNER,
   * never as a failed launch — the market is live either way — which is the
   * same contract the Solana pipeline applies to `set_launch_referral` and
   * `configure_big_red`.
   *
   * ⚠️ THE BADGE RULE IS NOT HERE. Who may be named is a product rule checked
   * by GET /api/launchpad/referral/check and re-checked by
   * /api/launchpad/evm/record before the wallet is persisted. A contract
   * cannot read a Sigma profile; this call stores what it is handed.
   */
  const setLaunchReferral = useCallback(
    async (
      /** The market's ERC-20 address, as returned by createLaunch. */
      token: `0x${string}`,
      /** The partner's wallet. */
      wallet: `0x${string}`
    ): Promise<{ txHash: `0x${string}` }> => {
      const { launchpad, from } = requireLaunchpadAndCreator();
      // The two refusals the contract itself makes, mirrored so they land
      // before the wallet prompt instead of as a revert after it. The partner
      // cannot be changed later, so a zero address would route 0.10% of every
      // trade nowhere for the life of the curve — almost certainly an
      // uninitialised field rather than a choice.
      if (/^0x0{40}$/i.test(wallet)) {
        throw new EvmLaunchError(
          "REFERRAL_WALLET_INVALID",
          "That is the zero address. A referral partner cannot be changed later, so it has to be a wallet someone holds."
        );
      }
      if (wallet.toLowerCase() === from.toLowerCase()) {
        throw new EvmLaunchError(
          "SELF_REFERRAL",
          "A referral partner has to be someone else — naming your own wallet would move your fee to itself."
        );
      }
      const txHash = await sendEvmEoaTransaction({
        evmChainId: EVM_LAUNCHPAD_CHAIN_ID,
        address: from,
        to: launchpad,
        data: encodeFunctionData({
          abi: LAUNCHPAD_ABI,
          functionName: "setLaunchReferral",
          args: [token, wallet],
        }),
        value: 0n,
        // Same sponsorship rule as the creators: ask only when configured, or
        // Privy rejects the request outright rather than letting the user pay.
        sponsor: evmSponsorshipEnabled(),
      });
      // WAITED ON, not fire-and-forget. A reverted set is the case the caller
      // has to report — the launch succeeded and the partner was not named —
      // and without the receipt that outcome is indistinguishable from
      // success.
      const receipt = await createPublicClient({
        chain: robinhoodChain,
        transport: http(),
      }).waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== "success") {
        throw new EvmLaunchError(
          "TX_REVERTED",
          "The referral transaction reverted on chain — the partner was not set. Your market is live."
        );
      }
      return { txHash };
    },
    [sendEvmEoaTransaction, requireLaunchpadAndCreator]
  );

  return { createLaunch, createCashbackLaunch, createGoldLaunch, setLaunchReferral };
}
