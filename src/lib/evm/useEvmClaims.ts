"use client";

import { useCallback, useMemo } from "react";
import { createPublicClient, encodeFunctionData, http, zeroAddress, type PublicClient } from "viem";

import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { evmSponsorshipEnabled } from "@/lib/gas/policy";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import {
  EVM_LAUNCHPAD_CHAIN_ID,
  evmLaunchpadUnavailableReason,
  launchpadAddress,
} from "@/lib/evm/launchpadConfig";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { readPoolQuoteAsset } from "@/lib/evm/evmTradeCore";

/**
 * The Robinhood fee PAYOUTS — every pull-payment balance the fee split credits
 * on this chain, read and withdrawn from the embedded wallet.
 *
 * ── WHY THIS EXISTS ──
 * The EVM venues never push a fee share. SigmaBondingCurve._routeFee credits
 * `claimable[teamWallet]` and `claimable[creator | bigRed]`; after graduation
 * SigmaPool._routeFee credits the same two (plus the Gold token's holders
 * share) on the pool; Gold holders are paid only by SigmaGoldToken.claim().
 * Every one of those balances waits for its owner to call `claim()` — and no
 * screen did, so a Robinhood creator's dev share, a team wallet's share and a
 * Gold holder's reflections built up where nobody in the app could see or
 * collect them.
 *
 * ── THE SAME SHAPE AS useEvmBigRed ──
 * The embedded EVM wallet, explicitly (the curve credits the address that
 * created the market — useEvmLaunch pins it to the embedded wallet); viem +
 * Privy's `sendEvmEoaTransaction`; the same sponsorship rule; the same
 * receipt wait; refuse before signing while the launchpad is undeployed.
 *
 * ── WHAT THE CURVE BALANCE IS ──
 * `claimable` on the curve is ONE balance per address across every market the
 * curve runs: every launch you created (without Big Red) and every launch that
 * names you as its team wallet add into it. A pool balance is per pool — one
 * pool per graduated token. A Gold balance is per token.
 */

const CURVE_ABI = [
  {
    // SigmaBondingCurve.markets — the 17-field tuple useEvmBigRed and
    // src/lib/evm/indexMarkets.ts decode; only `pool` (16) and `migrated` (14)
    // are read here.
    type: "function",
    name: "markets",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [
      { name: "token", type: "address" },
      { name: "creator", type: "address" },
      { name: "virtualQuote", type: "uint256" },
      { name: "virtualToken", type: "uint256" },
      { name: "realQuoteReserves", type: "uint256" },
      { name: "realTokenReserves", type: "uint256" },
      { name: "lpReservedTokens", type: "uint256" },
      { name: "lpFeeReserve", type: "uint256" },
      { name: "protocolFeeReserve", type: "uint256" },
      { name: "lpReservedQuote", type: "uint256" },
      { name: "createdAt", type: "uint64" },
      { name: "bigRed", type: "address" },
      { name: "graduated", type: "bool" },
      { name: "finalized", type: "bool" },
      { name: "migrated", type: "bool" },
      { name: "lastActivityAt", type: "uint64" },
      { name: "pool", type: "address" },
    ],
  },
  { type: "function", name: "claimable", stateMutability: "view", inputs: [{ name: "", type: "address" }], outputs: [{ type: "uint256" }] },
  // SigmaBondingCurve.claim() — pays the CALLER's whole balance, in ETH.
  { type: "function", name: "claim", stateMutability: "nonpayable", inputs: [], outputs: [] },
] as const;

const POOL_ABI = [
  { type: "function", name: "claimable", stateMutability: "view", inputs: [{ name: "", type: "address" }], outputs: [{ type: "uint256" }] },
  /** address(0) = the chain's native coin; otherwise the ERC-20 the pool is paired in. */
  { type: "function", name: "quote", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  // SigmaPool.claim() — pays the CALLER's quote balance.
  { type: "function", name: "claim", stateMutability: "nonpayable", inputs: [], outputs: [] },
] as const;

/** SigmaGoldToken (contracts/evm/SigmaGoldToken.sol) — the holder and creator
 *  surface. Each literal IS the selector; keep the parameter lists exactly as
 *  the Solidity declares them. */
const GOLD_TOKEN_ABI = [
  { type: "function", name: "creator", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "goldHourUtc", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "claimable", stateMutability: "view", inputs: [{ name: "wallet", type: "address" }], outputs: [{ type: "uint256" }] },
  /** The holders share still sitting at the venues as an IOU. NOT "money not
   *  yet distributed": sync() (EVM-4) counts `balance + unpulled()` as income
   *  at the top of every transfer, so after any trade it is already in the
   *  index. Read only to compute `fresh` below. */
  { type: "function", name: "unpulled", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  /** ETH the token has recognised as income (outstanding claims + undistributed). */
  { type: "function", name: "accounted", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  /** Recognised income still waiting for an index step (no eligible supply, or dust). */
  { type: "function", name: "undistributed", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  /** The supply the accumulator spreads over (every non-venue balance). */
  { type: "function", name: "eligibleSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  /** ERC20's own (SigmaGoldToken is ERC20): claim() pays pro-rata by it. */
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "claim", stateMutability: "nonpayable", inputs: [], outputs: [{ name: "paid", type: "uint256" }] },
  {
    type: "function",
    name: "setGoldHour",
    stateMutability: "nonpayable",
    inputs: [{ name: "hourUtc", type: "uint8" }],
    outputs: [],
  },
] as const;

export interface EvmPoolBalance {
  pool: `0x${string}`;
  /** address(0) = native ETH. */
  quote: `0x${string}`;
  claimableRaw: bigint;
}

export interface EvmGoldRead {
  creator: `0x${string}`;
  hourUtc: number;
  /** What `wallet` could claim right now (0 when no wallet). */
  claimableWei: bigint;
  /** The holders share the venues still hold as an IOU (`unpulled()`). This is
   *  NOT still owed to holders: SigmaGoldToken.sync() (EVM-4) counts
   *  `balance + unpulled()` as income at the top of every transfer, so after
   *  any trade it is already inside accPerShare / claimable(). Never gate a
   *  claim on it and never promise a share of it — use `freshWei`. */
  unpulledWei: bigint;
  /** What the next sync() would actually fold into the index:
   *    max(0, ethBalance + unpulled − accounted) + undistributed
   *  — the same formula EvmGoldRewardsBlock uses. */
  freshWei: bigint;
  /** `who`'s pro-rata slice of `freshWei` (fresh × balance / eligibleSupply,
   *  floored; 0 when no wallet or no balance). claimableWei + this is what a
   *  claim() could pay; when both are 0 a claim reverts NothingToClaim. */
  yourFreshWei: bigint;
  /** `who`'s token balance (0 when no wallet). */
  balanceRaw: bigint;
}

export class EvmClaimError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "EvmClaimError";
  }
}

export function useEvmClaims() {
  const { sendEvmEoaTransaction, linkedWallets } = usePrivySnapshot();
  const publicClient = useMemo(() => createPublicClient({ chain: robinhoodChain, transport: http() }), []);
  const embedded = findEmbeddedWallet(linkedWallets, "ethereum");
  const walletAddress = (embedded?.address as `0x${string}` | undefined) ?? null;

  /** The wallet's balance on the CURVE (every market, one figure), in wei. */
  const readCurveClaimable = useCallback(
    async (who: `0x${string}`): Promise<bigint> => {
      const launchpad = launchpadAddress();
      if (!launchpad) return 0n;
      return publicClient.readContract({ address: launchpad, abi: CURVE_ABI, functionName: "claimable", args: [who] });
    },
    [publicClient]
  );

  /** The wallet's balance on the POOL `token` migrated into, or null when the
   *  market has no pool yet (the curve still runs it). */
  const readPoolClaimable = useCallback(
    async (token: `0x${string}`, who: `0x${string}`): Promise<EvmPoolBalance | null> => {
      const launchpad = launchpadAddress();
      if (!launchpad) return null;
      const m = await publicClient.readContract({ address: launchpad, abi: CURVE_ABI, functionName: "markets", args: [token] });
      const pool = m[16];
      if (!m[14] || !pool || pool.toLowerCase() === zeroAddress) return null;
      const [claimableRaw, quote] = await Promise.all([
        publicClient.readContract({ address: pool, abi: POOL_ABI, functionName: "claimable", args: [who] }),
        // readPoolQuoteAsset, not a bare quote() read: the testnet factory's
        // SigmaPool build has no quote() selector, so the bare read REVERTED
        // on every migrated testnet market and hid the pool fees owed. A
        // revert reads as native ETH (that build has no other quote); a
        // network failure still throws.
        readPoolQuoteAsset(publicClient as PublicClient, pool),
      ]);
      return { pool, quote, claimableRaw };
    },
    [publicClient]
  );

  /** A Gold token's creator, live hour and `who`'s claimable. Throws when the
   *  address is not a Gold token (a plain ERC-20 has no `goldHourUtc`). */
  const readGold = useCallback(
    async (token: `0x${string}`, who: `0x${string}` | null): Promise<EvmGoldRead> => {
      const [
        creator,
        hourUtc,
        claimableWei,
        unpulledWei,
        accounted,
        undistributed,
        eligibleSupply,
        ethBalance,
        balanceRaw,
      ] = await Promise.all([
        publicClient.readContract({ address: token, abi: GOLD_TOKEN_ABI, functionName: "creator" }),
        publicClient.readContract({ address: token, abi: GOLD_TOKEN_ABI, functionName: "goldHourUtc" }),
        who
          ? publicClient.readContract({ address: token, abi: GOLD_TOKEN_ABI, functionName: "claimable", args: [who] })
          : Promise.resolve(0n),
        publicClient.readContract({ address: token, abi: GOLD_TOKEN_ABI, functionName: "unpulled" }),
        publicClient.readContract({ address: token, abi: GOLD_TOKEN_ABI, functionName: "accounted" }),
        publicClient.readContract({ address: token, abi: GOLD_TOKEN_ABI, functionName: "undistributed" }),
        publicClient.readContract({ address: token, abi: GOLD_TOKEN_ABI, functionName: "eligibleSupply" }),
        publicClient.getBalance({ address: token }),
        who
          ? publicClient.readContract({ address: token, abi: GOLD_TOKEN_ABI, functionName: "balanceOf", args: [who] })
          : Promise.resolve(0n),
      ]);
      const total = ethBalance + unpulledWei;
      const freshWei = (total > accounted ? total - accounted : 0n) + undistributed;
      const yourFreshWei = balanceRaw > 0n && eligibleSupply > 0n ? (freshWei * balanceRaw) / eligibleSupply : 0n;
      return { creator, hourUtc: Number(hourUtc), claimableWei, unpulledWei, freshWei, yourFreshWei, balanceRaw };
    },
    [publicClient]
  );

  const send = useCallback(
    async (to: `0x${string}`, data: `0x${string}`): Promise<{ txHash: `0x${string}` }> => {
      if (!launchpadAddress()) {
        throw new EvmClaimError(
          "LAUNCHPAD_NOT_DEPLOYED",
          evmLaunchpadUnavailableReason() ?? "The Robinhood launchpad contract is not deployed in this environment."
        );
      }
      if (!walletAddress) {
        throw new EvmClaimError(
          "NO_EVM_WALLET",
          "No Sigma embedded EVM wallet is available. A balance can only be claimed by the wallet it was credited to."
        );
      }
      const txHash = await sendEvmEoaTransaction({
        evmChainId: EVM_LAUNCHPAD_CHAIN_ID,
        address: walletAddress,
        to,
        data,
        value: 0n,
        sponsor: evmSponsorshipEnabled(),
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== "success") {
        throw new EvmClaimError("TX_REVERTED", "The transaction reverted on chain. Nothing moved.");
      }
      return { txHash };
    },
    [sendEvmEoaTransaction, walletAddress, publicClient]
  );

  /** curve.claim() — the caller's whole curve balance to the caller. */
  const claimCurve = useCallback(() => {
    const launchpad = launchpadAddress();
    if (!launchpad) {
      return Promise.reject(
        new EvmClaimError("LAUNCHPAD_NOT_DEPLOYED", evmLaunchpadUnavailableReason() ?? "The Robinhood launchpad is not deployed.")
      );
    }
    return send(launchpad, encodeFunctionData({ abi: CURVE_ABI, functionName: "claim" }));
  }, [send]);

  /** pool.claim() — the caller's balance on that pool. */
  const claimPool = useCallback(
    (pool: `0x${string}`) => send(pool, encodeFunctionData({ abi: POOL_ABI, functionName: "claim" })),
    [send]
  );

  /** goldToken.claim() — the caller's reflections (pulls the venues first). */
  const claimGold = useCallback(
    (token: `0x${string}`) => send(token, encodeFunctionData({ abi: GOLD_TOKEN_ABI, functionName: "claim" })),
    [send]
  );

  /** goldToken.setGoldHour(hour) — creator only, any time. */
  const setGoldHour = useCallback(
    (token: `0x${string}`, hourUtc: number) =>
      send(token, encodeFunctionData({ abi: GOLD_TOKEN_ABI, functionName: "setGoldHour", args: [hourUtc] })),
    [send]
  );

  // ONE object per change of its parts: a consumer that puts this hook's
  // result in a dependency list must not re-run on every render.
  return useMemo(
    () => ({
      available: launchpadAddress() !== null,
      unavailableReason: evmLaunchpadUnavailableReason(),
      walletAddress,
      readCurveClaimable,
      readPoolClaimable,
      readGold,
      claimCurve,
      claimPool,
      claimGold,
      setGoldHour,
    }),
    [walletAddress, readCurveClaimable, readPoolClaimable, readGold, claimCurve, claimPool, claimGold, setGoldHour]
  );
}
