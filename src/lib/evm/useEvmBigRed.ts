"use client";

import { useCallback, useMemo } from "react";
import { createPublicClient, encodeFunctionData, http, toFunctionSelector, zeroAddress } from "viem";

import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { evmSponsorshipEnabled } from "@/lib/gas/policy";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import {
  EVM_LAUNCHPAD_CHAIN_ID,
  evmLaunchpadUnavailableReason,
  launchpadAddress,
} from "@/lib/evm/launchpadConfig";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";

/**
 * Big Red on Robinhood Chain (4663) — read and drive a launch's SigmaBigRed
 * vault (contracts/evm/SigmaBigRed.sol) from the creator's embedded wallet.
 *
 * ── THE useEvmLaunch SHAPE, ON PURPOSE ──
 * Same wallet rule (the EMBEDDED EVM wallet, explicitly — the vault's
 * `onlyCreator` is `msg.sender == creator`, and the creator IS that embedded
 * address because createLaunch pinned it), same sponsorship rule, same
 * receipt wait, same "refuse before signing while undeployed" gate. viem +
 * Privy's `sendEvmEoaTransaction` rather than wagmi: this app mounts no
 * WagmiProvider, and a second EVM client stack for one panel is how two
 * surfaces end up disagreeing about which wallet is "yours".
 *
 * ── HONEST WHILE UNDEPLOYED ──
 * Nothing here is reachable until the founder deploys the EVM launchpad and
 * sets NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM (src/lib/evm/launchpadConfig.ts).
 * `read()` answers `available: false` with that reason — the panel renders it
 * as copy — and every write throws LAUNCHPAD_NOT_DEPLOYED before a prompt.
 *
 * ── WHERE THE VAULT ADDRESS COMES FROM ──
 * The curve's `markets(token).bigRed`: set once at createLaunch, zero when the
 * launch has no Big Red. Read, never recomputed — the factory's CREATE address
 * is the contract's business.
 */

const CURVE_ABI = [
  {
    // SigmaBondingCurve.markets — the same tuple src/lib/evm/indexMarkets.ts
    // decodes; `bigRed` is the vault, `pool` the AMM after migrate.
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
  {
    type: "function",
    name: "claimable",
    stateMutability: "view",
    inputs: [{ name: "who", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

/** SigmaBigRed's surface, hand-written: `out/` (the forge artifact) is
 *  gitignored, so the ABI cannot be imported at build time. Each literal IS
 *  the selector — a drift from the Solidity reverts with no data — so keep
 *  the parameter lists exactly as contracts/evm/SigmaBigRed.sol declares them. */
const BIG_RED_ABI = [
  { type: "function", name: "creator", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "token", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "pool", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "buybackBps", stateMutability: "view", inputs: [], outputs: [{ type: "uint16" }] },
  { type: "function", name: "autoTriggerMarketCap", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "autoFired", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
  { type: "function", name: "totalFired", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "firings", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "canAutoFire", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
  { type: "function", name: "poolShares", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "fire",
    stateMutability: "nonpayable",
    inputs: [
      { name: "auto_", type: "bool" },
      { name: "minTokensOut", type: "uint256" },
    ],
    outputs: [],
  },
  { type: "function", name: "pull", stateMutability: "nonpayable", inputs: [], outputs: [] },
  // Permissionless: sweeps what the POOL credited to the vault (after
  // graduation the vault is the pool's creator-leg recipient) into the vault.
  // Reverts NoPool until setPool has run.
  { type: "function", name: "claimFromPool", stateMutability: "nonpayable", inputs: [], outputs: [] },
  {
    // Creator-only, once: points the vault at the pool migrate() seeded. No
    // contract calls it, so until the creator does, the vault cannot fire —
    // manually or automatically, and the keeper skips it as NO_POOL.
    type: "function",
    name: "setPool",
    stateMutability: "nonpayable",
    inputs: [{ name: "pool_", type: "address" }],
    outputs: [],
  },
  {
    type: "function",
    name: "withdrawQuote",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "withdrawTokens",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "removeLiquidityToCreator",
    stateMutability: "nonpayable",
    inputs: [
      { name: "shareAmount", type: "uint256" },
      { name: "minQuoteOut", type: "uint256" },
      { name: "minTokensOut", type: "uint256" },
      // Review 2026-11-01: the contract takes a deadline and reverts Expired
      // past it (SigmaBigRed.sol removeLiquidityToCreator). The 3-argument
      // selector this ABI used to encode no longer exists on the vault.
      { name: "deadline", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

/** The two reads the vault's own surface cannot answer: what the POOL holds
 *  for it, and how many of the token it bought back it still holds. */
const POOL_CLAIMABLE_ABI = [
  { type: "function", name: "claimable", stateMutability: "view", inputs: [{ name: "", type: "address" }], outputs: [{ type: "uint256" }] },
] as const;
/** For the figures alone: what one fire may spend, and what the vault's
 *  liquidity is worth. */
const POOL_DEPTH_ABI = [
  { type: "function", name: "reserveQuoteForSizeBound", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "reserveQuote", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalShares", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
] as const;
/** SigmaBigRed.MAX_FIRE_BPS_OF_DEPTH: the vault's own cap on a fire. */
const FIRE_BPS_OF_DEPTH = 50n;
const ERC20_BALANCE_ABI = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "", type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

/** How long a creator's LP redeem stays valid once signed: long enough for a
 *  wallet prompt and a slow block, short enough that a tx dug out of a mempool
 *  a day later cannot redeem at a stale floor. */
export const REMOVE_LIQUIDITY_DEADLINE_SECONDS = 20 * 60;

/** Big Red's auto-path refusals, matched by 4-byte selector — computed from
 *  the error's own signature, never typed by hand. */
const BIG_RED_REVERT_REASONS: ReadonlyArray<readonly [string, string, string]> = (
  [
    [
      "PriceOffTwap()",
      "PRICE_OFF_TWAP",
      "The price is more than 2% above its 30-minute average, so the automatic fire waits for it to settle. The keeper retries on its own. Nothing was sent.",
    ],
    ["AutoAlreadyFired()", "AUTO_ALREADY_FIRED", "The automatic trigger has already fired — it is one-shot. Nothing was sent."],
    ["TargetNotReached()", "TARGET_NOT_REACHED", "The time-averaged market cap is below the trigger right now. Nothing was sent."],
    ["FireTooSmall()", "FIRE_TOO_SMALL", "The vault's firing would be under the automatic floor — pull accrued fees first. Nothing was sent."],
  ] as const
).map(([sig, code, text]) => [toFunctionSelector(sig), code, text] as const);

export interface EvmBigRedView {
  vault: `0x${string}`;
  creator: `0x${string}`;
  token: `0x${string}`;
  /** null until the CREATOR ran setPool — nothing runs it at graduation. */
  pool: `0x${string}` | null;
  /** The pool migrate() seeded, from the curve's `markets(token).pool`; null
   *  before migration. When this is set and `pool` is not, the creator must
   *  connect it (setPool) before the vault can fire. */
  marketPool: `0x${string}` | null;
  /** Immutable on this chain — set at createLaunch. */
  buybackBps: number;
  /** Market cap in quote wei; 0n = manual only. */
  autoTriggerMarketCapWei: bigint;
  autoFired: boolean;
  totalFiredWei: bigint;
  firings: bigint;
  /** The contract's own answer — pool set, latch open, sized fill real, cap met. */
  canAutoFire: boolean;
  poolShares: bigint;
  /** The pot: the vault's ETH balance. */
  balanceWei: bigint;
  /** Creator fee accrued on the curve for the vault but not yet pulled. */
  claimableWei: bigint;
  /** After graduation the dev share accrues on the POOL to the vault
   *  (`pool.claimable[vault]`) — swept in by claimFromPool(), which needs the
   *  vault's own `pool` set. 0n before migration. */
  poolClaimableWei: bigint;
  /** The token the buyback leg bought and the vault still holds (18 dp) —
   *  the creator takes it out with withdrawTokens. */
  tokensHeldRaw: bigint;
  /** The most one fire spends, as the vault sizes it. Null with no pool, or one
   *  that did not answer: the vault still holds every fire to it. */
  fireCapWei: bigint | null;
  /** Both sides of `poolShares` at the pool's price now, in ETH. Null as above,
   *  and while the vault has none. */
  liquidityWei: bigint | null;
}

export type EvmBigRedRead =
  | { available: false; reason: "LAUNCHPAD_NOT_DEPLOYED" | "NO_VAULT" | "CHAIN_READ_FAILED"; detail: string }
  | { available: true; view: EvmBigRedView };

export class EvmBigRedError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "EvmBigRedError";
  }
}

export function useEvmBigRed() {
  const { sendEvmEoaTransaction, linkedWallets } = usePrivySnapshot();
  const publicClient = useMemo(() => createPublicClient({ chain: robinhoodChain, transport: http() }), []);
  // The embedded wallet, explicitly — see useEvmLaunch for why never
  // `find(chainType === "ethereum")`. Exposed so the panel can decide
  // "is this the creator" the same way the contract will.
  const embedded = findEmbeddedWallet(linkedWallets, "ethereum");
  const walletAddress = (embedded?.address as `0x${string}` | undefined) ?? null;

  const read = useCallback(
    async (token: `0x${string}`): Promise<EvmBigRedRead> => {
      const launchpad = launchpadAddress();
      if (!launchpad) {
        return {
          available: false,
          reason: "LAUNCHPAD_NOT_DEPLOYED",
          detail: evmLaunchpadUnavailableReason() ?? "The Robinhood launchpad contract is not deployed.",
        };
      }
      try {
        const m = await publicClient.readContract({
          address: launchpad,
          abi: CURVE_ABI,
          functionName: "markets",
          args: [token],
        });
        const vault = m[11];
        if (!vault || vault.toLowerCase() === zeroAddress) {
          return {
            available: false,
            reason: "NO_VAULT",
            detail:
              "This launch was created without Big Red, so the curve deployed no vault for it. On Robinhood the vault can only be deployed inside the create transaction — the curve has no way to arm it afterwards (Solana can, from this dashboard).",
          };
        }
        const at = (functionName: (typeof BIG_RED_ABI)[number]["name"]) =>
          publicClient.readContract({ address: vault, abi: BIG_RED_ABI, functionName } as never);
        const [creator, pool, buybackBps, autoTriggerMarketCap, autoFired, totalFired, firings, canAutoFire, poolShares, balance, claimable] =
          await Promise.all([
            at("creator") as Promise<`0x${string}`>,
            at("pool") as Promise<`0x${string}`>,
            at("buybackBps") as Promise<number>,
            at("autoTriggerMarketCap") as Promise<bigint>,
            at("autoFired") as Promise<boolean>,
            at("totalFired") as Promise<bigint>,
            at("firings") as Promise<bigint>,
            at("canAutoFire") as Promise<boolean>,
            at("poolShares") as Promise<bigint>,
            publicClient.getBalance({ address: vault }),
            publicClient.readContract({ address: launchpad, abi: CURVE_ABI, functionName: "claimable", args: [vault] }),
          ]);
        // The pool side: the vault's own pool once connected, else the one
        // migrate() seeded — the accrual exists either way; only the sweep
        // needs setPool first.
        const venuePool = pool.toLowerCase() !== zeroAddress ? pool : m[14] && m[16].toLowerCase() !== zeroAddress ? m[16] : null;
        // Read to be shown, never to be sent: a pool that does not answer one
        // of them costs its figure and nothing else.
        const depthOf = (functionName: (typeof POOL_DEPTH_ABI)[number]["name"]) =>
          venuePool
            ? publicClient.readContract({ address: venuePool, abi: POOL_DEPTH_ABI, functionName }).catch(() => null)
            : Promise.resolve(null);
        const [poolClaimable, tokensHeld, sizeBound, reserveQuote, totalShares] = await Promise.all([
          venuePool
            ? publicClient.readContract({ address: venuePool, abi: POOL_CLAIMABLE_ABI, functionName: "claimable", args: [vault] })
            : Promise.resolve(0n),
          publicClient.readContract({ address: token, abi: ERC20_BALANCE_ABI, functionName: "balanceOf", args: [vault] }),
          depthOf("reserveQuoteForSizeBound"),
          poolShares > 0n ? depthOf("reserveQuote") : Promise.resolve(null),
          poolShares > 0n ? depthOf("totalShares") : Promise.resolve(null),
        ]);
        return {
          available: true,
          view: {
            vault,
            creator,
            token,
            pool: pool.toLowerCase() === zeroAddress ? null : pool,
            marketPool: m[14] && m[16].toLowerCase() !== zeroAddress ? m[16] : null,
            buybackBps: Number(buybackBps),
            autoTriggerMarketCapWei: autoTriggerMarketCap,
            autoFired,
            totalFiredWei: totalFired,
            firings,
            canAutoFire,
            poolShares,
            balanceWei: balance,
            claimableWei: claimable,
            poolClaimableWei: poolClaimable,
            tokensHeldRaw: tokensHeld,
            fireCapWei: sizeBound === null ? null : (sizeBound * FIRE_BPS_OF_DEPTH) / 10_000n,
            liquidityWei: reserveQuote !== null && totalShares ? (2n * reserveQuote * poolShares) / totalShares : null,
          },
        };
      } catch (e) {
        return {
          available: false,
          reason: "CHAIN_READ_FAILED",
          detail: e instanceof Error ? e.message : String(e),
        };
      }
    },
    [publicClient]
  );

  /** The shared send path: refuse while undeployed, sign from the embedded
   *  wallet, wait for the receipt, surface a revert as an error. */
  const send = useCallback(
    async (to: `0x${string}`, data: `0x${string}`, value: bigint): Promise<{ txHash: `0x${string}` }> => {
      if (!launchpadAddress()) {
        throw new EvmBigRedError(
          "LAUNCHPAD_NOT_DEPLOYED",
          evmLaunchpadUnavailableReason() ?? "The Robinhood launchpad contract is not deployed in this environment."
        );
      }
      if (!walletAddress) {
        throw new EvmBigRedError(
          "NO_EVM_WALLET",
          "No Sigma embedded EVM wallet is available. The vault's creator-only actions must come from the wallet that created the launch."
        );
      }
      const txHash = await sendEvmEoaTransaction({
        evmChainId: EVM_LAUNCHPAD_CHAIN_ID,
        address: walletAddress,
        to,
        data,
        value,
        sponsor: evmSponsorshipEnabled(),
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== "success") {
        throw new EvmBigRedError("TX_REVERTED", "The transaction reverted on chain. Nothing moved.");
      }
      return { txHash };
    },
    [sendEvmEoaTransaction, walletAddress, publicClient]
  );

  /** fire(auto_, minTokensOut). The panel passes `auto` from the vault's own
   *  canAutoFire; the manual path is the creator's and takes their floor
   *  (0 by default — the size clamp, not the floor, is the anti-sandwich). */
  const fire = useCallback(
    async (vault: `0x${string}`, opts: { auto?: boolean; minTokensOut?: bigint } = {}) => {
      const data = encodeFunctionData({
        abi: BIG_RED_ABI,
        functionName: "fire",
        args: [opts.auto ?? false, opts.minTokensOut ?? 0n],
      });
      // SIMULATE THE AUTO PATH FIRST. canAutoFire() checks the TWAP cap; fire(true)
      // ALSO requires spot within 2% of the 30-minute TWAP (PriceOffTwap). Right
      // after a pump crosses the trigger the first is true and the second is not,
      // which is exactly when this button lights up — so say why instead of
      // signing a transaction that reverts as "Nothing moved".
      if (opts.auto && walletAddress) {
        try {
          await publicClient.call({ account: walletAddress, to: vault, data });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          const reason = BIG_RED_REVERT_REASONS.find(([sel]) => msg.includes(sel));
          throw new EvmBigRedError(
            reason ? reason[1] : "AUTO_FIRE_REFUSED",
            reason ? reason[2] : "The vault would refuse the automatic fire right now. Nothing was sent."
          );
        }
      }
      return send(vault, data, 0n);
    },
    [send, publicClient, walletAddress]
  );

  /** setPool(pool) — creator-only, one-shot; the pool must be the seeded one. */
  const setPool = useCallback(
    (vault: `0x${string}`, pool: `0x${string}`) =>
      send(vault, encodeFunctionData({ abi: BIG_RED_ABI, functionName: "setPool", args: [pool] }), 0n),
    [send]
  );

  /** A top-up is plain ETH into `receive()`. */
  const topUp = useCallback((vault: `0x${string}`, valueWei: bigint) => send(vault, "0x", valueWei), [send]);

  /** pull() — permissionless; sweeps the vault's accrued curve fee into it. */
  const pull = useCallback(
    (vault: `0x${string}`) => send(vault, encodeFunctionData({ abi: BIG_RED_ABI, functionName: "pull" }), 0n),
    [send]
  );

  /** claimFromPool() — permissionless; sweeps the vault's pool accrual into it. */
  const claimFromPool = useCallback(
    (vault: `0x${string}`) => send(vault, encodeFunctionData({ abi: BIG_RED_ABI, functionName: "claimFromPool" }), 0n),
    [send]
  );

  const withdrawQuote = useCallback(
    (vault: `0x${string}`, amountWei: bigint) =>
      send(vault, encodeFunctionData({ abi: BIG_RED_ABI, functionName: "withdrawQuote", args: [amountWei] }), 0n),
    [send]
  );

  const withdrawTokens = useCallback(
    (vault: `0x${string}`, amount: bigint) =>
      send(vault, encodeFunctionData({ abi: BIG_RED_ABI, functionName: "withdrawTokens", args: [amount] }), 0n),
    [send]
  );

  const removeLiquidityToCreator = useCallback(
    (vault: `0x${string}`, shareAmount: bigint, minQuoteOut = 0n, minTokensOut = 0n) =>
      send(
        vault,
        encodeFunctionData({
          abi: BIG_RED_ABI,
          functionName: "removeLiquidityToCreator",
          args: [
            shareAmount,
            minQuoteOut,
            minTokensOut,
            BigInt(Math.floor(Date.now() / 1000) + REMOVE_LIQUIDITY_DEADLINE_SECONDS),
          ],
        }),
        0n
      ),
    [send]
  );

  // ONE object per change of its parts. A fresh literal every render made
  // every consumer that lists this hook in a dependency array (BigRedCard's
  // refresh) re-run on every render — an endless chain re-read.
  return useMemo(
    () => ({
      /** False until NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM names a deployed launchpad. */
      available: launchpadAddress() !== null,
      unavailableReason: evmLaunchpadUnavailableReason(),
      walletAddress,
      read,
      fire,
      setPool,
      topUp,
      pull,
      claimFromPool,
      withdrawQuote,
      withdrawTokens,
      removeLiquidityToCreator,
    }),
    [walletAddress, read, fire, setPool, topUp, pull, claimFromPool, withdrawQuote, withdrawTokens, removeLiquidityToCreator]
  );
}
