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
import { NO_GOLD_HOUR, validateLaunchSplit } from "@/lib/solana/launchSplit";
import { CURVE_CAPABILITY_COPY, readCurveCapabilities, type CurveCapabilities } from "@/lib/evm/curveCapabilities";
import type { EvmBigRedTrigger } from "@/lib/evm/bigRedTrigger";

/**
 * Create a bonding-curve launch on Robinhood Chain (4663).
 *
 * ── WHY THE USER SIGNS, NOT THE SERVER ──
 * The creator deploys their own token, from their own embedded wallet, and the
 * dev share of the creator leg then accrues to that same address on chain. A
 * server-side signer would mean Sigma holds a key that can create markets on
 * users' behalf, and the creator's payout address would have to be a separate
 * piece of state we could get wrong. Privy signs in the browser instead —
 * which only became possible once 4663 was declared in `supportedChains`
 * (src/lib/privy/PrivySdkHost.tsx), the second of the two Robinhood blockers.
 *
 * ── ONE WALLET, NOT TWO ──
 * The same embedded EVM wallet deploys the market and receives the dev share.
 * SigmaBondingCurve pins the creator to `msg.sender` at creation
 * (`m.creator = msg.sender`) and credits `claimable[m.creator]` (or the Big
 * Red vault's) with the dev cut on every trade.
 *
 * ── ONE ENTRY POINT SINCE THE FEE-SPLIT PIVOT ──
 * `createLaunchSplit` (docs/fee-split-pivot-2026-10-11.md §6.6) is the one
 * create for every new launch: it takes the three whole-bps shares summing to
 * the GROSS 70-bps creator leg, the team wallet, the Golden Hour (NO_GOLD_HOUR
 * when holders have no share) and Big Red's two arguments in ONE transaction —
 * the curve deploys the Gold token when `holdersBps > 0`, the plain token
 * otherwise, and the Big Red vault when `bigRedBuybackBps > 0`, writes
 * `splits[token]` once (no setter) and emits LaunchSplitSet beside
 * MarketCreated. `createLaunch` stays for the plain (dev-only, legacy) shape;
 * `createGoldLaunch`, the retired kind's creator and `setLaunchReferral` are
 * retired with the contracts that carried them (undeployed, so nothing to
 * keep calling).
 */

const LAUNCHPAD_ABI = [
  {
    // SigmaBondingCurve.createLaunchSplit(string,string,uint32,uint8,address,
    // uint16,uint16,uint16,uint16,uint256) — THE one create (pivot §6.6).
    //
    // ⚠️ THIS LITERAL IS THE SIGNATURE. encodeFunctionData derives the SELECTOR
    // from it, so an input missing or mistyped here does not send a short call
    // — it names a different function. Measured on the retired createLaunch:
    // its four-input spelling was 0x4aaffa57 while the deployed five-input one
    // was 0x2ddcc51a, and every launch would have hit the fallback and reverted
    // with NO DATA, a bare failure with nothing to read. TypeScript cannot see
    // it: viem types the call FROM this literal, so the file is self-consistent
    // and wrong. verify-curve-parity §7 pins every entry below against the
    // Solidity, and refuses any entry naming a function the curve retired
    // (createLaunch, launchAndBuy, createGoldLaunch, the scrapped kind's create,
    // setLaunchReferral — none of them is declared here, deliberately).
    type: "function",
    name: "createLaunchSplit",
    stateMutability: "nonpayable",
    inputs: [
      { name: "name_", type: "string" },
      { name: "symbol_", type: "string" },
      { name: "delaySeconds", type: "uint32" },
      { name: "hourUtc", type: "uint8" },
      { name: "teamWallet", type: "address" },
      { name: "teamBps", type: "uint16" },
      { name: "devBps", type: "uint16" },
      { name: "holdersBps", type: "uint16" },
      { name: "bigRedBuybackBps", type: "uint16" },
      { name: "bigRedAutoTriggerMcap", type: "uint256" },
    ],
    outputs: [{ name: "token", type: "address" }],
  },
  {
    // The split record's getter — `mapping(address => LaunchSplit) public
    // splits`, read back after the receipt and by the record route's
    // verification; the struct's five fields in declaration order.
    type: "function",
    name: "splits",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [
      { name: "teamWallet", type: "address" },
      { name: "teamBps", type: "uint16" },
      { name: "devBps", type: "uint16" },
      { name: "holdersBps", type: "uint16" },
      { name: "hourUtc", type: "uint8" },
    ],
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
  {
    // Emitted ALONGSIDE MarketCreated for a split launch; mirrors the Solana
    // LaunchSplitSet event field for field so one indexer shape serves both.
    type: "event",
    name: "LaunchSplitSet",
    inputs: [
      { name: "token", type: "address", indexed: true },
      { name: "creator", type: "address", indexed: true },
      { name: "teamWallet", type: "address", indexed: true },
      { name: "teamBps", type: "uint16", indexed: false },
      { name: "devBps", type: "uint16", indexed: false },
      { name: "holdersBps", type: "uint16", indexed: false },
      { name: "hourUtc", type: "uint8", indexed: false },
    ],
  },
] as const;

/** The ABI the record route reads `splits(token)` with lives in
 *  src/lib/evm/launchpadSplitsAbi.ts — a plain module, because a server route
 *  cannot import a value out of this "use client" file. Re-exported so the
 *  client side has one name for it; verify-curve-parity §7 pins both copies
 *  against the Solidity. */
export { LAUNCHPAD_SPLITS_ABI } from "@/lib/evm/launchpadSplitsAbi";

export type EvmLaunchResult = {
  /** The deployed ERC-20's address — the market's identity on this chain. */
  token: `0x${string}`;
  txHash: `0x${string}`;
  /** The wallet that created it, and therefore the dev-share recipient. */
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
  /** Absent only when the block read failed after the launch was decoded; the
   *  record route derives the open time itself in that case. */
  tradingStartsAt?: number;
};

export class EvmLaunchError extends Error {
  readonly code: string;
  /** Set when the create transaction was ALREADY BROADCAST before this was
   *  thrown. A caller must then treat the launch as possibly live — never
   *  re-enable a submit that would deploy (and pay for) a second market. */
  readonly txHash?: `0x${string}`;
  constructor(code: string, message: string, txHash?: `0x${string}`) {
    super(message);
    this.code = code;
    this.txHash = txHash;
    this.name = "EvmLaunchError";
  }
}

/** The arguments of `createLaunchSplit` as the form hands them over. */
export interface EvmSplitLaunchArgs {
  name: string;
  symbol: string;
  /** On-chain launch delay in SECONDS, 0-86400 — the contract stamps
   *  `tradingStartsAt = block.timestamp + this`. */
  delaySeconds: number;
  /** 0..23 when holdersBps > 0; NO_GOLD_HOUR (255) when holdersBps == 0. */
  hourUtc: number;
  /** The partner — REQUIRED when teamBps > 0 (and not the creator), null
   *  otherwise (encoded as address(0)). */
  teamWallet: `0x${string}` | null;
  teamBps: number;
  devBps: number;
  holdersBps: number;
  /** Big Red: the curve DEPLOYS the vault in the same transaction when
   *  buybackBps > 0 (refused when devBps == 0: BigRedNothingToRedirect — the
   *  vault redirects the DEV share only). Both zero = no Big Red. */
  bigRed?: {
    buybackBps: number;
    /** The auto-fire market cap in the MARKET'S quote base units (wei on
     *  native ETH), from `evmBigRedTriggerRaw`; null = manual only. */
    autoTrigger: EvmBigRedTrigger | null;
  };
  /** The market's quote, as a `quoteAssets.ts` key. The trigger must be
   *  denominated in this quote or the launch is refused before signing. */
  quoteKey: string;
}

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;
/** The registry key of the quote `createLaunchSplit` prices every market in. */
const NATIVE_QUOTE_KEY = "robinhood:native";

export function useEvmLaunch() {
  const { sendEvmEoaTransaction, linkedWallets } = usePrivySnapshot();

  /**
   * The launchpad address and the wallet that must send to it — the two
   * refusals every call here shares, in ONE place. The launchpad address is
   * null while the contract is undeployed in this environment, and sending
   * anyway costs the user gas to revert. The wallet MUST be the Sigma embedded
   * one — see the note at the use site below.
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
    // SigmaBondingCurve pins `m.creator = msg.sender` at creation and never
    // again, so the wrong pick sends the dev share to a MetaMask address for
    // the life of the token, immutably.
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
      // From here on the transaction is OUT. A receipt wait that times out or
      // an RPC that drops the read says nothing about whether the market
      // exists, so it must not surface as a plain failure the creator answers
      // by pressing the button again: the error carries the hash, and both
      // forms hold their submit off when they see one.
      let receipt: Awaited<ReturnType<typeof publicClient.waitForTransactionReceipt>>;
      try {
        receipt = await publicClient.waitForTransactionReceipt({
          hash: txHash,
        });
      } catch {
        throw new EvmLaunchError(
          "RECEIPT_UNKNOWN",
          `Your launch transaction was sent (${txHash}) but Sigma could not confirm it. ` +
            `It may be live. Do not launch again — check that transaction on the explorer first.`,
          txHash
        );
      }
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
            // A failed block read must not lose a market that is already
            // decoded: the record route treats the open time as optional and
            // derives its own, so the launch is returned without it.
            let blockTimestamp: bigint | null = null;
            try {
              blockTimestamp = (
                await publicClient.getBlock({ blockNumber: receipt.blockNumber })
              ).timestamp;
            } catch {
              blockTimestamp = null;
            }
            return {
              // Lowercased: that is how evm/record stores the row's `mint`, so
              // the address the success pane shows (and the creator copies into
              // /c/… or /trade-view-v2/…) is the exact key every reader looks up.
              token: decoded.args.token.toLowerCase() as `0x${string}`,
              creator: decoded.args.creator,
              txHash,
              tradingStartsAt:
                blockTimestamp === null ? undefined : Number(blockTimestamp) + delaySeconds,
            };
          }
        } catch {
          // Not MarketCreated — keep looking rather than failing the launch on
          // an unrelated log we cannot parse.
        }
      }

      throw new EvmLaunchError(
        "NO_MARKET_EVENT",
        `The transaction succeeded (${txHash}) but no MarketCreated event was found. ` +
          `Do not launch again — check that transaction on the explorer first.`,
        txHash
      );
    },
    [sendEvmEoaTransaction, requireLaunchpadAndCreator]
  );

  /**
   * THE create since the pivot (§6.6): the split, the team wallet, the hour
   * and Big Red in one transaction. Every refusal the curve makes on its
   * arguments — SplitSumMismatch (team + dev + holders ≠ 70),
   * SplitTeamWalletRequired (a share without a wallet, or a wallet without a
   * share), SelfReferral (the creator's own wallet), SplitHourInvalid,
   * BigRedNothingToRedirect (a vault with devBps 0) — is made HERE first by
   * the same rule the form and the record route apply (validateLaunchSplit),
   * so no revert is ever reached with a creator's gas.
   */
  const createSplitLaunch = useCallback(
    async (a: EvmSplitLaunchArgs): Promise<EvmLaunchResult> => {
      const { launchpad, from } = requireLaunchpadAndCreator();
      const refusal = validateLaunchSplit({
        chain: "robinhood",
        split: { teamBps: a.teamBps, devBps: a.devBps, holdersBps: a.holdersBps },
        teamWallet: a.teamWallet,
        creatorWallet: from,
        hourUtc: a.hourUtc,
        // The EVM curve prices every market in the chain's native coin by
        // construction (its reserves are msg.value), so no pair rule applies.
        pairMarket: false,
        // The Robinhood curve has no fixed-raise presale mode.
        presaleFixed: false,
        // The marketing bolt-on reaches the EVM side through the 404 contract,
        // not through this curve (pivot §6.6).
        marketing: null,
      });
      if (refusal) throw new EvmLaunchError(refusal.code, refusal.message);
      const bigRed = a.bigRed ?? { buybackBps: 0, autoTrigger: null };
      // ── THE TRIGGER'S UNITS MUST BE THE MARKET'S ──
      // `autoTriggerMarketCap` is immutable and compared in the market's quote
      // base units. This create signs `createLaunchSplit`, whose markets are
      // priced in native ETH, so the quote must be the native one and the
      // trigger must have been computed for it. A trigger in another quote's
      // units (a 6-decimal stable's, say) would be 1e12 off here, forever.
      if (a.quoteKey !== NATIVE_QUOTE_KEY) {
        throw new EvmLaunchError(
          "QUOTE_UNSUPPORTED_ON_CURVE",
          "This Robinhood launch path prices every market in ETH; launching against another quote isn't wired in yet. Nothing was sent."
        );
      }
      if (bigRed.autoTrigger && bigRed.autoTrigger.quoteKey !== a.quoteKey) {
        throw new EvmLaunchError(
          "BIG_RED_TRIGGER_WRONG_QUOTE",
          "Big Red's trigger was worked out in a different asset than this market trades in. Nothing was sent."
        );
      }
      const autoTriggerRaw = bigRed.buybackBps > 0 && bigRed.autoTrigger ? bigRed.autoTrigger.raw : 0n;
      if (bigRed.buybackBps > 0 && a.devBps === 0) {
        throw new EvmLaunchError(
          "BIG_RED_NOTHING_TO_REDIRECT",
          "Big Red redirects your dev share, and this split gives the dev 0 bps — there is nothing to redirect. Give the dev a share, or leave Big Red off."
        );
      }
      // ── READ THE CURVE BEFORE SIGNING (audit 2026-10-17, high #1) ──
      // A holders share needs the Gold factory bound and Big Red needs the Big
      // Red factory bound; with either unset the curve reverts ZeroAddress AFTER
      // the creator has paid gas. Read the three getters now and refuse by name
      // instead. A read that fails is itself a refusal: never sign blind.
      let caps: CurveCapabilities;
      try {
        caps = await readCurveCapabilities(launchpad);
      } catch {
        throw new EvmLaunchError(
          "CURVE_UNREADABLE",
          "Could not read the Robinhood launchpad before signing — nothing was sent. Check your connection and try again."
        );
      }
      if (caps.paused) throw new EvmLaunchError("CURVE_PAUSED", `${CURVE_CAPABILITY_COPY.paused} Nothing was sent.`);
      if (a.holdersBps > 0 && !caps.gold) {
        throw new EvmLaunchError("GOLD_FACTORY_UNSET", `${CURVE_CAPABILITY_COPY.goldUnavailable} Nothing was sent.`);
      }
      if (bigRed.buybackBps > 0 && !caps.bigRed) {
        throw new EvmLaunchError("BIG_RED_FACTORY_UNSET", `${CURVE_CAPABILITY_COPY.bigRedUnavailable} Nothing was sent.`);
      }
      const data = encodeFunctionData({
        abi: LAUNCHPAD_ABI,
        functionName: "createLaunchSplit",
        args: [
          a.name,
          a.symbol,
          a.delaySeconds,
          a.holdersBps > 0 ? a.hourUtc : NO_GOLD_HOUR,
          a.teamWallet ?? ZERO_ADDRESS,
          a.teamBps,
          a.devBps,
          a.holdersBps,
          bigRed.buybackBps,
          autoTriggerRaw,
        ],
      });
      return sendCreate(data, a.delaySeconds);
    },
    [sendCreate, requireLaunchpadAndCreator]
  );

  return { createSplitLaunch };
}
