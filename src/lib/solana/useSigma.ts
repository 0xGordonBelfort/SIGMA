"use client";

// useSigma — client hook for talking to the on-chain `sigma_launchpad`
// program. Provides the mutating actions (createSplitLaunch →
// create_launch_split, THE create since the fee-split pivot; createFairLaunch /
// createPumpMax → the legacy create_launch; buy, sell, claimPresale; the
// marketing bolt-on's claim / settle / tax / publish; Big Red) plus the read
// side (fetchMarket / fetchContribution / quoteBuy / quoteSell).
//
// Instruction encoding lives in ./programs (IDL-faithful builders);
// account decode + curve math live in ./marketDecode (server-safe,
// shared with the Node indexer/sweep workers).
//
// Wallet shape
// ------------
// Reads the user's wallet via `useSigmaWallet()` (the Privy-backed
// embedded wallet hook). Signing goes through the window-scoped
// signer bridge published by <SigmaWalletBridge /> (see bottom).
//
// Connection
// ----------
// We construct a `Connection` per-hook-instance using the same RPC
// URL the rest of the codebase uses (`NEXT_PUBLIC_SOLANA_RPC_URL`).
// Memoized so the connection object is stable across renders.
//
// Failure modes
// -------------
// Every mutating call throws a typed error when:
//   • wallet not ready / not connected (NoWalletError)
//   • on-chain transaction failed (TxError, includes the signature)
//   • RPC unreachable (TxError with code="RPC_FAILED")
// Callers should `catch` and surface the message — the modal/form
// components own the toast/banner UX.

import { useCallback, useMemo } from "react";
import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  LAMPORTS_PER_SOL,
  type AccountInfo,
} from "@solana/web3.js";
import {
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  createInitializeTransferHookInstruction,
  getAssociatedTokenAddressSync,
  getMintLen,
} from "@solana/spl-token";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { connectWalletForTrade } from "@/components/wallet/walletConnect";
import { useTradingSolanaAddress } from "@/lib/wallet/activeWallet";
// Zero Capital's "is the program here?" gate and its refusal copy — the
// create names the program and derives three PDAs under it.
import { isZerocapProgramConfigured } from "@/lib/zerocap/pda";
import { ZEROCAP_NOT_CONFIGURED_CODE, ZEROCAP_NOT_CONFIGURED_MESSAGE } from "@/lib/zerocap/constants";
// Fee sharing (sigma-fee-sharing): the creator hands a market's whole creator
// leg to a config and writes its share list once. The chain read, the pure
// list rule and the three builders live in src/lib/feeSharing.
import { FEE_SHARING_BIG_RED_UNAVAILABLE_COPY, MAX_CONFIGURABLE_SHAREHOLDERS } from "@/lib/feeSharing/constants";
import {
  buildCreateFeeSharingConfigInstruction,
  buildDistributeCreatorFeesV2Instruction,
  buildUpdateFeeSharesV2Instruction,
  feeSharingComputeBudgetInstruction,
} from "@/lib/feeSharing/instructions";
import { forbiddenShareholderAddresses } from "@/lib/feeSharing/pda";
import {
  describeFeeSharingCreateBlocker,
  findUnfundedShareholders,
  previewDistribution,
  readDistributionOutcome,
  readFeeSharingView,
  type DistributionOutcome,
  type FeeSharingView,
} from "@/lib/feeSharing/read";
import { validateShareList, type ShareListInput, type ValidShareholder } from "@/lib/feeSharing/validate";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import {
  pickJitoTipAccount,
  resolveSniperPlan,
  type SniperExecutionPlan,
  type TradeExecutionOverrides,
  type TxBuilder,
} from "@/lib/launchpad/sniperMode";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { atomicFirstBuyMinOut, FIRST_BUY_MIN_LAMPORTS } from "@/lib/launchpad/firstBuy";
import {
  LAUNCH_MODE_FAIR_LAUNCH,
  LAUNCH_MODE_PRESALE_FIXED,
  LAUNCH_MODE_PRESALE_WHITELIST,
  LAUNCH_TOKEN_DECIMALS,
  LEGACY_TOKEN_PROGRAM_ID,
  ZERO_WHITELIST_ROOT,
  buildBuyInstruction,
  buildClaimFeeVaultInstruction,
  buildClaimPresaleInstruction,
  buildCreateLaunchInstruction,
  buildRefundPresaleInstruction,
  deriveFeeVault,
  buildSellInstruction,
  readLaunchReferral,
  // ── The fee split (pivot §6.2) ──
  // ── Zero Capital (docs/zero-capital-launch-2026-11-06.md §8.1) ──
  buildCreateLaunchZerocapInstruction,
  buildZerocapArmInstruction,
  buildZerocapClaimInstruction,
  appendZerocapClaimHookAccounts,
  readLaunchSplit,
  CreatorHandoffUnreadableError,
  readCreatorLegRoute,
  type CreatorLegRoute,
  appendBigRedSplitKeys,
  // ── The marketing bolt-on (pivot §6.2) and its pre-launch modes (2026-10-17) ──
  buildClaimMarketingV2Instruction,
  buildPublishCuratedSnapshotInstruction,
  buildPublishMarketingSnapshotInstruction,
  buildSetMarketingMemberInstruction,
  buildSetMarketingModeInstruction,
  buildSettleMarketingInstruction,
  SIGMA_PROGRAM_ID,
  decodeMarketingGateAccount,
  deriveMarketingAllocation,
  deriveMarketingGate,
  readMarketingAllocation,
  type MarketingGateModeName,
  type MarketingMemberStatusName,
  deriveSigmaConfig,
  deriveSigmaContribution,
  deriveSigmaMarket,
  deriveSigmaVault,
  deriveSigmaVaultAuthority,
  isSigmaConfigured,
  missingProgramEnvKeys,
  // ── Big Red ──
  BIG_RED_BUYBACK_BPS_MAX,
  BIG_RED_BUYBACK_BPS_MIN,
  appendBigRedFireHookAccounts,
  appendBigRedReclaimHookAccounts,
  buildConfigureBigRedInstruction,
  buildExecuteBigRedInstruction,
  buildReclaimBigRedInstruction,
  buildTopUpBigRedInstruction,
  deriveBigRedVault,
  describeBigRedBlocker,
  isBigRedConfigured,
  readBigRedChainView,
  type BigRedChainRead,
  type BigRedChainView,
} from "./programs";
import { DEX_PROGRAM_ID, deriveDexLpMint, deriveDexPool, isDexConfigured } from "./dexPrograms";
import { loadSharedAlt } from "./sharedAlt";
import {
  MARKETING_LAUNCH_COMPUTE_UNITS,
  buildAtomicLaunchInstructions,
  executionBudgetInstructions,
} from "./atomicLaunch";
import { PACKET_DATA_SIZE_BYTES, requestedComputeUnitLimit, wireSize } from "./txSize";
import {
  NO_GOLD_HOUR,
  validateLaunchSplit,
  type LaunchSplitInput,
  type MarketingInput,
  type MarketingSlice,
} from "./launchSplit";
import { MEMBER_WRITES_PER_TX } from "@/lib/marketing/constants";
import { CURATED_CLAIMS_MOVED_MESSAGE, planCuratedPublish, readAllocationClaims } from "@/lib/marketing/client/curated";
// ── The composite Gold hook (docs/fee-split-pivot-2026-10-11.md §6.3) ──
// EVERY launch mint since the pivot carries the sigma-gold transfer hook; its
// accounts are five PDAs of that program and are derived locally (no RPC), so
// the first buy can create the buyer's ATA in the same transaction. The hook
// runs Gold's holder tracking AND the paper-hands rule, so a sell from a
// claimant may owe a prepaid tax — decided per mint at call time.
import { appendGoldHookAccounts, isGoldHookProgram } from "@/lib/gold/hookAccounts";
import { goldProgramId, isGoldProgramConfigured } from "@/lib/gold/pda";
// ── The RETIRED paper-hands hook ──
// A pre-pivot marketing mint (none exists on devnet) takes the RPC-resolved
// branch; a legacy mint takes neither and its transactions are byte-identical
// to before.
import {
  MintNotFoundError,
  NotAMintError,
  appendHookAccounts,
  readMintTransferInfo,
  type MintTransferInfo,
} from "@/lib/marketing/client/hookAccounts";
import {
  buildPayPaperHandsTaxInstruction,
  maxSellableWithTax,
  quotePaperHandsTax,
} from "@/lib/marketing/client/paperHands";
import { taxForExcess } from "@/lib/marketing/onchain/paperHandsMath";
import {
  PAPER_HANDS_ACK_REQUIRED_MESSAGE,
  hasAcknowledgedPaperHands,
} from "@/lib/marketing/client/disclosure";
import { requestPaperHandsAck } from "@/lib/marketing/client/paperHandsAckGate";
import { logsFromSendError, parseProgramErrorFromLogs, type ProgramError } from "./txErrorLogs";
import {
  DEFAULT_TRADE_FEE_BPS,
  applySlippage,
  decodeConfigAccount,
  decodeContributionAccount,
  decodeMarketAccount,
  quoteBuyTokensOut,
  type BuyQuoteOptions,
  maxUsefulSolIn,
  quoteSellSolOut,
  type SigmaConfigSnapshot,
  type SigmaContributionSnapshot,
  type SigmaMarketSnapshot,
} from "./marketDecode";

// Re-exported for backwards compatibility — older call sites import
// the decoder/type from here. New code should import ./marketDecode
// directly (it carries no React/Privy baggage).
export { decodeMarketAccount } from "./marketDecode";
export type { SigmaMarketSnapshot } from "./marketDecode";

/* ── Sniper-mode transaction submission ──────────────────────── */

// External builder/relay endpoints (Jito / bloXroute). Configured per
// deployment; when unset, sniper trades still land via the RPC + tip +
// rebroadcast — the relays are an additional, faster route, not a requirement.
const RELAY_URLS: Partial<Record<TxBuilder, string | undefined>> = {
  jito: process.env.NEXT_PUBLIC_JITO_RELAY_URL,
  bloxroute: process.env.NEXT_PUBLIC_BLOXROUTE_RELAY_URL,
};

function rawToBase64(raw: Uint8Array): string {
  if (typeof Buffer !== "undefined") return Buffer.from(raw).toString("base64");
  let bin = "";
  raw.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

/** Fire-and-forget fan-out of a signed tx to the sniper builders/relays. The
 *  fastest route to land wins; failures are ignored (the RPC submit below is
 *  the backstop). No-ops for builders without a configured relay URL. */
function fanOutToRelays(raw: Uint8Array, plan: SniperExecutionPlan): void {
  if (typeof fetch === "undefined") return;
  const b64 = rawToBase64(raw);
  for (const builder of plan.builders) {
    if (builder === "rpc") continue;
    const url = RELAY_URLS[builder];
    if (!url) continue;
    // Jito's /api/v1/bundles speaks sendBundle — an ARRAY of transactions —
    // not sendTransaction. Posting the single-tx shape there is rejected
    // outright, and the .catch below swallows it, so the toggle would look
    // wired while every bundle failed and the user still paid the tip.
    // (Jito also exposes /api/v1/transactions for the sendTransaction shape;
    // this branches on the METHOD the endpoint expects, not on the URL, so
    // either endpoint works if the builder is configured accordingly.)
    const isBundleEndpoint = builder === "jito" && url.includes("/bundles");
    const payload = isBundleEndpoint
      ? {
          jsonrpc: "2.0",
          id: 1,
          method: "sendBundle",
          params: [[b64], { encoding: "base64" }],
        }
      : {
          jsonrpc: "2.0",
          id: 1,
          method: "sendTransaction",
          params: [b64, { encoding: "base64", skipPreflight: true }],
        };
    void fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }
}

/** Submit a signed raw tx per the execution plan. Standard trades do a single
 *  RPC send; sniper trades fan out to relays + rebroadcast the RPC send up to
 *  `maxRetries` times so a transient drop doesn't lose the race. */
async function submitRawTransaction(
  connection: Connection,
  raw: Uint8Array,
  plan: SniperExecutionPlan
): Promise<string> {
  // Gate on the PLAN'S BUILDERS, not on plan.sniper. MEV protection produces
  // a non-sniper plan whose builders are ["jito", "rpc"]; gating on `sniper`
  // meant that tx attached the Jito tip and then went out over the PUBLIC RPC
  // only — the user paying 0.001 SOL for exactly zero protection. Any plan
  // naming a non-rpc builder now fans out.
  if (plan.builders.some((b) => b !== "rpc")) fanOutToRelays(raw, plan);
  let lastErr: unknown;
  for (let attempt = 0; attempt <= plan.maxRetries; attempt++) {
    try {
      return await connection.sendRawTransaction(raw, {
        skipPreflight: plan.skipPreflight,
        preflightCommitment: "confirmed",
        maxRetries: 0,
      });
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("send failed");
}

/* ── Public types ────────────────────────────────────────────── */

export class NoWalletError extends Error {
  constructor(msg = "Wallet not connected") {
    super(msg);
    this.name = "NoWalletError";
  }
}

/** Thrown by any mutating action when the program ID env vars
 *  aren't configured. Surfaced to the UI so the failure copy can
 *  tell the user "the launchpad isn't deployed in this environment"
 *  rather than letting the action proceed and submit a tx to the
 *  System Program (which would fail on-chain with a confusing
 *  "instruction is invalid" error). */
export class NotConfiguredError extends Error {
  missingKeys: string[];
  constructor(missingKeys: string[]) {
    super(
      `Sigma launchpad isn't configured in this environment. ` +
        `Missing env keys: ${missingKeys.join(", ")}.`
    );
    this.name = "NotConfiguredError";
    this.missingKeys = missingKeys;
  }
}

export class TxError extends Error {
  code: string;
  signature?: string;
  /** The failed transaction's log lines when the sender had them (a
   *  preflight failure carries them; a skip-preflight send does not until
   *  the transaction is fetched back). Raw material for support. */
  logs?: string[];
  /** The program whose frame raised the error, parsed from `logs` by
   *  src/lib/solana/txErrorLogs.ts — the key describeTxError.ts needs,
   *  because custom codes collide across programs and the hook's error is
   *  raised inside a Token-2022 CPI under someone else's instruction. */
  programError?: ProgramError | null;
  constructor(opts: {
    message: string;
    code: string;
    signature?: string;
    logs?: string[];
    programError?: ProgramError | null;
  }) {
    super(opts.message);
    this.name = "TxError";
    this.code = opts.code;
    this.signature = opts.signature;
    this.logs = opts.logs;
    this.programError = opts.programError;
  }
}

/** The failed transaction's logs, fetched back for a transaction that landed
 *  and errored (the skip-preflight path never simulated, so `conf.value.err`
 *  is all the confirm returns). Best effort: null when the node cannot
 *  serve it yet, and the caller falls through to a generic sentence rather
 *  than guessing a program from the bare Custom code. */
export async function fetchFailedTxLogs(connection: Connection, signature: string): Promise<string[] | null> {
  try {
    const tx = await connection.getTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    return tx?.meta?.logMessages ?? null;
  } catch {
    return null;
  }
}

/** Result returned by every mutating action. */
export interface SigmaTxResult {
  signature: string;
  /** Mint of the launch the call mutated. */
  mint: string;
  /** `Market.trading_starts_at` AS THE PROGRAM STAMPED IT — unix seconds.
   *
   *  Present only on a create. Read back off the chain rather than computed
   *  as `Date.now() + delay`, which is a second answer to a question the
   *  program has already answered: the two drift by however long the
   *  transaction waited to land. The EVM twin does the same thing with
   *  `getBlock(receipt.blockNumber).timestamp + delaySeconds`; here the
   *  stamped field can be read directly, which is better still.
   *
   *  `null` when the read-back failed. Callers must treat that as "unknown"
   *  and NOT fall back to a local derivation — see /api/launchpad/metadata. */
  tradingStartsAt?: number | null;
  /** Present on an OUTFLOW of a paper-hands-hooked mint that had to prepay
   *  the tax — a curve `sell`, an AMM `swap` sell, or an `addLiquidity`
   *  deposit: `excess` is the part of the outflow above the wallet's free 20%
   *  for this 24-hour window, `tax` the base units that went to the founder
   *  (ceil 33% of `excess`, never zero when present — the founder cannot
   *  claim, so it never holds a row and never reaches this) in the SAME
   *  transaction, in addition to the amount moved. Absent when no tax applied. */
  paperHandsTax?: { excess: bigint; tax: bigint };
  /** Present only on `createSplitLaunch` with `firstBuySol > 0`. Since t35u
   *  the creator's first buy rides the SAME transaction as the create, so it
   *  carries the create's signature; it cannot fail on its own — a failed buy
   *  reverts the whole launch, which is thrown like any failed create. */
  firstBuy?: { signature: string };
}

/** Optional slippage guard for `buy`. The value reaches the chain as
 *  the `min_tokens_out` instruction arg — the program rejects fills
 *  below it with SlippageExceeded. */
/** The merkle proof for `wallet` on `mint`, or [] when the launch is not
 *  gated (or the lookup fails — the program is the arbiter either way). */
async function fetchWhitelistProof(
  mint: string,
  wallet: string
): Promise<Uint8Array[]> {
  const url =
    `/api/launchpad/whitelist/proof?mint=${encodeURIComponent(mint)}` +
    `&wallet=${encodeURIComponent(wallet)}`;
  // Any failure here becomes an EMPTY proof, and an empty proof makes a GATED
  // buy fail on chain as NotWhitelisted with nothing explaining why. So:
  // retry transient failures — INCLUDING a rejected fetch (offline, reset,
  // DNS), which an earlier version missed entirely by only branching on
  // res.status — and always say what happened.
  //
  // The wait honours Retry-After when the server sends one: the route's
  // buckets are 60s windows, so a fixed short delay could never clear a real
  // 429 and just doubled load on an already-limited path.
  let res: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(url, { cache: "no-store" });
    } catch {
      res = null;
    }
    if (res && res.ok) break;
    if (attempt === 1) break;
    const headerMs =
      res?.headers.get("retry-after") != null
        ? Number(res.headers.get("retry-after")) * 1000
        : NaN;
    // Cap the honoured wait: a full 60s window is longer than any buy click
    // should block for, and past that the honest move is to report, not stall.
    const waitMs = Number.isFinite(headerMs)
      ? Math.min(headerMs, 3000)
      : 600;
    const transient = res == null || res.status === 429 || res.status >= 500;
    if (!transient) break;
    await new Promise((r) => setTimeout(r, waitMs));
  }
  try {
    if (!res || !res.ok) {
      console.warn(
        "[whitelist] proof lookup failed:",
        res ? res.status : "network error",
        "— sending an empty proof; a GATED market will reject this buy on chain " +
          "as NotWhitelisted. If this launch is whitelist-gated, retry shortly."
      );
      return [];
    }
    const body = (await res.json()) as { proof?: unknown };
    if (!Array.isArray(body.proof)) return [];
    return body.proof
      .filter((h): h is string => typeof h === "string")
      .map((hex) => {
        const out = new Uint8Array(32);
        for (let i = 0; i < 32; i++) {
          out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
        }
        return out;
      });
  } catch {
    return [];
  }
}

export interface BuyOpts {
  minTokensOut?: bigint;
  /** Execution preferences for THIS buy (priority fee, MEV). Omitted, the
   *  builder reads the global stores exactly as before. */
  execution?: TradeExecutionOverrides;
}

/** Optional slippage guard for `sell` — on-chain `min_sol_out`. */
export interface SellOpts {
  minSolOut?: bigint;
  /** Execution preferences for THIS sell (priority fee, MEV) — the mirror of
   *  BuyOpts.execution.
   *
   *  ⚠️ ADDED FOR QUICK SELL (2026-08-16). Without it the sell leg silently
   *  ignored the ⚡ panel and fell back to the global stores, so a bolt armed
   *  from a panel showing a 0.01 SOL priority fee would BUY with it and SELL
   *  without it. Omitted, the builder reads the global stores exactly as
   *  before, so every existing caller is unchanged. */
  execution?: TradeExecutionOverrides;
}

/* ── On-chain Config read (cached) ───────────────────────────── */
//
// The Config account holds platform_treasury (which buy/sell must pass
// — the program enforces the address) and trade_fee_bps (which the
// quotes need). It changes rarely, so a short module-level cache keeps
// trades at one extra read per minute instead of one per click.

const CONFIG_CACHE_TTL_MS = 60_000;
let configCache: { value: SigmaConfigSnapshot; fetchedAt: number } | null =
  null;

async function fetchSigmaConfig(
  connection: Connection
): Promise<SigmaConfigSnapshot | null> {
  if (configCache && Date.now() - configCache.fetchedAt < CONFIG_CACHE_TTL_MS) {
    return configCache.value;
  }
  const [configPda] = deriveSigmaConfig();
  const account = await connection.getAccountInfo(configPda, "confirmed");
  if (!account) return null;
  const decoded = decodeConfigAccount(account.data);
  if (decoded) configCache = { value: decoded, fetchedAt: Date.now() };
  return decoded;
}

/** Snipe-fee inputs for a buy quote (review 2026-11-01): whole seconds since
 *  the market opened, by the CLIENT clock (the program uses Clock at
 *  execution, so a later landing only lowers the fee), and whether `user` is
 *  the market's creator — the creator pays no snipe fee (curve.rs
 *  snipe_fee_bps_for). */
function buyQuoteOpts(
  market: Pick<SigmaMarketSnapshot, "creator" | "tradingStartsAt">,
  user: string | null | undefined
): BuyQuoteOptions {
  const elapsed = BigInt(Math.floor(Date.now() / 1000)) - market.tradingStartsAt;
  return {
    elapsedSeconds: elapsed < 0n ? 0n : elapsed,
    isCreator: !!user && user === market.creator,
  };
}

/** Treasury for buy/sell — read from the on-chain Config (the program
 *  constrains `treasury == config.platform_treasury`, so the env value
 *  can only ever be a stale copy of this). Throws when the Config
 *  account doesn't exist yet (program not initialized). */
async function requireTreasury(connection: Connection): Promise<PublicKey> {
  let config: SigmaConfigSnapshot | null;
  try {
    config = await fetchSigmaConfig(connection);
  } catch (e) {
    throw new TxError({
      message: `RPC unreachable reading launchpad config: ${(e as Error).message}`,
      code: "RPC_FAILED",
    });
  }
  if (!config) {
    throw new TxError({
      message:
        "Launchpad config account not found on-chain — the program isn't initialized on this cluster yet.",
      code: "CONFIG_NOT_FOUND",
    });
  }
  return new PublicKey(config.platformTreasury);
}

/**
 * The launch creator for `mint`, read from the Market account.
 *
 * WHY A CHAIN READ AND NOT A PROP. `buy`/`sell` now carry a `creator` account
 * that the program pins with `address = market.creator`, because the 0.50%
 * creator leg is paid to it. Sourcing that pubkey from anywhere but the market
 * itself would let a caller name a different wallet and — if the pin were ever
 * relaxed — redirect someone else's fees. Reading it from the same account the
 * constraint checks makes the two impossible to disagree.
 *
 * Throws rather than falling back, exactly like `requireTreasury`: a wrong
 * creator fails the tx on chain anyway, so failing early with a legible message
 * is strictly better than sending a doomed transaction.
 */
/** `readCreatorLegRoute`, with its two failures turned into refusals raised
 *  BEFORE the wallet prompt. A handed-over market's buy or sell is refused on
 *  chain without its handoff record and the config's fee vault
 *  (HandoffAccountsMissing, 6119); when this client cannot read whether the
 *  market is handed over (RPC error), or reads the flag without the record,
 *  it cannot build that trade — so it says so and sends nothing, rather than
 *  prompt for a signature on a transaction it already knows is a dead end. */
async function requireCreatorLegRoute(connection: Connection, mint: PublicKey): Promise<CreatorLegRoute> {
  try {
    return await readCreatorLegRoute(connection, mint);
  } catch (e) {
    if (e instanceof CreatorHandoffUnreadableError) {
      throw new TxError({ message: e.message, code: e.code });
    }
    throw new TxError({
      message:
        "Could not read where this launch's creator fees are paid (the network did not answer), so the trade was not built. " +
        "Nothing was sent — try again in a moment.",
      code: "CREATOR_LEG_UNREADABLE",
    });
  }
}

async function requireCreator(
  connection: Connection,
  mint: PublicKey
): Promise<PublicKey> {
  const [marketPda] = deriveSigmaMarket(mint);
  const account = await connection
    .getAccountInfo(marketPda, "confirmed")
    .catch((e: unknown) => {
      throw new TxError({
        message: `RPC unreachable reading market: ${(e as Error).message}`,
        code: "RPC_FAILED",
      });
    });
  if (!account) {
    throw new TxError({
      message: "Market account not found on-chain for this mint.",
      code: "MARKET_NOT_FOUND",
    });
  }
  // decodeMarketAccount returns null on a length/discriminator mismatch, which
  // is exactly what a Market written by the PRE-split program looks like to
  // this build: that layout is one u64 shorter (state.rs lp_fee_reserve). Fail
  // with a legible message rather than a null deref, because after the redeploy
  // this is the error an old market will produce.
  const decoded = decodeMarketAccount(account.data);
  if (!decoded) {
    throw new TxError({
      message:
        "Market account could not be decoded — it may predate the fee-split program upgrade.",
      code: "MARKET_DECODE_FAILED",
    });
  }
  return new PublicKey(decoded.creator);
}

/* ── Presale refund window (refund_presale's own gate) ───────── */

/** PRESALE_DEFAULT_DURATION_SECONDS (constants.rs) — the 30-day window a
 *  PresaleFixed market gets when its create stored no explicit duration. */
const PRESALE_DEFAULT_DURATION_SECONDS = 30n * 24n * 60n * 60n;

/** The presale's deadline (unix seconds), mirroring lib.rs `presale_deadline`:
 *  the i64 in whitelist_root[0..8] when non-zero, else trading_starts_at +
 *  the default duration. */
export function presaleDeadlineSec(market: SigmaMarketSnapshot): bigint {
  const b = market.whitelistRoot;
  let stored = 0n;
  if (b && b.length >= 8) {
    stored = Buffer.from(b.subarray(0, 8)).readBigInt64LE(0);
  }
  return stored !== 0n ? stored : market.tradingStartsAt + PRESALE_DEFAULT_DURATION_SECONDS;
}

/** True when refund_presale would accept: a PresaleFixed market still
 *  Active, past its deadline, under its target (PresaleNotRefundable
 *  otherwise). The contribution's own checks (amount > 0, unclaimed) are the
 *  caller's. */
export function presaleRefundOpen(market: SigmaMarketSnapshot, nowSec: bigint): boolean {
  return (
    market.launchMode === LAUNCH_MODE_PRESALE_FIXED &&
    market.status === "active" &&
    nowSec >= presaleDeadlineSec(market) &&
    market.totalContributed < market.fixedRaiseTarget
  );
}

/** One ["fee_vault", wallet] PDA's claimable balance. */
export interface FeeVaultBalance {
  venue: "launchpad" | "dex";
  address: string;
  /** Lamports above the vault's rent floor — what claim_fee_vault pays. */
  claimable: bigint;
}

/** `distributeCreatorFees`' result: the transaction, and what it MOVED — read
 *  off the confirmed transaction's own balance changes, never predicted. Null
 *  when the node did not serve the transaction back; the caller then reports
 *  only what the config reads. */
export interface FeeDistributionResult extends SigmaTxResult {
  outcome: DistributionOutcome | null;
}

/** `lockFeeShares`' result: the ONE transaction it sent, and whether that
 *  transaction also created the config (the market had none) or locked a
 *  config that already existed unlocked on chain. */
export interface FeeSharesLockResult extends SigmaTxResult {
  created: boolean;
}

/** Lamports as a short SOL figure for a refusal sentence. */
function solFigure(lamports: bigint): string {
  return (Number(lamports) / LAMPORTS_PER_SOL).toFixed(4);
}

/* ── Mint facts every transfer depends on ────────────────────── */

/**
 * The mint's owner program and whether it carries the paper-hands hook.
 * Read from the chain (cached per mint in hookAccounts.ts), never guessed:
 * the ATA address, the `token_program` slot and the hook accounts all follow
 * from it, and the wrong program fails the transaction with an Anchor error
 * that names an account rather than the cause.
 *
 * A mint that does not exist or is not a mint is a TxError — the trade would
 * fail on chain anyway. An RPC failure is a retryable TxError (RPC_FAILED),
 * NOT a guess: it used to fall back to legacy SPL Token with no hook, but
 * every launch since the fee-split pivot is a Gold-hooked Token-2022 mint, so
 * the guess built a transaction with the wrong token program, the wrong ATA
 * and no hook accounts, and the user signed into an Anchor error naming an
 * unrelated account. (The name is kept for its call sites.)
 */
export async function readMintInfoOrLegacy(
  connection: Connection,
  mint: PublicKey
): Promise<MintTransferInfo> {
  try {
    return await readMintTransferInfo(connection, mint);
  } catch (e) {
    if (e instanceof MintNotFoundError || e instanceof NotAMintError) {
      throw new TxError({ message: e.message, code: e.code });
    }
    throw new TxError({
      message: `RPC unreachable reading mint ${mint.toBase58()}: ${(e as Error).message}. Please retry.`,
      code: "RPC_FAILED",
    });
  }
}

/** A mint hooked by a program this client does not know cannot be moved
 *  from here: Token-2022 will CPI that program with accounts we cannot
 *  resolve, and the transfer fails inside it. Refuse before the wallet
 *  prompt and say so. The client knows TWO hooks: paper-hands (`hooked`,
 *  resolved off the validation account) and sigma-gold (derived locally in
 *  src/lib/gold/hookAccounts.ts, docs/TOKEN_CONTRACTS_SPEC.md §3); every
 *  trade path that passes here appends the matching list by the same
 *  predicate. `isGoldHookProgram` is false while the Gold program id is
 *  unconfigured, so a Gold mint on such a deployment is refused here rather
 *  than sent without its accounts. (A launch from the unmerged Bagwork
 *  branch would land here until its client ships; see spec §11.2.) */
export function requireKnownHook(info: MintTransferInfo, mint: PublicKey): void {
  if (info.hookProgram && !info.hooked && !isGoldHookProgram(info.hookProgram)) {
    throw new TxError({
      message:
        `Mint ${mint.toBase58()} carries a transfer hook (${info.hookProgram.toBase58()}) ` +
        `this client cannot serve, so its transfers are refused here.`,
      code: "FOREIGN_TRANSFER_HOOK",
    });
  }
}

/**
 * ── PAPER-HANDS PREPAY (spec §7.3) — the one implementation for every venue ──
 *
 * An outflow of a hooked mint from `user` (a curve sell, an AMM sell, a
 * liquidity deposit) is measured by the hook against the wallet's row. When
 * the wallet has claimed from the marketing allocation and this outflow
 * pushes the 24-hour window past the free 20% of that claim, the hook
 * refuses with PaperHandsTaxDue unless the excess was prepaid. Sigma's own
 * paths prepay in the SAME transaction: `pay_paper_hands_tax` grants the
 * allowance and moves ceil(33% × excess) to the founder, then the outflow
 * lands inside it. Returned as instructions to PREPEND plus the figures the
 * caller surfaces; a wallet that never claimed gets neither.
 *
 * Shared by useSigma.sell and useSigmaDex.swap/addLiquidity so the two
 * venues cannot drift — the panel shows one tax line for both, and it is only
 * true if both pay it.
 *
 * THE TAX LEAVES THE SAME ATA THE OUTFLOW DRAWS FROM, so the hold must cover
 * `amount + tax`. A "sell 100%" sized to the balance therefore cannot pay:
 * the tax transfer would pass and the sell would fail inside Token-2022 with
 * an unexplained InsufficientFunds (0x1) after the wallet prompt. Refused
 * here BY NAME, before the prompt, with the largest amount that does fit.
 * The amount is NOT shrunk silently: the caller fixed its slippage floor
 * from a quote of the original amount (a smaller fill trips SlippageExceeded
 * on chain), and changing what the user signed is not ours to do.
 */
export async function buildPaperHandsPrepay(
  connection: Connection,
  a: {
    mint: PublicKey;
    user: PublicKey;
    /** The user's ATA on `mint` — the tax's source and the outflow's. */
    userToken: PublicKey;
    /** Base units about to leave `userToken`. For a bounded outflow (an
     *  `add_liquidity` whose fill is ≤ max_token_in) pass the BOUND: an
     *  allowance that covers the bound covers the fill, and the unused part
     *  stays on the row for the window; quoting on a snapshot of the fill
     *  would under-prepay on adverse drift and be refused. */
    amount: bigint;
    tokenProgram: PublicKey;
    /** A SELL (the curve's, the AMM's): the P8 disclosure must have been
     *  acknowledged by a claimant before the first one is offered — refused
     *  by name (PAPER_HANDS_ACK_REQUIRED) when it has not. Off for a
     *  liquidity deposit, which the founder's sentence does not describe. */
    requireDisclosureAck?: boolean;
  }
): Promise<{ ixs: TransactionInstruction[]; paperHandsTax?: { excess: bigint; tax: bigint }; claimant: boolean }> {
  const quote = await quotePaperHandsTax({ connection, mint: a.mint, wallet: a.user, amount: a.amount });
  // The disclosure gate (docs/marketing-pivot-2026-10-11.md P8): a wallet that
  // claimed from this launch's allocation has a row, and its first sell from
  // this browser needs the founder's sentence acknowledged — whether or not
  // THIS sell is taxed (a claimant whose period ended still saw it land).
  if (
    a.requireDisclosureAck &&
    quote.claimant &&
    !hasAcknowledgedPaperHands(a.user.toBase58(), a.mint.toBase58())
  ) {
    // Ask first (the modal host in the app shell shows the P7 sentence and
    // records the answer, src/components/wallet/PaperHandsDisclosureAck.tsx);
    // refuse by name only when the holder declines or nothing can prompt.
    const acknowledged = await requestPaperHandsAck(a.user.toBase58(), a.mint.toBase58());
    if (!acknowledged) {
      throw new TxError({ code: "PAPER_HANDS_ACK_REQUIRED", message: PAPER_HANDS_ACK_REQUIRED_MESSAGE });
    }
  }
  if (!(quote.applies && quote.excess > 0n && quote.founder)) return { ixs: [], claimant: quote.claimant };
  let balance: bigint | null = null;
  try {
    balance = BigInt((await connection.getTokenAccountBalance(a.userToken, "confirmed")).value.amount);
  } catch {
    // Unreadable → let the chain decide, as before this check existed.
  }
  if (balance !== null && balance < a.amount + quote.tax) {
    const most = maxSellableWithTax(quote, balance);
    throw new TxError({
      code: "PAPER_HANDS_TAX_UNAFFORDABLE",
      message:
        `Moving ${a.amount} needs ${quote.tax} more for the paper-hands tax than this wallet holds ` +
        `(${balance}) — the tax is paid from the same balance. The most you can move now is ${most}.`,
    });
  }
  const ix = buildPayPaperHandsTaxInstruction({
    mint: a.mint,
    payer: a.user,
    founder: quote.founder,
    // The three-way destinations (O5): the team wallet's ATA when the launch
    // has a team share, the founder's ATA; the holders' leg is burned.
    split: quote.split,
    excess: quote.excess,
    payerToken: a.userToken,
    tokenProgram: a.tokenProgram,
  });
  return { ixs: [ix], paperHandsTax: { excess: quote.excess, tax: quote.tax }, claimant: true };
}

/** `Market.trading_starts_at` as the program stamped it, or null when the
 *  read failed — never a local derivation (see SigmaTxResult). */
async function readTradingStartsAt(
  connection: Connection,
  mint: PublicKey
): Promise<number | null> {
  const [marketPda] = deriveSigmaMarket(mint);
  return connection
    .getAccountInfo(marketPda, "confirmed")
    .then((acc) => {
      if (!acc) return null;
      const decoded = decodeMarketAccount(acc.data);
      return decoded ? Number(decoded.tradingStartsAt) : null;
    })
    .catch(() => null);
}

/** Arguments to `createSplitLaunch` — the two plain creators' inputs plus the
 *  split, the team wallet, the hour and the marketing campaign (pivot §6.7). */
export interface CreateSplitLaunchArgs {
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
  /** 32-byte root → PresaleWhitelist (PUMP_MAX only, as createPumpMax). A
   *  PUMP_MAX with no root is PresaleFixed, which the program admits only
   *  with holders 0 and no marketing (SplitPresaleFixedUnsupported). */
  whitelistRoot?: Uint8Array | null;
  /** Launch timer in SECONDS, 0..86_400. */
  delaySeconds?: number;
  /** First buy in SOL (FAIR_LAUNCH only), sent in the SAME transaction as the create (t35u); 0 to skip. */
  firstBuySol?: number;
  /** Whole bps summing to 50 (SPLIT_LEG_BPS_SOLANA). */
  split: LaunchSplitInput;
  /** The partner's base58 wallet — REQUIRED (and not the creator) when
   *  split.teamBps > 0, null otherwise. */
  teamWallet: string | null;
  /** 0..23 when holdersBps > 0; NO_GOLD_HOUR (255) otherwise. */
  hourUtc: number;
  /** The marketing bolt-on, or null for none. */
  marketing: MarketingInput | null;
  /** True when the market will be quoted in a pair asset (holders must be 0). */
  pairMarket?: boolean;
}

// The launch's compute-unit limits (create-only / marketing claim, and the
// atomic create + first buy) live in ./atomicLaunch beside the
// instruction list they size.

/** Compute units for a Zero Capital launch: the split create's work plus one
 *  more CPI (sigma_zerocap::record_grant), two more account inits (the grant
 *  row and its Token-2022 vault) and one more mint_to.
 *  MEASURED 2026-11-06 on localnet (tests/zerocap.ts, ZEROCAP_CREATE_CU —
 *  the launchpad's own "consumed N of" line, CPIs included): 132,813 and
 *  153,813 units on two runs of the same build, both with NO marketing
 *  bucket. The marketing branch (init_allocation + its vault + one more
 *  mint_to) was not in those runs, so this is not the smallest round figure
 *  over the measurement but the next one up — the priority fee scales with
 *  the limit, which is why it is not simply the marketing create's 600k. */
const ZEROCAP_LAUNCH_COMPUTE_UNITS = 300_000;

/** Compute units for a Big Red fire: two DEX swaps, an add_liquidity and up to
 *  five token transfers in one instruction, each hooked on a paper-hands mint.
 *  tests/big-red.ts fires under 400k and the hooked suite under 800k; the
 *  marketing launch's figure sits between them and is the house round number. */
const BIG_RED_FIRE_COMPUTE_UNITS = 600_000;

/** The least a fee sharing balance check ever allows for the network fee:
 *  one signature's base fee several times over. The figure actually used is
 *  `feeSharingNetworkFeeLamports` — this is only its floor. */
const FEE_SHARING_NETWORK_FEE_FLOOR_LAMPORTS = 50_000n;
/** The network's base fee for the one signature these transactions carry. */
const BASE_FEE_LAMPORTS_PER_SIGNATURE = 5_000n;

/** The execution plan a share-list transaction is sent with: the user's own
 *  priority fee, NO builder tip, preflight ON, one RPC submit — whatever the
 *  active trade preset says.
 *
 *  WHY NOT THE PRESET'S PLAN. A Sniper preset and MEV protection exist for
 *  TRADES: they add a System transfer to a block builder's tip account and,
 *  on Sniper, skip the simulation to save a round trip. Setting up and
 *  locking a share list is not a trade — there is no price to be front-run
 *  on and nothing to race — and it is the one transaction here that can
 *  never be undone, so it should be simulated before it is sent. The tip
 *  also costs 49 bytes the transaction does not have: measured 2026-11-15
 *  with seven distinct wallets (none the creator), the create and the lock
 *  are 1,184 bytes without a tip and 1,233 with one — one byte past the
 *  1,232-byte packet. Leaving the tip out is what makes seven wallets fit
 *  in every case the app can produce, with 48 bytes to spare:
 *
 *    wallets   create + lock, no tip   …with a tip   lock alone, no tip / tip
 *       1              781                 830              499 /  548
 *       2              848                 897              566 /  615
 *       3              915                 964              633 /  682
 *       4              983                1032              701 /  750
 *       5             1050                1099              768 /  817
 *       6             1117                1166              835 /  884
 *       7             1184                1233 (over)       902 /  951
 *
 *  (The worst case: no wallet in the list is the creator. A list that names
 *  the creator is 32 bytes smaller.) The transaction's size no longer
 *  depends on the preset at all. */
function shareListExecutionPlan(computeUnits: number | undefined) {
  return resolveSniperPlan({ ...getActivePreset(), sniper: false }, { mevProtection: false }, computeUnits);
}

/** What `sendInstructions` will make the payer spend to SEND `instructions`,
 *  beyond what the instructions themselves move: the base fee, the priority
 *  fee (the plan's compute-unit price × the limit the transaction requests)
 *  and the builder tip — resolved from the SAME plan the sender resolves.
 *  `standard` is the share list's plan above (no tip, the user's normal
 *  priority fee); otherwise the trade preset active right now, where the
 *  Ultra level, an exact fee, MEV protection (a 0.001 SOL tip) and a Sniper
 *  preset (a higher price AND a tip, sent without preflight, so a shortfall
 *  lands as a paid-for failure) all cost more than a fixed 50,000 lamports.
 *  Never below that floor. */
function feeSharingNetworkFeeLamports(instructions: TransactionInstruction[], standard = false): bigint {
  const units = requestedComputeUnitLimit(instructions);
  const plan = standard ? shareListExecutionPlan(units) : resolveSniperPlan(getActivePreset(), undefined, units);
  // No explicit limit ⇒ the plan priced against the sender's 200k assumption.
  const priority = BigInt(Math.ceil((plan.computeUnitPriceMicroLamports * (units ?? 200_000)) / 1_000_000));
  const fee = BASE_FEE_LAMPORTS_PER_SIGNATURE + priority + BigInt(Math.ceil(plan.tipLamports));
  return fee > FEE_SHARING_NETWORK_FEE_FLOOR_LAMPORTS ? fee : FEE_SHARING_NETWORK_FEE_FLOOR_LAMPORTS;
}

/** The refusal for a share-list transaction that would not fit one packet.
 *  Raised before the wallet prompts; nothing was sent. */
function shareListTooLargeError(wallets: number, bytes: number | null): TxError {
  return new TxError({
    message:
      `This list of ${wallets} ${wallets === 1 ? "wallet" : "wallets"} does not fit in one transaction` +
      (bytes === null ? "" : ` (${bytes} bytes; the network's limit is ${PACKET_DATA_SIZE_BYTES})`) +
      `. A share list is set up and locked in a single transaction of at most ${MAX_CONFIGURABLE_SHAREHOLDERS} wallets. ` +
      "Remove a wallet and try again. Nothing was sent.",
    code: "FEE_SHARING_TOO_LARGE",
  });
}

/* ── Hook ────────────────────────────────────────────────────── */

export interface UseSigmaApi {
  /** True only when the underlying wallet snapshot is ready AND a
   *  connected address is present AND the program env vars are
   *  configured. UI gates "Submit" on this. */
  ready: boolean;
  /** True when the sigma program ID + platform treasury env vars
   *  are both set to valid base58 pubkeys. When false, every
   *  mutating action throws NotConfiguredError immediately rather
   *  than building a tx against the System Program sentinel.
   *  Components use this to render a "launchpad not yet deployed
   *  in this environment" message instead of an interactive form. */
  configured: boolean;
  /** Names of the env keys that are missing or invalid. Empty when
   *  `configured` is true. Lets the UI render a "set these vars"
   *  helper without re-checking the program IDs itself. */
  missingEnvKeys: string[];
  /** The SIGMA wallet's address (or null when not ready): the creator of
   *  every launch, and the payer of everything that is not a trade. */
  walletAddress: string | null;
  /** The wallet trades are built for and signed by: the one picked in the
   *  wallet modal (another Privy wallet, or a linked Phantom / Backpack),
   *  else the Sigma wallet. buy, sell, quoteBuy, claimPresale,
   *  refundPresale and fetchContribution use it (lib/wallet/activeWallet.ts). */
  tradeWalletAddress: string | null;
  /** `ready`, for trading: the trading wallet is known and the Sigma wallet
   *  is loaded (SigmaWalletBridge, which signs for both, needs it). */
  tradeReady: boolean;
  /** Open the wallet modal (walletConnect.ts). Rejects unless a signer is
   *  published when it closes. Callers (e.g. FairLaunchCreateForm) invoke
   *  this before submit when ready is false. */
  connect: () => Promise<void>;

  /** Sigma Presale creation — create_launch(PresaleFixed). The mint
   *  Keypair must be the full keypair (not just the pubkey): the
   *  program requires the mint to co-sign account initialization. */
  /** Presale creation. Pass a 32-byte merkle root to create the launch as
   *  PresaleWhitelist (the program then enforces the allowlist in `buy`);
   *  omit it for a plain PresaleFixed raise. */
  createPumpMax: (
    mint: Keypair,
    whitelistRoot?: Uint8Array | null,
    /** Launch timer, in SECONDS, straight to the program. 0..86_400. */
    delaySeconds?: number
  ) => Promise<SigmaTxResult>;

  /** Fair Launch creation — create_launch(FairLaunch) + an optional
   *  atomic first buy appended to the same transaction. Pass `0` to
   *  skip the first buy. Mint Keypair co-signs (see createPumpMax).
   *
   *  ⚠️ A DELAY AND A FIRST BUY ARE MUTUALLY EXCLUSIVE, and the refusal is
   *  in `createLaunch` rather than here — the program's open gate covers
   *  every swap path, so the appended buy would revert and take the whole
   *  transaction, launch included, with it. */
  createFairLaunch: (
    mint: Keypair,
    firstBuySol: number,
    /** Launch timer, in SECONDS, straight to the program. 0..86_400. */
    delaySeconds?: number
  ) => Promise<SigmaTxResult>;

  /** THE create since the fee-split pivot — `create_launch_split_v3`, which
   *  creates the Token-2022 mint itself, carrying the composite sigma-gold
   *  transfer hook (every launch does, O1): the creator
   *  leg divided across team / dev / holders in whole bps summing to 50,
   *  locked; the team wallet when the team has a share; the Golden Hour when
   *  holders do; the marketing allocation (minted into its vault in the same
   *  transaction) when asked. The first buy rides the SAME transaction (t35u:
   *  create + buy, v0 against the shared lookup table), so `firstBuy`
   *  carries the create's signature. Refuses before the prompt with the pure rule's codes (SPLIT_SUM,
   *  SPLIT_TEAM_WALLET_REQUIRED, SPLIT_HOUR, SPLIT_HOLDERS_ON_PAIR,
   *  SPLIT_PRESALE_FIXED, MARKETING_BPS, MARKETING_WINDOW) and
   *  GOLD_NOT_DEPLOYED when the Gold program id is unconfigured. */
  createSplitLaunch: (mint: Keypair, args: CreateSplitLaunchArgs) => Promise<SigmaTxResult>;

  /** The Zero Capital create (docs/zero-capital-launch-2026-11-06.md §8) —
   *  `create_launch_zerocap`: the split create's transaction with the
   *  launchpad instruction swapped and four accounts added (the zerocap
   *  config, the grant row, its vault, the program). The program mints
   *  exactly 3% of curve + grant (30,927,835.05… tokens, one constant) on top of the
   *  curve's billion into a sigma-zerocap vault for the creator, who claims
   *  them once the curve's FDV has held the unlock stamped into the grant for
   *  the stamped window. NO opening buy, ever — `firstBuySol` is
   *  ignored and `firstBuy` is never present (the grant is the creator's
   *  stake; "no SOL up front" is the product). Same arguments and the same
   *  pre-prompt refusals as createSplitLaunch, plus ZEROCAP_NOT_CONFIGURED
   *  when the program id is unset on this cluster. */
  createZerocapLaunch: (mint: Keypair, args: CreateSplitLaunchArgs) => Promise<SigmaTxResult>;
  /** `sigma_zerocap::arm()` — the connected wallet (anyone; the creator in
   *  practice) starts the grant's hold while the curve's FDV is at or above
   *  the stamped unlock. Pays only the fee. `challenge()` is the crank's
   *  (scripts/sigma-indexer.ts), never the app's. Refused by the program
   *  with Locked / AlreadyArmed / AlreadyClaimed / MarketNotActive; the card
   *  offers the button only when the chain would accept. */
  armZerocap: (mint: PublicKey) => Promise<SigmaTxResult>;
  /** `sigma_zerocap::claim()` — the connected wallet, as the grant's creator,
   *  moves the whole vault to its ATA once the grant is liquid (the curve's
   *  FDV ≥ the stamped unlock now and the stamped window has elapsed since
   *  an un-challenged arm, or the market has graduated). Hooked: the Gold
   *  composite extras ride as remaining accounts, the marketing claim's
   *  shape. Refused by the program with Locked / NotArmed / WindowNotElapsed
   *  / AlreadyClaimed / NotCreator; the dashboard's Zero Capital card reads
   *  the grant, the market and the chain's clock first so the button states
   *  which before the prompt. */
  claimZerocap: (mint: PublicKey) => Promise<SigmaTxResult>;

  /** Buy on a live market (presale contribution OR fair-launch buy
   *  — same instruction, the program disambiguates on launch_mode).
   *  `opts.minTokensOut` reaches the chain as the min_tokens_out slippage
   *  guard. The program refuses 0 on a curve buy (MinTokensOutZero), so an
   *  absent/0n floor on a curve market is replaced by a fresh quote at the
   *  active preset's slippage (1n if the read fails); PresaleFixed ignores it. */
  buy: (mint: PublicKey, solIn: number, opts?: BuyOpts) => Promise<SigmaTxResult>;

  /** Sell raw token amount back to the curve. `opts.minSolOut`
   *  (default 0n) reaches the chain as the min_sol_out guard. */
  sell: (
    mint: PublicKey,
    tokensIn: bigint,
    opts?: SellOpts
  ) => Promise<SigmaTxResult>;

  /** PRESALE_FIXED: claim pro-rata tokens after the presale graduates. */
  claimPresale: (mint: PublicKey) => Promise<SigmaTxResult>;
  /** PRESALE_FIXED: take the connected wallet's contribution back after the
   *  deadline passed under target (`refund_presale`). Refused before the
   *  prompt when the window is not open or there is nothing to refund. */
  refundPresale: (mint: PublicKey) => Promise<SigmaTxResult>;

  /** The connected wallet's ["fee_vault", wallet] balances on BOTH venues —
   *  where every SOL-market creator / team leg is credited (review H-1/M-1):
   *  the launchpad id for curve trades, the DEX id for AMM swaps and Big Red's
   *  inner swaps. The DEX row is absent while the DEX id is unconfigured. */
  readFeeVaults: () => Promise<FeeVaultBalance[]>;
  /** `claim_fee_vault` on one venue: drains the wallet's vault to its rent
   *  floor. FEE_VAULT_EMPTY before the prompt when nothing is above it. */
  claimFeeVault: (venue: "launchpad" | "dex") => Promise<SigmaTxResult>;

  /* ── Fee sharing (sigma-fee-sharing) ────────────────────────────────── */

  /** The chain's view of one market's fee sharing: whether a config exists,
   *  whether its list is locked, the list, what a distribution would pay,
   *  and — when no config exists — every reason a create would be refused.
   *  No wallet needed. RPC_FAILED when the node cannot be reached. */
  readFeeSharing: (mint: PublicKey) => Promise<FeeSharingView>;
  /** Hand the market's WHOLE creator leg to a share list and lock that list
   *  — in ONE transaction, always. With no config on chain the transaction
   *  carries `create_fee_sharing_config` and `update_fee_shares_v2` together,
   *  so the creator signs once and a refused lock unwinds the handover with
   *  it; with a config that already exists unlocked (written by some other
   *  client) it carries the lock alone. `created` says which. There is no
   *  two-transaction path and no way to send the handover without its list.
   *
   *  THE LOCK CAN BE WRITTEN ONCE AND NEVER CHANGED. Everything is decided
   *  before the prompt: the list's rule (one to
   *  MAX_CONFIGURABLE_SHAREHOLDERS wallets — seven — the shares summing to
   *  the whole), every on-chain refusal of the create (FEE_SHARING_* codes),
   *  every shareholder wallet read, the balance the rent and the fee need,
   *  and the transaction's measured size (FEE_SHARING_TOO_LARGE — never a
   *  prompt for a transaction that cannot land). Sent with no builder tip
   *  and with preflight, whatever the trade preset (shareListExecutionPlan). */
  lockFeeShares: (mint: PublicKey, list: readonly ShareListInput[]) => Promise<FeeSharesLockResult>;
  /** `distribute_creator_fees_v2` — permissionless: sweep both venues into
   *  the config and pay every shareholder. The connected wallet pays the
   *  network fee only. Refused before the prompt when the call would pay
   *  nobody: FEE_SHARING_NOTHING_TO_DISTRIBUTE (nothing accrued, nothing
   *  held) or FEE_SHARING_NOTHING_PAYABLE (no shareholder wallet can receive
   *  its amount right now). `outcome` is what the confirmed transaction
   *  actually paid. */
  distributeCreatorFees: (mint: PublicKey) => Promise<FeeDistributionResult>;

  /* ── The marketing bolt-on (pivot §6.2) ─────────────────────────────── */

  /** `claim_marketing_v2(points, proof)` — the connected wallet claims its
   *  entitlement from the launch's allocation; the first claim creates its
   *  ["mclaim"] row and its paper-hands row (rent from the claimant). v2
   *  carries the allocation's gate and the wallet's member account (v1 is
   *  retired on chain). The leaderboard's Claim button goes through
   *  src/lib/marketing/client/claim.ts, which pre-flights every gate; this
   *  is the hook-shaped twin. */
  claimMarketing: (mint: PublicKey, args: { points: bigint; proof: Uint8Array[] }) => Promise<SigmaTxResult>;
  /** `set_marketing_mode(expected_version, mode)` — the founder flips the
   *  allocation between Open and Whitelist (2026-10-17). Compare-and-swap:
   *  `expectedVersion` is the gate version the dashboard displayed. Refused
   *  before the prompt, by name, for a curated allocation (GATE_CURATED), a
   *  wallet that is not the founder (NOT_FOUNDER), a settled one (SETTLED), a
   *  closed window (WINDOW_CLOSED), a stale version (GATE_STALE) and an empty
   *  whitelist (WHITELIST_EMPTY). */
  setMarketingMode: (
    mint: PublicKey,
    args: { expectedVersion: number; mode: MarketingGateModeName }
  ) => Promise<SigmaTxResult>;
  /** `set_marketing_member` for each entry — the founder writes the list,
   *  MEMBER_WRITES_PER_TX per transaction, ONE SIGNATURE PER CHUNK, in order.
   *  Refused before the first prompt like setMarketingMode (curated, founder,
   *  settled, window) plus a duplicate wallet or the founder's own
   *  (MEMBER_INVALID). A chunk that fails stops the run and the error says
   *  how many entries had already landed (`written` on the TxError's
   *  message); the dashboard re-reads the chain and resumes. */
  setMarketingMembers: (
    mint: PublicKey,
    entries: { wallet: string; status: MarketingMemberStatusName }[]
  ) => Promise<{ signatures: string[]; written: number; mint: string }>;
  /** `publish_curated_snapshot` — the founder publishes its own slices
   *  (bps of supply); the tree is built HERE, in the browser, from the slices
   *  handed in (snapshotTree.ts). Every refusal planCuratedPublish names is
   *  raised before the prompt, including a slice cut below what its wallet
   *  already claimed. The publish carries the total_claimed the plan read
   *  (a compare-and-swap); a claim landing while the prompt is open is
   *  refused on chain and surfaces as CURATED_CLAIMS_MOVED, re-planned. */
  publishCuratedSnapshot: (mint: PublicKey, slices: MarketingSlice[]) => Promise<SigmaTxResult>;
  /** `settle_marketing()` — permissionless: BURNS the vault's remainder once
   *  the window closed unmet or the grace after a met window ran out. */
  settleMarketing: (mint: PublicKey) => Promise<SigmaTxResult>;
  /** `pay_paper_hands_tax(excess)` — buy an allowance above the free 20%
   *  explicitly; the sell paths do this on their own in the same transaction.
   *  The tax leaves three ways by the launch's split (O5). */
  payPaperHandsTax: (mint: PublicKey, excess: bigint) => Promise<SigmaTxResult>;
  /** `publish_marketing_snapshot` — the marketing authority's; the server's
   *  poll publishes with its key, this is the wallet-signed twin. */
  publishMarketingSnapshot: (
    mint: PublicKey,
    args: { root: Uint8Array; totalPoints: bigint; participantCount: number }
  ) => Promise<SigmaTxResult>;


  /** Estimated tokens out (raw, bigint) for a buy of `solIn` SOL at
   *  current reserves — exact mirror of the on-chain curve math
   *  including the trade fee. Only meaningful for curve modes. */
  quoteBuy: (mint: PublicKey, solIn: number) => Promise<bigint>;

  /** Estimated SOL out (lamports, bigint, net of fee) for a sell. */
  quoteSell: (mint: PublicKey, tokensIn: bigint) => Promise<bigint>;
  /** Config + wallet SOL balance for the Create modal's first-buy preview
   *  (src/lib/launchpad/firstBuy.ts). Nulls when unreadable. */
  readFirstBuyContext: () => Promise<{
    config: SigmaConfigSnapshot | null;
    balanceLamports: bigint | null;
  }>;

  /** Read the current Market account state (full decode). Returns
   *  null if the account doesn't exist yet. */
  fetchMarket: (mint: PublicKey) => Promise<SigmaMarketSnapshot | null>;

  /** Read the connected wallet's presale Contribution for `mint`.
   *  Null when there's no wallet, no market, or no contribution. */
  fetchContribution: (
    mint: PublicKey
  ) => Promise<SigmaContributionSnapshot | null>;

  /* ── Big Red (docs/TOKEN_CONTRACTS_SPEC.md §1.3 / §6.4) ─────────────── */

  /** `configure_big_red` — creator-signed. Enable/disable, set the split
   *  (BIG_RED_BUYBACK_BPS_MIN..MAX when enabling) and the AUTO trigger in
   *  LAMPORTS of pool reserves (0 = MANUAL only). The launch pipeline sends
   *  this as the second transaction when the creator armed Big Red; the
   *  dashboard sends it to arm later, change the split or disable before a
   *  reclaim. Big Red redirects the DEV share only (O3): on a split market
   *  with dev 0 bps enabling is refused BEFORE the prompt with
   *  BIG_RED_NOTHING_TO_REDIRECT (the program's 6067); on a LEGACY Gold
   *  market with GOLD_MARKET (its GoldMarket). Once the AUTO latch has fired
   *  the program accepts only `targetSol = 0n`; a non-zero target is refused
   *  BEFORE the prompt with BIG_RED_AUTO_ALREADY_FIRED. */
  configureBigRed: (
    mint: PublicKey,
    args: { enabled: boolean; buybackBps: number; targetSol: bigint }
  ) => Promise<SigmaTxResult>;

  /** `top_up_big_red` — permissionless refuel of the pot. `amount` is
   *  lamports on a SOL market, pair-asset base units on a quote market (the
   *  denomination is read from the chain, never assumed). */
  topUpBigRed: (mint: PublicKey, amount: bigint) => Promise<SigmaTxResult>;

  /** `execute_big_red` — the connected wallet cranks. MANUAL requires the
   *  creator (or the config authority); AUTO is permissionless once the
   *  trigger is met. Refuses BEFORE the prompt with BIG_RED_NOT_FIREABLE,
   *  naming the program's gate, when planBigRedFire says the fire would be
   *  refused. Hook accounts for BOTH rows are appended on a hooked mint. */
  executeBigRed: (mint: PublicKey) => Promise<SigmaTxResult>;

  /** `reclaim_big_red` — creator-signed. Returns the pot (and any token / LP
   *  residue the vault holds) while Big Red is disabled or the market has no
   *  live pool; refuses with BIG_RED_NOT_RECLAIMABLE otherwise. */
  reclaimBigRed: (mint: PublicKey) => Promise<SigmaTxResult>;

  /** The chain's view of a launch's Big Red, with the fire plan. The dashboard
   *  reads it through /api/launchpad/[mint]/bigred (one shared decoder); the
   *  hook exposes the same read for surfaces that already hold a wallet. */
  readBigRed: (mint: PublicKey) => Promise<BigRedChainView>;
}

// The view itself is decoded by programs.ts (readBigRedChainView) so the
// route, the keeper and this hook share one reader; re-exported for callers
// that import the hook's types.
export type { BigRedChainView } from "./programs";

// The blocker sentences live beside the plan in programs.ts (the keeper is
// Node and reads them too); re-exported for the dashboard panel.
export { describeBigRedBlocker } from "./programs";

export function useSigma(): UseSigmaApi {
  const wallet = useSigmaWallet();
  // TRADES (buy, sell, a presale's contribute / claim / refund) are built for
  // the wallet picked in the wallet modal; everything else, launches first,
  // stays on `wallet` (founder, 2026-12-11: "Perps and launches stay on the
  // Sigma wallet"). See lib/wallet/activeWallet.ts.
  const { address: tradeAddress } = useTradingSolanaAddress(wallet.address);

  // One connection per hook instance, memoized. RPC comes from the centralized
  // solanaConfig (devnet-defaulting, env-overridable). `confirmed` matches the
  // rest of the codebase.
  const connection = useMemo(
    () => new Connection(SOLANA_RPC_URL, "confirmed"),
    []
  );

  /** Send a transaction with the given instructions. Wraps the
   *  signing + send + confirm cycle so each mutating action stays
   *  one-liner-style. `extraSigners` partial-sign before the wallet
   *  (e.g. the fresh mint Keypair on create_launch — the program
   *  requires the mint as a signer). */
  const sendInstructions = useCallback(
    async (
      instructions: TransactionInstruction[],
      payerAddress: string,
      extraSigners: Keypair[] = [],
      execution?: TradeExecutionOverrides,
      /** t35u: send as a VERSION-0 transaction that loads global accounts
       *  from these lookup tables (the shared SIGMA table). Omitted ⇒ the
       *  legacy transaction, byte-for-byte as before. Either way the size is
       *  checked BEFORE the wallet prompt (TX_TOO_LARGE). */
      versioned?: { lookupTables: AddressLookupTableAccount[] },
      /** "standard": ignore the trade preset's Sniper / MEV routing for this
       *  one transaction — no builder tip, preflight on, one RPC submit, the
       *  user's normal priority fee (shareListExecutionPlan). For a
       *  transaction that is not a trade. Omitted ⇒ exactly as before. */
      routing?: "standard"
    ): Promise<string> => {
      // Grab a fresh blockhash inside the same call so we don't
      // cache a stale one across user retries.
      let blockhash: { blockhash: string; lastValidBlockHeight: number };
      try {
        blockhash = await connection.getLatestBlockhash("confirmed");
      } catch (e) {
        throw new TxError({
          message: `RPC unreachable: ${(e as Error).message}`,
          code: "RPC_FAILED",
        });
      }
      const tx = new Transaction({
        feePayer: new PublicKey(payerAddress),
        recentBlockhash: blockhash.blockhash,
      });
      // Resolve the execution plan from the active trade preset. A normal
      // (non-sniper) preset yields the EXACT previous behaviour; a Sniper
      // preset returns an aggressive plan — elevated compute-unit price, a
      // builder tip, skip-preflight, retries, and multi-builder routing.
      // `execution` lets the calling surface pin the fee / MEV preference for
      // this one trade (the live room's bolt passes the ⚡ panel's values);
      // undefined keeps the global-store behaviour byte-for-byte.
      // Spread the SOL budget over the limit this transaction actually
      // requests (price × limit is what the network charges): the atomic
      // launch asks for 450k (900k before 2026-11-06), and pricing it against
      // the 200k assumption made a 900k launch pay 4.5× the budget. No explicit limit ⇒ the 200k
      // assumption, exactly as before.
      const plan =
        routing === "standard"
          ? shareListExecutionPlan(requestedComputeUnitLimit(instructions))
          : resolveSniperPlan(getActivePreset(), execution, requestedComputeUnitLimit(instructions));
      // The compute-unit price, then — Sniper / MEV — a Jito tip transfer so
      // the bundle is prioritized by the block engine (no tip on a standard
      // trade). Built in ./atomicLaunch so the byte-budget gate measures it.
      const budgetIxs = executionBudgetInstructions(
        new PublicKey(payerAddress),
        plan,
        () => new PublicKey(pickJitoTipAccount())
      );
      tx.add(...budgetIxs, ...instructions);

      // The packet limit, checked before anything is signed: a transaction
      // past 1,232 bytes can never land, and the wallet prompt would be a lie.
      const allIxs = [...budgetIxs, ...instructions];
      const size = wireSize(new PublicKey(payerAddress), allIxs, versioned?.lookupTables ?? null);
      if (size > PACKET_DATA_SIZE_BYTES) {
        throw new TxError({
          message: `Transaction too large: ${size} bytes > ${PACKET_DATA_SIZE_BYTES} (${versioned ? "v0 with lookup table" : "legacy"})`,
          code: "TX_TOO_LARGE",
        });
      }

      const signer = readWindowSigner();
      if (!signer) {
        throw new NoWalletError("Sigma wallet not ready to sign");
      }
      let raw: Uint8Array;
      if (versioned) {
        // ── VERSION 0 (t35u) ── one message, compiled against the lookup
        // tables; signers and program ids stay static (web3.js enforces it).
        const message = new TransactionMessage({
          payerKey: new PublicKey(payerAddress),
          recentBlockhash: blockhash.blockhash,
          instructions: allIxs,
        }).compileToV0Message(versioned.lookupTables);
        const vtx = new VersionedTransaction(message);
        if (extraSigners.length > 0) vtx.sign(extraSigners);
        if (!signer.signVersionedTransaction) {
          throw new TxError({
            message:
              "This wallet cannot sign a version-0 transaction, which the one-transaction launch needs. " +
              "Use the Sigma embedded wallet or a wallet that supports versioned transactions.",
            code: "V0_UNSUPPORTED_WALLET",
          });
        }
        const built = message.serialize();
        let signedV: VersionedTransaction;
        try {
          signedV = await signer.signVersionedTransaction(vtx);
        } catch (e) {
          throw new TxError({
            message: `Wallet refused to sign: ${(e as Error).message}`,
            code: "SIGN_REJECTED",
          });
        }
        // The wallet must sign OUR message: a wallet that rewrote it (added
        // an instruction, swapped the blockhash) would invalidate the mint
        // keypair's signature, and re-signing a message we did not build is
        // not something we do.
        const got = signedV.message.serialize();
        if (got.length !== built.length || got.some((b, i) => b !== built[i])) {
          throw new TxError({
            message: "The wallet changed the transaction before signing it; refusing to send.",
            code: "SIGN_REJECTED",
          });
        }
        // Re-apply the co-signers (idempotent: same message, same bytes) in
        // case the wallet returned a copy without them.
        if (extraSigners.length > 0) signedV.sign(extraSigners);
        raw = signedV.serialize();
      } else {
        // Partial-sign with any required co-signers BEFORE the wallet
        // signs — the wallet's signature must be applied last so it
        // covers the final message.
        if (extraSigners.length > 0) {
          tx.partialSign(...extraSigners);
        }

      // Hand the unsigned tx to whatever wallet object is currently
      // mounted. We use `window.__sigmaWalletSigner__` as a tiny
      // bridge that's set by <SigmaWalletBridge /> (mounted at the
      // app root). This is the only way to thread Privy's wallet
      // object through a callback that doesn't itself call hooks.
      // See sigma-wallet-bridge.tsx for the bridge component.
        let signed: Transaction;
        try {
          signed = await signer.signTransaction(tx);
        } catch (e) {
          throw new TxError({
            message: `Wallet refused to sign: ${(e as Error).message}`,
            code: "SIGN_REJECTED",
          });
        }
        raw = signed.serialize();
      }

      // Send. A standard trade is a single RPC submit. A Sniper trade
      // fans the signed tx out across builders/relays (Jito + bloXroute style)
      // and rebroadcasts so whichever route lands first wins.
      let signature: string;
      try {
        signature = await submitRawTransaction(connection, raw, plan);
      } catch (e) {
        // The message stays as it was (other code regexes on it); the logs
        // and the raising program ride alongside for describeTxError.
        const logs = logsFromSendError(e);
        throw new TxError({
          message: `Send failed: ${(e as Error).message}`,
          code: "SEND_FAILED",
          logs,
          programError: parseProgramErrorFromLogs(logs),
        });
      }

      // Confirm — we use the new strategy form so we don't get the
      // deprecation warning. Bounded by `lastValidBlockHeight` so the
      // confirm aborts cleanly if the network dropped our tx.
      try {
        const conf = await connection.confirmTransaction(
          {
            signature,
            blockhash: blockhash.blockhash,
            lastValidBlockHeight: blockhash.lastValidBlockHeight,
          },
          "confirmed"
        );
        if (conf.value.err) {
          // A skip-preflight send was never simulated, so the error here is
          // the bare `{"InstructionError":[i,{"Custom":n}]}` — fetch the
          // landed transaction's logs to name the program (best effort).
          const logs = await fetchFailedTxLogs(connection, signature);
          throw new TxError({
            message: `Tx errored on-chain: ${JSON.stringify(conf.value.err)}`,
            code: "TX_ERROR",
            signature,
            logs: logs ?? undefined,
            programError: parseProgramErrorFromLogs(logs),
          });
        }
      } catch (e) {
        if (e instanceof TxError) throw e;
        throw new TxError({
          message: `Confirm failed: ${(e as Error).message}`,
          code: "CONFIRM_FAILED",
          signature,
        });
      }

      return signature;
    },
    [connection]
  );

  /** Idempotent ATA creation for the user's token account on `mint`.
   *  Returns the ATA address plus the create instruction when the
   *  account doesn't exist yet (empty array when it already does —
   *  the idempotent variant would also no-op on-chain, but skipping
   *  it saves compute on the common path). */
  const ensureUserTokenAccount = useCallback(
    async (
      mint: PublicKey,
      user: PublicKey,
      opts: {
        assumeMissing?: boolean;
        /** The program that owns `mint`. The ATA ADDRESS depends on it, so a
         *  Token-2022 mint derived with the legacy default gets an address
         *  that is not its ATA — no throw, just the wrong pubkey. Defaults to
         *  legacy so every existing caller is unchanged. */
        tokenProgram?: PublicKey;
      } = {}
    ): Promise<{ userToken: PublicKey; setupIxs: TransactionInstruction[] }> => {
      const tokenProgram = opts.tokenProgram ?? LEGACY_TOKEN_PROGRAM_ID;
      const userToken = getAssociatedTokenAddressSync(mint, user, false, tokenProgram);
      let exists = false;
      if (!opts.assumeMissing) {
        try {
          exists =
            (await connection.getAccountInfo(userToken, "confirmed")) !== null;
        } catch {
          // RPC hiccup — fall through and include the idempotent
          // create; it's a no-op when the account already exists.
          exists = false;
        }
      }
      return {
        userToken,
        setupIxs: exists
          ? []
          : [
              createAssociatedTokenAccountIdempotentInstruction(
                user,
                userToken,
                user,
                mint,
                tokenProgram
              ),
            ],
      };
    },
    [connection]
  );

  /* ── Mutating actions ───────────────────────────────────── */
  //
  // Every mutating action runs the same two-step gate:
  //   1. `requireConfigured()` — throws NotConfiguredError if the
  //      program env vars aren't set (SIGMA_PROGRAM_ID +
  //      PLATFORM_TREASURY both resolve to PublicKey.default).
  //      Catches the case where a deploy is half-finished.
  //   2. Wallet check — throws NoWalletError if no connected
  //      address is available.
  // The UI separately gates the CTA on `configured + ready` so most
  // users never hit either throw — these are belt-and-suspenders for
  // the case where state changes mid-click.

  function requireConfigured(): void {
    if (!isSigmaConfigured()) {
      throw new NotConfiguredError(missingProgramEnvKeys());
    }
  }

  /** Shared create_launch path. Mint Keypair PARTIAL-SIGNS the tx —
   *  the program initializes the mint account, which requires its
   *  signature (mirrors scripts/launchpad-e2e.ts `.signers([mintKp])`).
   *  Whitelist launches (PresaleWhitelist + real merkle root) are a
   *  follow-up — both UI modes today create with a zeroed root. */
  const createLaunch = useCallback(
    async (
      mintKeypair: Keypair,
      mode: number,
      firstBuySol: number,
      /** 32-byte merkle root. Required for PresaleWhitelist; ignored by the
       *  program for every other mode (lib.rs:174-179 stores zeros unless the
       *  mode is PresaleWhitelist). */
      whitelistRoot: Uint8Array = ZERO_WHITELIST_ROOT,
      /** `delay_seconds` — the creator's launch timer, in SECONDS, going to
       *  the PROGRAM. Defaults to 0 (open immediately) so a caller that has
       *  no timer to offer reads naturally; the builder itself takes it as a
       *  required argument so no call site can forget it silently. */
      delaySeconds = 0
    ): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const creator = new PublicKey(wallet.address);
      const mint = mintKeypair.publicKey;
      // Optional atomic first buy (fair launch only) — appended to the
      // same tx. The mint is brand-new, so the creator's ATA can't
      // exist yet; create it unconditionally.
      const lamports = BigInt(Math.round(firstBuySol * LAMPORTS_PER_SOL));
      // ⚠️ REFUSED BEFORE IT IS SIGNED, NOT AFTER IT REVERTS.
      // `buy` gates on `Clock >= market.trading_starts_at` (lib.rs), and that
      // gate binds the creator like everyone else on THIS legacy path: its
      // create is create_launch, not create_launch_split_v3, and the program's
      // one pre-open exception (the creator's buy bundled immediately after a
      // v3 create — is_bundled_creator_first_buy) does not apply to it. The
      // first buy shares create_launch's transaction, so the gate would take
      // the launch down with it; refusing here tells the creator why. The
      // split launch (createSplitLaunch) allows the combination.
      if (delaySeconds > 0 && lamports > 0n) {
        throw new TxError({
          message:
            "A launch timer and an atomic first buy cannot be combined: the " +
            "market is closed until the timer ends, so the first buy would " +
            "revert and cancel the launch with it. Set one or the other.",
          code: "DELAY_WITH_FIRST_BUY",
        });
      }
      const instructions: TransactionInstruction[] = [
        buildCreateLaunchInstruction({
          mint,
          creator,
          mode,
          whitelistRoot,
          delaySeconds,
        }),
      ];
      if (lamports > 0n) {
        const treasury = await requireTreasury(connection);
        // min_tokens_out = 0 is refused on chain (MinTokensOutZero). The curve
        // is brand-new and the creator pays no snipe fee, so the fill is fully
        // determined by Config: quote it exactly and allow one base unit.
        // (requireTreasury just read and cached the Config.)
        const cfg = await fetchSigmaConfig(connection);
        if (!cfg) {
          throw new TxError({
            message: "Launchpad config unavailable; cannot price the first buy.",
            code: "CONFIG_MISSING",
          });
        }
        const firstBuyMin = atomicFirstBuyMinOut(cfg, lamports);
        const { userToken, setupIxs } = await ensureUserTokenAccount(
          mint,
          creator,
          { assumeMissing: true }
        );
        instructions.push(
          ...setupIxs,
          buildBuyInstruction({
            mint,
            user: creator,
            userToken,
            treasury,
            // No chain read here, deliberately: this buy is in the SAME
            // transaction as create_launch, so the Market account does not exist
            // yet to read from. `create_launch` sets `market.creator` to this
            // same signer (lib.rs:160), so the pin is satisfied by construction.
            creator,
            solIn: lamports,
            minTokensOut: firstBuyMin,
            proof: [],
          })
        );
      }
      const signature = await sendInstructions(instructions, wallet.address, [
        mintKeypair,
      ]);
      // ── THE OPEN TIME, READ BACK RATHER THAN RE-DERIVED ──
      // `Date.now() + delaySeconds * 1000` is a second authority on a question
      // the program has already answered, and the two drift by however long
      // this transaction sat unconfirmed. Read the field the program stamped.
      //
      // A failure here is `null`, never a guess: the launch itself has already
      // succeeded, so throwing would tell the creator their coin failed when it
      // is live. The consumer treats null as "unknown" and must not substitute
      // a local derivation — that substitution IS the hole this closes.
      const [marketPda] = deriveSigmaMarket(mint);
      const tradingStartsAt = await connection
        .getAccountInfo(marketPda, "confirmed")
        .then((acc) => {
          if (!acc) return null;
          const decoded = decodeMarketAccount(acc.data);
          return decoded ? Number(decoded.tradingStartsAt) : null;
        })
        .catch(() => null);
      return { signature, mint: mint.toBase58(), tradingStartsAt };
    },
    // readQuoteInputs is DELIBERATELY not listed, and cannot be: it is declared
    // below this callback, so naming it in the deps ARRAY — which is evaluated
    // during render, unlike the closure body — is a genuine TDZ error (tsc
    // catches it). Referencing it inside the body is fine: buy() is only ever
    // invoked from a user action, long after the component body has run.
    //
    // Omitting it is also correct rather than merely tolerable: readQuoteInputs
    // is a useCallback over [connection, fetchMarket], and fetchMarket is one
    // over [connection] — so it changes identity exactly when 
    // does, which is already in this list. buy() cannot hold a stale reader.
    [wallet.address, sendInstructions, ensureUserTokenAccount, connection]
  );

  // WHITELIST WIRED (founder 2026-08-30). This used to hardcode
  // LAUNCH_MODE_PRESALE_FIXED with a zeroed root, so the creator-facing
  // "Whitelist-Only Bonding Curve" could never select the on-chain variant
  // that enforces it — LAUNCH_MODE_PRESALE_WHITELIST had zero call sites in
  // the entire repo.
  //
  // The enforcement was already deployed: `buy` verifies a merkle proof
  // against Market.whitelist_root whenever launch_mode == PresaleWhitelist
  // (lib.rs:255-262), and create_launch stores that root (lib.rs:174-179).
  // src/lib/launchpad/whitelist.ts:11-18 asserted the opposite — that the
  // program has no allowlist check and would "need" the exact mechanism it
  // already has — and audit findings.ts:249,375 closed the gap as unfixable
  // in TypeScript on that false premise. It was always fixable in TypeScript;
  // this is the fix.
  //
  // Verified against the deployed bytecode: the ProgramData at 3oh7… hashes to
  // 0e1028c3f3d2c9f8, matching the HEAD build recorded in DEPLOY_DEVNET.md.
  const createPumpMax = useCallback(
    (
      mint: Keypair,
      whitelistRoot?: Uint8Array | null,
      delaySeconds = 0
    ): Promise<SigmaTxResult> =>
      whitelistRoot
        ? createLaunch(
            mint,
            LAUNCH_MODE_PRESALE_WHITELIST,
            0,
            whitelistRoot,
            delaySeconds
          )
        : createLaunch(
            mint,
            LAUNCH_MODE_PRESALE_FIXED,
            0,
            ZERO_WHITELIST_ROOT,
            delaySeconds
          ),
    [createLaunch]
  );

  const createFairLaunch = useCallback(
    (
      mint: Keypair,
      firstBuySol: number,
      delaySeconds = 0
    ): Promise<SigmaTxResult> =>
      createLaunch(
        mint,
        LAUNCH_MODE_FAIR_LAUNCH,
        firstBuySol,
        ZERO_WHITELIST_ROOT,
        delaySeconds
      ),
    [createLaunch]
  );

  /** THE create since the fee-split pivot (docs/fee-split-pivot-2026-10-11.md
   *  §6.2, §6.7). Since t35u it is ONE transaction including the creator's
   *  first buy, pump.fun's create_v2 + ATA + buy with the ATA folded into buy:
   *
   *    ComputeBudget · create_launch_split_v3   ← program creates the hooked mint; mint signs
   *    · buy                                    ← program creates the creator's ATA (idempotent)
   *
   *  sent as a version-0 transaction against the shared SIGMA lookup table
   *  (lib/solana/sharedAlt.ts). With the Gold hook kept, the client-side mint
   *  setup (createAccount, initializeTransferHook, initializeMint2) and the
   *  global keys were what pushed this past 1,232 bytes; v3 moves the setup
   *  into the program and the table holds the global keys. No second
   *  transaction is ever sent: without the table a launch goes legacy when
   *  it fits and is refused (ATOMIC_NEEDS_SHARED_ALT) when it does not. The
   *  input rule (validateLaunchSplit) runs here AND in the builder, so a
   *  refusal lands before the prompt with a sentence. A launch timer WITH a
   *  first buy is allowed (founder 2026-11-06): the program admits the
   *  creator's buy bundled immediately after the delayed create, and refuses
   *  every other buy until the open (buildAtomicLaunchInstructions). */
  const createSplitLaunch = useCallback(
    async (mintKeypair: Keypair, args: CreateSplitLaunchArgs): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      // The Gold program id is an account of the launch instruction and the
      // seed of its PDAs; the builder refuses too, but naming the env key
      // here is what the create form shows.
      if (!isGoldProgramConfigured()) {
        throw new TxError({
          message:
            "The sigma-gold program is not deployed on this cluster " +
            "(NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID), so a launch cannot be created — every launch wears its hook.",
          code: "GOLD_NOT_DEPLOYED",
        });
      }
      const creator = new PublicKey(wallet.address);
      const mint = mintKeypair.publicKey;
      const delaySeconds = args.delaySeconds ?? 0;
      const lamports = BigInt(Math.round((args.firstBuySol ?? 0) * LAMPORTS_PER_SOL));
      // A delay with a first buy is NOT refused here any more: the bundled
      // creator buy is the one buy the program admits before the open. Only
      // the legacy create path (createLaunch, above) still refuses it — that
      // create is not create_launch_split_v3, so the program has no exception
      // for it.
      // Refused BEFORE the create is signed, because the buy shares the
      // create's transaction and a refused buy reverts the whole launch:
      // below MIN_BUY_LAMPORTS the program answers
      // TradeTooSmall, and a pair (quote-asset) market refuses the lamport
      // `buy` this path sends (QuoteMarketUseV2) — its first buy is buy_v2 in
      // the pair asset, which this flow does not build.
      if (lamports > 0n && lamports < FIRST_BUY_MIN_LAMPORTS) {
        throw new TxError({
          message: "The smallest first buy is 0.001 SOL.",
          code: "FIRST_BUY_TOO_SMALL",
        });
      }
      if (lamports > 0n && args.pairMarket) {
        throw new TxError({
          message:
            "A first buy in SOL isn't available on a pair market. Skip it and buy after the launch.",
          code: "FIRST_BUY_ON_PAIR_MARKET",
        });
      }
      const whitelistRoot = args.whitelistRoot ?? null;
      const mode =
        args.kind === "FAIR_LAUNCH"
          ? LAUNCH_MODE_FAIR_LAUNCH
          : whitelistRoot
            ? LAUNCH_MODE_PRESALE_WHITELIST
            : LAUNCH_MODE_PRESALE_FIXED;
      let teamWallet: PublicKey | null = null;
      if (args.teamWallet) {
        try {
          teamWallet = new PublicKey(args.teamWallet);
        } catch {
          throw new TxError({
            message: `"${args.teamWallet}" is not a valid Solana address.`,
            code: "SPLIT_TEAM_WALLET_REQUIRED",
          });
        }
      }
      const marketing = args.marketing && args.marketing.bps > 0 ? args.marketing : null;
      // The ONE input rule, before a grinded mint's rent or a signature is
      // spent; the builder runs it again, and the program a third time.
      const refusal = validateLaunchSplit({
        chain: "solana",
        split: args.split,
        teamWallet: teamWallet ? teamWallet.toBase58() : null,
        creatorWallet: creator.toBase58(),
        hourUtc: args.hourUtc,
        pairMarket: !!args.pairMarket,
        presaleFixed: mode === LAUNCH_MODE_PRESALE_FIXED,
        // As given: a curated request with bps 0 is MARKETING_MODE, not "off".
        marketing: args.marketing,
      });
      if (refusal) throw new TxError({ message: refusal.message, code: refusal.code });
      // ── ONE TRANSACTION (t35u, pump.fun's create_v2 + ATA + buy shape) ──
      //   ComputeBudget limit (+ price, + Sniper tip — added by sendInstructions)
      //   create_launch_split_v3   ← the PROGRAM creates the hooked mint; mint signs
      //   [buy, when there is a first buy — it creates the creator's ATA itself]
      // sent as a version-0 transaction against the shared SIGMA lookup table.
      // The create and the creator's opening buy land in the same block or
      // not at all: there is no second transaction for a sniper to beat.
      const treasury = await requireTreasury(connection);
      let firstBuy: { lamports: bigint; minTokensOut: bigint } | null = null;
      if (lamports > 0n) {
        // The fill is fully determined by Config (fresh curve, elapsed 0,
        // creator → no snipe fee), so min_tokens_out is computed locally —
        // there is no market to read back mid-transaction. Exact quote minus
        // one base unit, never 0 (MinTokensOutZero); a buy past what the
        // fresh curve holds is clamped by the program exactly as any buy.
        let cfg: Awaited<ReturnType<typeof fetchSigmaConfig>>;
        try {
          cfg = await fetchSigmaConfig(connection);
        } catch (e) {
          throw new TxError({ message: `RPC unreachable reading config: ${(e as Error).message}`, code: "RPC_FAILED" });
        }
        if (!cfg) {
          throw new TxError({ message: "Launchpad config not found on this cluster.", code: "CONFIG_NOT_FOUND" });
        }
        firstBuy = { lamports, minTokensOut: atomicFirstBuyMinOut(cfg, lamports) };
      }
      // ComputeBudget limit · create_launch_split_v3 · [buy]
      // — the one builder the byte-budget gate measures
      // (scripts/verify-launch-tx-budget.ts).
      const instructions = buildAtomicLaunchInstructions({
        create: {
          mint,
          creator,
          mode,
          whitelistRoot: whitelistRoot ?? ZERO_WHITELIST_ROOT,
          delaySeconds,
          hourUtc: args.split.holdersBps > 0 ? args.hourUtc : NO_GOLD_HOUR,
          teamWallet,
          teamBps: args.split.teamBps,
          devBps: args.split.devBps,
          holdersBps: args.split.holdersBps,
          marketingBps: marketing ? marketing.bps : 0,
          marketingWindowSeconds: marketing ? marketing.windowSeconds : 0,
          marketingMode: marketing ? marketing.mode : undefined,
          pairMarket: !!args.pairMarket,
        },
        treasury,
        firstBuy,
      });

      // The shared lookup table. Without it: a LEGACY transaction when that
      // still fits (create-only always does; some small first-buy variants
      // do), otherwise REFUSE — never split the buy into a second
      // transaction, which is exactly the sniper gap this path closes.
      const alt = await loadSharedAlt(connection, treasury);
      let signature: string;
      try {
        signature = alt.table
          ? await sendInstructions(instructions, wallet.address, [mintKeypair], undefined, { lookupTables: [alt.table] })
          : await sendInstructions(instructions, wallet.address, [mintKeypair]);
      } catch (e) {
        if (!alt.table && e instanceof TxError && e.code === "TX_TOO_LARGE") {
          throw new TxError({
            message:
              `The one-transaction launch with a first buy needs the shared SIGMA lookup table (${alt.reason}); ` +
              "without it this launch is too large for one transaction. Launch without a first buy, or configure the table.",
            code: "ATOMIC_NEEDS_SHARED_ALT",
          });
        }
        throw e;
      }
      if (!alt.table) {
        // eslint-disable-next-line no-console
        console.warn(`[sigma] launch sent as a legacy transaction: ${alt.reason}`);
      }
      const tradingStartsAt = await readTradingStartsAt(connection, mint);
      return {
        signature,
        mint: mint.toBase58(),
        tradingStartsAt,
        // Same transaction: the first buy's signature IS the create's.
        ...(lamports > 0n ? { firstBuy: { signature } } : {}),
      };
    },
    [wallet.address, sendInstructions, connection]
  );

  /** The Zero Capital create — docs/zero-capital-launch-2026-11-06.md §5.1 as
   *  finalized by §8: ONE legacy transaction, the mint keypair partial-signing —
   *  compute budget · createAccount(mint) · initializeTransferHook(sigma-gold,
   *  authority None) · initializeMint2(market PDA as authority) ·
   *  create_launch_zerocap(the eleven split arguments) with the four Zero
   *  Capital accounts and the quote lock appended. The v2 (client-initialized
   *  mint) shape, NOT v3's program-created mint: measured at 1,160 B / 22 keys
   *  with no bucket and 1,224 B / 24 keys at the 20% bucket (§9, §10), so it
   *  needs neither the shared lookup table nor a v0 transaction.
   *
   *  ⚠️ NO FIRST BUY, BY DESIGN. `args.firstBuySol` is ignored and the
   *  pipeline forces it to 0: the product is "no SOL up front — the creator
   *  is paid in tokens", so there is nothing to append and no second
   *  transaction. (Not a packet-size dodge like the split create's: even if
   *  a buy fit, this create would not carry one.) The result therefore never
   *  carries `firstBuy`. The input prelude is createSplitLaunch's, line for
   *  line, so a Zero Capital launch is refused for exactly the reasons a
   *  split launch is. */
  const createZerocapLaunch = useCallback(
    async (mintKeypair: Keypair, args: CreateSplitLaunchArgs): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      // Refused BEFORE the Gold gate and the rent read: on a cluster without
      // the program the card is greyed, so reaching this is a stale page or a
      // hand-built call, and the sentence names the env key either way.
      if (!isZerocapProgramConfigured()) {
        throw new TxError({ message: ZEROCAP_NOT_CONFIGURED_MESSAGE, code: ZEROCAP_NOT_CONFIGURED_CODE });
      }
      if (!isGoldProgramConfigured()) {
        throw new TxError({
          message:
            "The sigma-gold program is not deployed on this cluster " +
            "(NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID), so a launch cannot be created — every launch wears its hook.",
          code: "GOLD_NOT_DEPLOYED",
        });
      }
      const creator = new PublicKey(wallet.address);
      const mint = mintKeypair.publicKey;
      const delaySeconds = args.delaySeconds ?? 0;
      const whitelistRoot = args.whitelistRoot ?? null;
      const mode =
        args.kind === "FAIR_LAUNCH"
          ? LAUNCH_MODE_FAIR_LAUNCH
          : whitelistRoot
            ? LAUNCH_MODE_PRESALE_WHITELIST
            : LAUNCH_MODE_PRESALE_FIXED;
      let teamWallet: PublicKey | null = null;
      if (args.teamWallet) {
        try {
          teamWallet = new PublicKey(args.teamWallet);
        } catch {
          throw new TxError({
            message: `"${args.teamWallet}" is not a valid Solana address.`,
            code: "SPLIT_TEAM_WALLET_REQUIRED",
          });
        }
      }
      const marketing = args.marketing && args.marketing.bps > 0 ? args.marketing : null;
      // The ONE input rule, before a grinded mint's rent or a signature is
      // spent; the builder runs it again, and the program a third time.
      const refusal = validateLaunchSplit({
        chain: "solana",
        split: args.split,
        teamWallet: teamWallet ? teamWallet.toBase58() : null,
        creatorWallet: creator.toBase58(),
        hourUtc: args.hourUtc,
        pairMarket: !!args.pairMarket,
        presaleFixed: mode === LAUNCH_MODE_PRESALE_FIXED,
        // As given: a curated request with bps 0 is MARKETING_MODE, not "off".
        marketing: args.marketing,
      });
      if (refusal) throw new TxError({ message: refusal.message, code: refusal.code });
      // The three mint instructions the v2 shape trusts the client to send
      // (the program re-checks the result: fresh, 6 decimals, authority = the
      // market PDA, exactly one extension — TransferHook → sigma_gold, authority None).
      const [market] = deriveSigmaMarket(mint);
      const space = getMintLen([ExtensionType.TransferHook]);
      let rent: number;
      try {
        rent = await connection.getMinimumBalanceForRentExemption(space, "confirmed");
      } catch (e) {
        throw new TxError({
          message: `RPC unreachable reading rent: ${(e as Error).message}`,
          code: "RPC_FAILED",
        });
      }
      const instructions: TransactionInstruction[] = [
        // Measured 149–181k CU (docs §9/§10): the record_grant CPI, two or
        // three mint-tos and the Gold CPI are past the 200k default.
        ComputeBudgetProgram.setComputeUnitLimit({ units: ZEROCAP_LAUNCH_COMPUTE_UNITS }),
        SystemProgram.createAccount({
          fromPubkey: creator,
          newAccountPubkey: mint,
          space,
          lamports: rent,
          programId: TOKEN_2022_PROGRAM_ID,
        }),
        // Authority None (PublicKey.default): nobody can ever repoint the hook.
        createInitializeTransferHookInstruction(mint, PublicKey.default, goldProgramId(), TOKEN_2022_PROGRAM_ID),
        createInitializeMint2Instruction(mint, LAUNCH_TOKEN_DECIMALS, market, null, TOKEN_2022_PROGRAM_ID),
        buildCreateLaunchZerocapInstruction({
          mint,
          creator,
          mode,
          whitelistRoot: whitelistRoot ?? ZERO_WHITELIST_ROOT,
          delaySeconds,
          hourUtc: args.split.holdersBps > 0 ? args.hourUtc : NO_GOLD_HOUR,
          teamWallet,
          teamBps: args.split.teamBps,
          devBps: args.split.devBps,
          holdersBps: args.split.holdersBps,
          marketingBps: marketing ? marketing.bps : 0,
          marketingWindowSeconds: marketing ? marketing.windowSeconds : 0,
          // Zero Capital is always the v2 shape and reads the same mode field.
          marketingMode: marketing ? marketing.mode : undefined,
          pairMarket: !!args.pairMarket,
        }),
      ];
      const signature = await sendInstructions(instructions, wallet.address, [mintKeypair]);
      const tradingStartsAt = await readTradingStartsAt(connection, mint);
      return { signature, mint: mint.toBase58(), tradingStartsAt };
    },
    [wallet.address, sendInstructions, connection]
  );

  /** The hold's arm — see UseSigmaApi.armZerocap. Four read-mostly accounts
   *  and no CPI: the default compute budget is plenty, so no limit is set. */
  const armZerocap = useCallback(
    async (mint: PublicKey): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      if (!isZerocapProgramConfigured()) {
        throw new TxError({ message: ZEROCAP_NOT_CONFIGURED_MESSAGE, code: ZEROCAP_NOT_CONFIGURED_CODE });
      }
      const caller = new PublicKey(wallet.address);
      const signature = await sendInstructions([buildZerocapArmInstruction({ caller, mint })], wallet.address);
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions]
  );

  /** The grant's claim — see UseSigmaApi.claimZerocap. The compute figure is
   *  the marketing claim's: one hooked transfer_checked plus an ATA init. */
  const claimZerocap = useCallback(
    async (mint: PublicKey): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      if (!isZerocapProgramConfigured()) {
        throw new TxError({ message: ZEROCAP_NOT_CONFIGURED_MESSAGE, code: ZEROCAP_NOT_CONFIGURED_CODE });
      }
      const creator = new PublicKey(wallet.address);
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      requireKnownHook(mintInfo, mint);
      const ix = buildZerocapClaimInstruction({ mint, creator });
      // vault → creator ATA: source owner the GRANT PDA (no holder row, no
      // paper-hands row — the hook tolerates both absent), destination the
      // creator.
      appendZerocapClaimHookAccounts(ix, mint, creator);
      const signature = await sendInstructions(
        [ComputeBudgetProgram.setComputeUnitLimit({ units: MARKETING_LAUNCH_COMPUTE_UNITS }), ix],
        wallet.address
      );
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, connection]
  );

  const buy = useCallback(
    async (
      mint: PublicKey,
      solIn: number,
      opts: BuyOpts = {}
    ): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!tradeAddress) throw new NoWalletError();
      const user = new PublicKey(tradeAddress);
      let lamports = BigInt(Math.round(solIn * LAMPORTS_PER_SOL));
      // min_tokens_out = 0 is refused on chain for curve buys (MinTokensOutZero,
      // review 2026-11-01). A curve caller that names no floor gets a fresh
      // slippage-guarded quote below; PresaleFixed ignores the field.
      let minTokensOut = opts.minTokensOut ?? 0n;

      // ── DO NOT SEND MORE SOL THAN THE CURVE CAN STILL FILL ──
      // Defense in depth. An older buy() clamped tokens_out to the remaining
      // supply without reducing the SOL leg (a 5 SOL graduating order once
      // took a 0.1067 SOL fill and was charged all 5). The program now prices
      // through curve::quote_buy with partial-fill re-pricing and devnet runs
      // that build, so the chain already refunds the unfilled leg; this cap
      // just keeps the app from asking for SOL the curve cannot use.
      try {
        // readQuoteInputs is the file's own market+fee reader (used by quoteBuy
        // just below) — reuse it rather than re-deriving either value here.
        const { market, feeBps } = await readQuoteInputs(mint);
        // ── THE CAP IS A CURVE CAP. A FIXED-RAISE PRESALE IS NOT ON THE CURVE.
        // lib.rs:195-229 handles LaunchMode::PresaleFixed and RETURNS before
        // any curve code: it applies its own correct cap (sol_in.min(remaining)
        // against fixed_raise_target) and touches only total_contributed and
        // real_sol_reserves. virtual_sol, virtual_token and real_token_reserves
        // therefore keep their create-time values for the market's whole life,
        // so maxUsefulSolIn returns a CONSTANT here — 86_124_983_848 lamports
        // (86.124983848 SOL) for the shipped constants (INIT_VIRTUAL_SOL 30
        // SOL, INIT_VIRTUAL_TOKEN 1.073B, CURVE_TOKENS 793.1M, fee 130bps).
        // Applying it silently truncated every larger contribution: a 100 SOL
        // contribution was sent as 86.12 and the rest was never charged, while
        // the program itself would have accepted the whole amount.
        //
        // GUARD ON launchMode, NOT launchType. LaunchMode has THREE variants
        // (state.rs:5-12) — FairLaunch=0, PresaleFixed=1, PresaleWhitelist=2 —
        // and marketDecode collapses them to two ("fair_launch" when the byte
        // is 0, otherwise "pump_max"). PresaleWhitelist is a real bonding-curve
        // launch, just merkle-gated (its gate is at lib.rs:233, AFTER the
        // PresaleFixed return), so it consumes curve reserves and still needs
        // this cap. Skipping on launchType !== "fair_launch" would have turned
        // the overcharge back on for it.
        const LAUNCH_MODE_PRESALE_FIXED = 1;
        if (market.launchMode !== LAUNCH_MODE_PRESALE_FIXED) {
          const cap = maxUsefulSolIn(market, feeBps);
          if (cap !== null && cap < lamports) {
            console.warn(
              `[sigma/buy] capping ${lamports} -> ${cap} lamports: the curve has ` +
                `only ${market.realTokenReserves} tokens left and the deployed ` +
                `program would keep the difference.`
            );
            lamports = cap;
          }
          if (minTokensOut <= 0n) {
            minTokensOut = applySlippage(
              quoteBuyTokensOut(market, lamports, feeBps, buyQuoteOpts(market, tradeAddress)),
              getActivePreset().slippagePct
            );
          }
        }
      } catch {
        // A failed read must not block a buy — the cap is a mitigation for a
        // bug in one branch, not a precondition for trading.
      }

      const [treasury, marketCreator, referralWallet, split, creatorLeg] = await Promise.all([
        requireTreasury(connection),
        requireCreator(connection, mint),
        // The LEGACY referral partner (spec §1.6), cached per market in
        // programs.ts — one read on the first trade of a market and free
        // afterwards. Null on every split market (the pipeline never sends
        // set_launch_referral any more) and on most legacy ones.
        readLaunchReferral(connection, mint),
        // The fee split (pivot §6.2), the same cached per-market read. Present
        // → `launchSplitKeys` rides as remaining accounts (the record, the
        // team wallet, the Gold config + vault) and the program routes three
        // cuts by ratio; absent → a legacy market, traded exactly as before.
        // A split market sent without them is REFUSED (TeamWalletMissing /
        // GoldAccountsMissing), so it is never left to chance here.
        readLaunchSplit(connection, mint),
        // Big Red ON/OFF for this market (2026-11-07). The builder encodes the
        // optional `big_red_vault` slot from this flag; sent as None on an
        // enabled market the program refuses the trade (BigRedVaultMissing),
        // which is exactly what every app buy and sell on a Big Red market
        // did before this read existed. Fresh each trade — the creator can
        // flip it with configure_big_red.
        //
        // The SAME read answers the fee-sharing question (the handed-over
        // flag lives in BigRedState, and the handoff record comes back in the
        // same round trip): a handed-over market pays its whole creator leg
        // to the sharing config and is refused without the record and that
        // config's fee vault on the wire (HandoffAccountsMissing, 6119).
        requireCreatorLegRoute(connection, mint),
      ]);
      // Which program owns the mint decides the ATA address and the
      // token_program slot; whether it is hooked decides the extra accounts.
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      requireKnownHook(mintInfo, mint);
      const { userToken, setupIxs } = await ensureUserTokenAccount(mint, user, {
        tokenProgram: mintInfo.tokenProgram,
      });
      const ix = buildBuyInstruction({
        mint,
        user,
        userToken,
        treasury,
        creator: marketCreator,
        solIn: lamports,
        // Never 0 on the wire: a PresaleFixed contribution ignores it, and a
        // curve buy whose quote read failed above gets the smallest legal floor.
        minTokensOut: minTokensOut > 0n ? minTokensOut : 1n,
        tokenProgram: mintInfo.tokenProgram,
        // WHITELIST PROOF (founder 2026-08-30). A FairLaunch or PresaleFixed
        // market takes an empty proof; a PresaleWhitelist market REJECTS one
        // (lib.rs:255-262 verifies against Market.whitelist_root), so now that
        // the create path can actually select that mode, the buy path must be
        // able to prove membership or every gated buy fails NotWhitelisted.
        //
        // Fetched rather than derived: the membership set lives server-side.
        // A failure here yields an empty proof, which is exactly right — an
        // ungated market ignores it, and a gated one refuses on chain rather
        // than on our say-so.
        proof: await fetchWhitelistProof(mint.toBase58(), user.toBase58()),
        // Appended as remaining accounts when the launch named a partner; the
        // builder sends both or neither (spec §1.6).
        referralWallet,
        // The split's keys, after the referral pair (pivot §6.2).
        split,
        // The Big Red vault rides iff the creator enabled it (see the read).
        bigRedEnabled: creatorLeg.bigRedEnabled,
        // The handoff record and the sharing config's fee vault ride iff the
        // market was handed over (same read).
        handoff: creatorLeg.handoff,
      });
      // A buy moves tokens vault_token → user_token, signed by the vault
      // authority PDA — that PDA is the source OWNER the hook keys its row
      // on (it has none, so the hook passes), and the accounts must still be
      // present for Token-2022 to invoke it at all.
      if (mintInfo.hooked) {
        await appendHookAccounts(
          connection,
          ix,
          mint,
          deriveSigmaVault(mint)[0],
          userToken,
          deriveSigmaVaultAuthority(mint)[0]
        );
      } else if (isGoldHookProgram(mintInfo.hookProgram)) {
        // The composite hook wants its config, vault, the two OWNERS' holder
        // rows and the source owner's paper-hands row — derived locally, so
        // no RPC and no ATA that must already exist. The launchpad reads the
        // Gold vault out of these same accounts to route the holders cut
        // (find_gold_route); the config and vault launchSplitKeys already
        // named are merged, never doubled. Owners, not token accounts: the
        // vault authority PDA → the buyer. A buy is an INFLOW to the buyer,
        // so no paper-hands quote applies.
        appendGoldHookAccounts(ix, mint, deriveSigmaVaultAuthority(mint)[0], user);
      }
      const signature = await sendInstructions(
        [...setupIxs, ix],
        tradeAddress,
        [],
        opts.execution
      );
      return { signature, mint: mint.toBase58() };
    },
    [tradeAddress, sendInstructions, ensureUserTokenAccount, connection]
  );

  const sell = useCallback(
    async (
      mint: PublicKey,
      tokensIn: bigint,
      opts: SellOpts = {}
    ): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!tradeAddress) throw new NoWalletError();
      const user = new PublicKey(tradeAddress);
      const [treasury, marketCreator, referralWallet, split, creatorLeg] = await Promise.all([
        requireTreasury(connection),
        requireCreator(connection, mint),
        // See `buy` — the same cached per-market read, so a sell pays the
        // partner on exactly the markets a buy does.
        readLaunchReferral(connection, mint),
        // See `buy` — on a split market the holders cut is waived back to the
        // seller inside the hour, and the team wallet is paid; both need the
        // keys on the wire.
        readLaunchSplit(connection, mint),
        // See `buy` — the sell path has the same optional vault slot and the
        // same BigRedVaultMissing refusal without it, and the same handoff
        // accounts on a handed-over market.
        requireCreatorLegRoute(connection, mint),
      ]);
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      requireKnownHook(mintInfo, mint);
      const userToken = getAssociatedTokenAddressSync(mint, user, false, mintInfo.tokenProgram);
      const ix = buildSellInstruction({
        mint,
        user,
        userToken,
        treasury,
        creator: marketCreator,
        tokensIn,
        minSolOut: opts.minSolOut ?? 0n,
        tokenProgram: mintInfo.tokenProgram,
        referralWallet,
        split,
        bigRedEnabled: creatorLeg.bigRedEnabled,
        handoff: creatorLeg.handoff,
      });
      const instructions: TransactionInstruction[] = [];
      let paperHandsTax: SigmaTxResult["paperHandsTax"];
      if (mintInfo.hooked) {
        // ── PAPER-HANDS PREPAY (spec §7.3) — see buildPaperHandsPrepay ──
        // A sell is an outflow from the seller, so the hook measures it; the
        // shared helper quotes, refuses an unaffordable sell-all by name, and
        // hands back `pay_paper_hands_tax` to go BEFORE the sell. The tax
        // comes out of the seller's balance ON TOP of `tokensIn`, and the
        // result carries the figures for the caller to show. A wallet that
        // never claimed gets no quote and no extra instruction.
        const prepay = await buildPaperHandsPrepay(connection, {
          mint,
          user,
          userToken,
          amount: tokensIn,
          tokenProgram: mintInfo.tokenProgram,
          requireDisclosureAck: true,
        });
        instructions.push(...prepay.ixs);
        paperHandsTax = prepay.paperHandsTax;
        // The sell itself: user_token → vault_token, owner = the seller.
        await appendHookAccounts(connection, ix, mint, userToken, deriveSigmaVault(mint)[0], user);
      } else if (isGoldHookProgram(mintInfo.hookProgram)) {
        // ── THE COMPOSITE HOOK (pivot §6.3) ──
        // Gold's tracking AND the paper-hands rule run in one `execute`, so a
        // sell by a claimant is measured here too: the same prepay as above
        // (one helper, one rule) goes BEFORE the sell, and the P8 disclosure
        // gate refuses a claimant's first sell by name until acknowledged. A
        // wallet that never claimed gets no quote and no extra instruction.
        const prepay = await buildPaperHandsPrepay(connection, {
          mint,
          user,
          userToken,
          amount: tokensIn,
          tokenProgram: mintInfo.tokenProgram,
          requireDisclosureAck: true,
        });
        instructions.push(...prepay.ixs);
        paperHandsTax = prepay.paperHandsTax;
        // user_token → vault_token: the seller → the vault authority PDA.
        appendGoldHookAccounts(ix, mint, user, deriveSigmaVaultAuthority(mint)[0]);
      }
      instructions.push(ix);
      const signature = await sendInstructions(
        instructions,
        tradeAddress,
        [],
        opts.execution
      );
      return {
        signature,
        mint: mint.toBase58(),
        ...(paperHandsTax ? { paperHandsTax } : {}),
      };
    },
    [tradeAddress, sendInstructions, connection]
  );

  const claimPresale = useCallback(
    async (mint: PublicKey): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!tradeAddress) throw new NoWalletError();
      const user = new PublicKey(tradeAddress);
      // Presale contributors paid SOL only — their token ATA usually
      // doesn't exist yet when they come to claim.
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      requireKnownHook(mintInfo, mint);
      const { userToken, setupIxs } = await ensureUserTokenAccount(mint, user, {
        tokenProgram: mintInfo.tokenProgram,
      });
      const ix = buildClaimPresaleInstruction({
        mint,
        user,
        userToken,
        tokenProgram: mintInfo.tokenProgram,
      });
      // vault_token → user_token, signed by the vault authority: same shape
      // as a buy, same hook accounts.
      if (mintInfo.hooked) {
        await appendHookAccounts(
          connection,
          ix,
          mint,
          deriveSigmaVault(mint)[0],
          userToken,
          deriveSigmaVaultAuthority(mint)[0]
        );
      } else if (isGoldHookProgram(mintInfo.hookProgram)) {
        // Gold: the vault authority PDA → the claimant, as a Gold buy.
        appendGoldHookAccounts(ix, mint, deriveSigmaVaultAuthority(mint)[0], user);
      }
      const signature = await sendInstructions(
        [...setupIxs, ix],
        tradeAddress
      );
      return { signature, mint: mint.toBase58() };
    },
    [tradeAddress, sendInstructions, ensureUserTokenAccount, connection]
  );

  const refundPresale = useCallback(
    async (mint: PublicKey): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!tradeAddress) throw new NoWalletError();
      const user = new PublicKey(tradeAddress);
      const [marketPda] = deriveSigmaMarket(mint);
      const [contributionPda] = deriveSigmaContribution(marketPda, user);
      let accts: (AccountInfo<Buffer> | null)[];
      try {
        accts = await connection.getMultipleAccountsInfo([marketPda, contributionPda], "confirmed");
      } catch (e) {
        throw new TxError({ message: `RPC unreachable: ${(e as Error).message}`, code: "RPC_FAILED" });
      }
      const [marketAcct, contributionAcct] = accts;
      const market = marketAcct ? decodeMarketAccount(marketAcct.data) : null;
      if (!market) {
        throw new TxError({ message: `No on-chain market for mint ${mint.toBase58()}.`, code: "MARKET_NOT_FOUND" });
      }
      const contribution = contributionAcct ? decodeContributionAccount(contributionAcct.data) : null;
      if (!contribution || contribution.amount <= 0n || contribution.claimed) {
        throw new TxError({ message: "This wallet has no contribution to refund on this presale.", code: "NOTHING_TO_REFUND" });
      }
      if (!presaleRefundOpen(market, BigInt(Math.floor(Date.now() / 1000)))) {
        throw new TxError({
          message:
            "Refunds open only after the presale's deadline passes without reaching its target.",
          code: "PRESALE_NOT_REFUNDABLE",
        });
      }
      const ix = buildRefundPresaleInstruction({ mint, user });
      const signature = await sendInstructions([ix], tradeAddress);
      return { signature, mint: mint.toBase58() };
    },
    [tradeAddress, sendInstructions, connection]
  );

  /* ── Fee vaults (review H-1/M-1) ─────────────────────────── */
  //
  // Every SOL-market creator, team and legacy-referral leg is credited to a
  // ["fee_vault", recipient] PDA — one under the launchpad id (curve trades),
  // one under the DEX id (AMM swaps, Big Red's inner swaps) — never straight
  // to the wallet. claim_fee_vault is the only way out.

  const readFeeVaults = useCallback(async (): Promise<FeeVaultBalance[]> => {
    if (!wallet.address) return [];
    const owner = new PublicKey(wallet.address);
    const venues: { venue: FeeVaultBalance["venue"]; programId: PublicKey }[] = [];
    if (isSigmaConfigured()) venues.push({ venue: "launchpad", programId: SIGMA_PROGRAM_ID });
    if (isDexConfigured()) venues.push({ venue: "dex", programId: DEX_PROGRAM_ID });
    if (venues.length === 0) return [];
    const addresses = venues.map((v) => deriveFeeVault(owner, v.programId)[0]);
    let infos: (AccountInfo<Buffer> | null)[];
    let rentFloor: number;
    try {
      [infos, rentFloor] = await Promise.all([
        connection.getMultipleAccountsInfo(addresses, "confirmed"),
        connection.getMinimumBalanceForRentExemption(0),
      ]);
    } catch (e) {
      throw new TxError({ message: `RPC unreachable: ${(e as Error).message}`, code: "RPC_FAILED" });
    }
    return venues.map((v, i) => {
      const lamports = BigInt(infos[i]?.lamports ?? 0);
      const floor = BigInt(rentFloor);
      return {
        venue: v.venue,
        address: addresses[i]!.toBase58(),
        claimable: lamports > floor ? lamports - floor : 0n,
      };
    });
  }, [connection, wallet.address]);

  const claimFeeVault = useCallback(
    async (venue: "launchpad" | "dex"): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      if (venue === "dex" && !isDexConfigured()) {
        throw new TxError({
          message: "The Sigma DEX is not configured in this environment (NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID).",
          code: "DEX_NOT_CONFIGURED",
        });
      }
      const row = (await readFeeVaults()).find((v) => v.venue === venue);
      if (!row || row.claimable <= 0n) {
        throw new TxError({ message: "Nothing to claim — this fee vault holds only its rent floor.", code: "FEE_VAULT_EMPTY" });
      }
      const ix = buildClaimFeeVaultInstruction({
        recipient: new PublicKey(wallet.address),
        programId: venue === "dex" ? DEX_PROGRAM_ID : SIGMA_PROGRAM_ID,
      });
      const signature = await sendInstructions([ix], wallet.address);
      // Not a launch: `mint` carries the vault drained, for the caller's notice.
      return { signature, mint: row.address };
    },
    [wallet.address, sendInstructions, readFeeVaults]
  );

  /* ── Fee sharing ────────────────────────────────────────── */
  //
  // A creator hands a market's WHOLE creator leg (the team, dev and holders
  // cuts together) to a sharing config, then writes its share list ONCE —
  // that write is the lock. Three rules shape every action below:
  //
  //   • NOTHING IS PAID FOR A DEAD END. readFeeSharingView reads the config,
  //     the market, BigRedState, the split, the QuoteConfig probe, both venue
  //     vaults and the program account in one batch, and every refusal the
  //     programs would raise after a signature is raised here before it.
  //   • ONE TRANSACTION, ONE PROMPT. Each action sends exactly one
  //     transaction — the handover and its list go out together, never as
  //     two steps. SIGN_REJECTED propagates as it is — no retry, no second
  //     prompt, no fallback path.
  //   • THE CALLER PAYS. The connected wallet is the fee payer and, on a
  //     create, the rent payer; nobody is asked to fund another's account.

  const readFeeSharing = useCallback(
    async (mint: PublicKey): Promise<FeeSharingView> => {
      try {
        return await readFeeSharingView(connection, mint);
      } catch (e) {
        throw new TxError({ message: `RPC unreachable: ${(e as Error).message}`, code: "RPC_FAILED" });
      }
    },
    [connection]
  );

  /** The create's refusals for `owner`, in the order the chain would raise
   *  them, then the rent the create moves — and what SENDING it costs under
   *  the active preset (`networkFee`, from feeSharingNetworkFeeLamports) —
   *  against what the wallet holds. */
  const requireFeeSharingCreatable = useCallback(
    async (view: FeeSharingView, owner: PublicKey, networkFee: bigint): Promise<void> => {
      const blocker = view.createBlockers[0];
      if (blocker) {
        throw new TxError({
          message: describeFeeSharingCreateBlocker(blocker),
          code: `FEE_SHARING_${blocker}`,
        });
      }
      if (!view.marketCreator || !view.marketCreator.equals(owner)) {
        throw new TxError({
          message: "Only the token's creator can share its creator fees.",
          code: "FEE_SHARING_NOT_CREATOR",
        });
      }
      // The create moves the config's rent, the record's and up to two vault
      // top-ups out of this wallet, which must itself stay above the minimum
      // balance afterwards. Read the balance rather than let the transaction
      // fail on it.
      let balance: bigint;
      try {
        balance = BigInt(await connection.getBalance(owner, "confirmed"));
      } catch (e) {
        throw new TxError({ message: `RPC unreachable: ${(e as Error).message}`, code: "RPC_FAILED" });
      }
      const needed = view.createCostLamports + view.walletRentFloor + networkFee;
      if (balance < needed) {
        throw new TxError({
          message:
            `Setting up fee sharing deposits about ${solFigure(view.createCostLamports)} SOL of account rent from your wallet ` +
            `and costs about ${solFigure(networkFee)} SOL to send at your current priority fee (this transaction is sent without a tip), ` +
            `and it holds ${solFigure(balance)} SOL. Add SOL and try again; nothing was sent.`,
          code: "FEE_SHARING_INSUFFICIENT_SOL",
        });
      }
    },
    [connection]
  );

  /** The share list's two rules, both decided before any prompt: the pure
   *  list rule (every fault named at once, so the creator fixes the list in
   *  one pass) and the chain's account rule — every shareholder must already
   *  be a funded, System-owned, non-executable account when the lock lands
   *  (ShareholderNotFundedWallet). */
  const requireLockableShareList = useCallback(
    async (mint: PublicKey, list: readonly ShareListInput[]): Promise<ValidShareholder[]> => {
      const checked = validateShareList(list, { forbidden: forbiddenShareholderAddresses(mint) });
      if (!checked.ok) {
        throw new TxError({
          message: checked.refusals.map((r) => r.message).join(" "),
          code: "FEE_SHARING_LIST_INVALID",
        });
      }
      let unfunded: Awaited<ReturnType<typeof findUnfundedShareholders>>;
      try {
        unfunded = await findUnfundedShareholders(connection, checked.shareholders);
      } catch (e) {
        throw new TxError({ message: `RPC unreachable: ${(e as Error).message}`, code: "RPC_FAILED" });
      }
      if (unfunded.length > 0) {
        throw new TxError({
          message: unfunded.map((u) => u.message).join(" "),
          code: "FEE_SHARING_SHAREHOLDER_NOT_FUNDED",
        });
      }
      return checked.shareholders;
    },
    [connection]
  );

  const lockFeeShares = useCallback(
    async (mint: PublicKey, list: readonly ShareListInput[]): Promise<FeeSharesLockResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const owner = new PublicKey(wallet.address);
      const view = await readFeeSharing(mint);
      // The program id first: without it the forbidden addresses below would
      // be derived under the sentinel.
      if (view.createBlockers[0] === "NOT_CONFIGURED" || view.createBlockers[0] === "VENUES_NOT_CONFIGURED") {
        throw new TxError({
          message: describeFeeSharingCreateBlocker(view.createBlockers[0]),
          code: `FEE_SHARING_${view.createBlockers[0]}`,
        });
      }
      // The list's own rule — pure, no chain — before anything that reads.
      const pure = validateShareList(list, { forbidden: forbiddenShareholderAddresses(mint) });
      if (!pure.ok) {
        throw new TxError({
          message: pure.refusals.map((r) => r.message).join(" "),
          code: "FEE_SHARING_LIST_INVALID",
        });
      }
      const creating = view.config === null;
      const lockIx = buildUpdateFeeSharesV2Instruction({ mint, admin: owner, shareholders: pure.shareholders });
      // No config yet: the create and the lock in ONE transaction, in that
      // order, so the creator signs once and a refused lock unwinds the
      // create with it — a config is never left set up without its list.
      // Otherwise (a config some other client left unlocked) the lock alone.
      const instructions = creating
        ? [
            feeSharingComputeBudgetInstruction(["create", "lock"]),
            buildCreateFeeSharingConfigInstruction({ mint, creator: owner }),
            lockIx,
          ]
        : [feeSharingComputeBudgetInstruction(["lock"]), lockIx];
      const networkFee = feeSharingNetworkFeeLamports(instructions, true);
      // THE PACKET, MEASURED BEFORE ANYTHING IS READ OR PROMPTED. The exact
      // message the sender will build: its budget prefix under the share
      // list's own plan (a compute-unit price, no tip) and then these
      // instructions. Seven wallets is 1,184 bytes at the worst, so this
      // cannot trip on a list the rule above admitted — it is here so that a
      // change to either program's account list becomes a plain refusal with
      // nothing sent, never a prompt for a transaction that cannot land.
      const wireBytes = wireSize(
        owner,
        [
          ...executionBudgetInstructions(owner, shareListExecutionPlan(requestedComputeUnitLimit(instructions)), () => owner),
          ...instructions,
        ],
        null
      );
      if (wireBytes > PACKET_DATA_SIZE_BYTES) {
        throw shareListTooLargeError(pure.shareholders.length, wireBytes);
      }
      // Who may write it, and whether it can still be written.
      if (creating) {
        await requireFeeSharingCreatable(view, owner, networkFee);
      } else {
        if (view.locked) {
          throw new TxError({
            message: "This launch's share list is already locked. It was written once and can never be changed.",
            code: "FEE_SHARING_LOCKED",
          });
        }
        if (!view.config!.admin.equals(owner)) {
          throw new TxError({
            message: "Only the wallet that set up fee sharing for this launch can write its share list.",
            code: "FEE_SHARING_NOT_ADMIN",
          });
        }
        // Before the list is written the program pays everything the config
        // and both vaults hold to the admin — this wallet. A credit that
        // would leave it below the network's minimum balance cannot be made,
        // and the lock is refused for it (AdminNotPayable, 6011). The wallet
        // also pays this transaction's fee first, so judge it on what is left
        // after that. (The create-and-lock path needs no such check:
        // requireFeeSharingCreatable already keeps the wallet above the
        // minimum after the rent and the fee.)
        let balance: bigint;
        try {
          balance = BigInt(await connection.getBalance(owner, "confirmed"));
        } catch (e) {
          throw new TxError({ message: `RPC unreachable: ${(e as Error).message}`, code: "RPC_FAILED" });
        }
        const accrued = view.balances ? view.balances.distributable + view.balances.owed : 0n;
        // The program checks this only when there is something to pay.
        if (accrued > 0n && balance + accrued < view.walletRentFloor + networkFee) {
          throw new TxError({
            message:
              `Locking the list first pays the fees accrued so far (${solFigure(accrued)} SOL) to your wallet, and it holds ` +
              `${solFigure(balance)} SOL — too little to receive them and stay above the network's minimum balance ` +
              `(${solFigure(view.walletRentFloor)} SOL) after the network fee. Add SOL to your wallet and try again; nothing was sent.`,
            code: "FEE_SHARING_ADMIN_NOT_PAYABLE",
          });
        }
      }
      // Every shareholder must already be a funded wallet when the lock
      // lands (ShareholderNotFundedWallet). Read them all, name them all.
      await requireLockableShareList(mint, list);
      let signature: string;
      try {
        signature = await sendInstructions(instructions, wallet.address, [], undefined, undefined, "standard");
      } catch (e) {
        // The sender measures the same packet again, still before the prompt.
        // Should it ever disagree with the measure above, say the same plain
        // thing — and never fall back to sending the handover on its own.
        if (e instanceof TxError && e.code === "TX_TOO_LARGE") {
          throw shareListTooLargeError(pure.shareholders.length, null);
        }
        throw e;
      }
      return { signature, mint: mint.toBase58(), created: creating };
    },
    [wallet.address, sendInstructions, readFeeSharing, requireFeeSharingCreatable, requireLockableShareList, connection]
  );

  const distributeCreatorFees = useCallback(
    async (mint: PublicKey): Promise<FeeDistributionResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const payer = new PublicKey(wallet.address);
      const view = await readFeeSharing(mint);
      if (!view.config || !view.balances) {
        throw new TxError({
          message:
            view.createBlockers[0] === "NOT_CONFIGURED" || view.createBlockers[0] === "VENUES_NOT_CONFIGURED"
              ? describeFeeSharingCreateBlocker(view.createBlockers[0])
              : "This launch has no fee sharing config, so there is nothing to distribute.",
          code: "FEE_SHARING_NO_CONFIG",
        });
      }
      // Nothing above the floors and nothing earmarked: the call would land,
      // pay nobody and cost the caller the network fee.
      if (view.balances.distributable === 0n && view.balances.owed === 0n) {
        throw new TxError({
          message: "Nothing to distribute yet — no creator fees have accrued since the last distribution.",
          code: "FEE_SHARING_NOTHING_TO_DISTRIBUTE",
        });
      }
      // Only rounding dust left (every shareholder's floored share is 0) and
      // nothing earmarked: the call would land and pay nobody. Say so plainly
      // rather than blaming the wallets below.
      if (view.balances.belowSplit && view.balances.owed === 0n) {
        throw new TxError({
          message:
            "Nothing to distribute yet — only a few lamports of rounding remain, too small to split between the shareholders. " +
            "They stay in the list and go out with the next fees.",
          code: "FEE_SHARING_NOTHING_TO_DISTRIBUTE",
        });
      }
      // There is something — but can anyone RECEIVE it? The program does not
      // fail when no wallet can be credited: it earmarks every cut and
      // returns Ok. So a wallet emptied since the lock, or one below the
      // minimum balance with a small amount due, turns this into a call that
      // lands, pays nobody, and can be pressed again and again at a network
      // fee each time. Read the wallets and refuse that before the prompt.
      let preview: Awaited<ReturnType<typeof previewDistribution>>;
      try {
        preview = await previewDistribution(connection, view);
      } catch (e) {
        throw new TxError({ message: `RPC unreachable: ${(e as Error).message}`, code: "RPC_FAILED" });
      }
      if (preview && preview.wouldPayWallets === 0) {
        const n = view.config.shareholders.length;
        throw new TxError({
          message:
            `Nothing can be paid right now: ${n === 1 ? "the shareholder wallet cannot" : `none of the ${n} shareholder wallets can`} receive ` +
            `${n === 1 ? "its" : "their"} amount (${solFigure(preview.wouldHold)} SOL in total). A wallet must be an ordinary account that would hold at least the ` +
            `network's minimum balance (${solFigure(view.walletRentFloor)} SOL) after the payment — an empty wallet owed less than that cannot be credited until ` +
            "it is funded. The amounts stay reserved for those wallets; nothing was sent.",
          code: "FEE_SHARING_NOTHING_PAYABLE",
        });
      }
      const ix = buildDistributeCreatorFeesV2Instruction({
        mint,
        payer,
        // The config's own order, as decoded — the program matches by position.
        shareholders: view.config.shareholders.map((s) => s.address),
      });
      const signature = await sendInstructions([feeSharingComputeBudgetInstruction(["distribute"]), ix], wallet.address);
      // What the caller is told was paid comes from the confirmed transaction
      // itself, not from the preview above (wallets move between the two).
      const outcome = await readDistributionOutcome(connection, signature, view, payer);
      return { signature, mint: mint.toBase58(), outcome };
    },
    [wallet.address, sendInstructions, readFeeSharing, connection]
  );

  /* ── Big Red ────────────────────────────────────────────── */
  //
  // The creator's buyback, wired to the deployed program (spec §1.3 / §6.4).
  // Every action reads the chain FIRST — Market, BigRedState, the vault, the
  // QuoteConfig probe, the DEX pool and config, in one batched call — and runs
  // planBigRedFire, the pure mirror of execute_big_red's gates, so a refusal
  // names the real reason before the wallet prompt instead of the program's
  // error code after a signature. The dashboard panel shows the same plan
  // from /api/launchpad/[mint]/bigred, which runs the same function.

  const readBigRed = useCallback(
    async (mint: PublicKey): Promise<BigRedChainView> => {
      let read: BigRedChainRead;
      try {
        read = await readBigRedChainView(connection, mint);
      } catch (e) {
        throw new TxError({
          message: `RPC unreachable: ${(e as Error).message}`,
          code: "RPC_FAILED",
        });
      }
      if (read.ok) return read.view;
      switch (read.reason) {
        case "MARKET_NOT_FOUND":
          throw new TxError({
            message: `No on-chain market for mint ${mint.toBase58()}.`,
            code: "MARKET_NOT_FOUND",
          });
        case "BIG_RED_STATE_MISSING":
          throw new TxError({
            message:
              "This launch has no Big Red state account on chain — it predates Big Red, so it cannot be configured or fired.",
            code: "BIG_RED_STATE_MISSING",
          });
        case "QUOTE_CONFIG_UNREADABLE":
          throw new TxError({
            message:
              "This market's QuoteConfig could not be decoded; refusing to guess its denomination.",
            code: "QUOTE_CONFIG_UNREADABLE",
          });
      }
    },
    [connection]
  );

  const configureBigRed = useCallback(
    async (
      mint: PublicKey,
      args: { enabled: boolean; buybackBps: number; targetSol: bigint }
    ): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      // The product's slider (spec D5), refused here so a value the create form
      // would not have offered cannot reach the chain from any other caller.
      // Disabling takes any split — the program stores it inertly.
      if (
        args.enabled &&
        (!Number.isInteger(args.buybackBps) ||
          args.buybackBps < BIG_RED_BUYBACK_BPS_MIN ||
          args.buybackBps > BIG_RED_BUYBACK_BPS_MAX)
      ) {
        throw new TxError({
          message:
            `The buyback split must be between ${BIG_RED_BUYBACK_BPS_MIN / 100}/${100 - BIG_RED_BUYBACK_BPS_MIN / 100} ` +
            `and ${BIG_RED_BUYBACK_BPS_MAX / 100}/${100 - BIG_RED_BUYBACK_BPS_MAX / 100} (buyback/liquidity).`,
          code: "BIG_RED_SPLIT_OUT_OF_RANGE",
        });
      }
      const { market, state } = await readBigRed(mint);
      // Fee sharing (CreatorFeesHandedOver, 6116): once the creator leg is
      // handed to a sharing config, configure_big_red refuses EVERY call —
      // enable and disable alike, since either would overwrite the flag the
      // trades read. One-way, so there is nothing to retry.
      if (state.handedOver) {
        throw new TxError({ message: FEE_SHARING_BIG_RED_UNAVAILABLE_COPY, code: "BIG_RED_HANDED_OVER" });
      }
      if (market.creator !== wallet.address) {
        throw new TxError({
          message: "Only the token's creator can configure Big Red.",
          code: "BIG_RED_NOT_CREATOR",
        });
      }
      // Big Red redirects the DEV share only (O3). On a SPLIT market the
      // program refuses enabling with dev 0 bps (BigRedNothingToRedirect,
      // 6067) — mirrored here off the ["split", mint] record the builder also
      // appends, so the creator reads the reason before the wallet prompt.
      // On a LEGACY market (no split) the pre-pivot rule holds: a Gold mint's
      // whole leg already reflects to holders, so the program refuses with
      // GoldMarket off the mint the builder appends — mirrored off the mint's
      // TransferHook. Disabling is always allowed: it is the way back off.
      if (args.enabled) {
        const split = await readLaunchSplit(connection, mint);
        if (split) {
          if (split.devBps === 0) {
            throw new TxError({
              message:
                "Big Red redirects your dev share, and this launch gives the dev 0 bps — there is nothing to redirect. " +
                "The split was locked at creation.",
              code: "BIG_RED_NOTHING_TO_REDIRECT",
            });
          }
        } else {
          const mintInfo = await readMintInfoOrLegacy(connection, mint);
          if (isGoldHookProgram(mintInfo.hookProgram)) {
            throw new TxError({
              message:
                "This is a Gold launch — its creator fee already reflects to holders on every trade, " +
                "so Big Red cannot be enabled on it. The destination was chosen at creation.",
              code: "GOLD_MARKET",
            });
          }
        }
      }
      // configure_big_red's own gate (lib.rs: `auto_fired && target_sol != 0`
      // → BigRedAutoAlreadyFired), mirrored here so the refusal lands before
      // the signature. execute_big_red latches `auto_fired` and never zeroes
      // `target_sol`, so a caller that echoes the chain's target back after
      // the one-shot would be refused by the program after the creator has
      // signed — and a Disable that fails that way also walls off Reclaim.
      if (state.autoFired && args.targetSol !== 0n) {
        throw new TxError({
          message:
            "The automatic trigger has already fired for this token — it is one-shot. " +
            "Configure with the trigger cleared (target 0): the split and enable/disable still apply, and manual fires still work.",
          code: "BIG_RED_AUTO_ALREADY_FIRED",
        });
      }
      const ix = buildConfigureBigRedInstruction({
        mint,
        creator: new PublicKey(wallet.address),
        enabled: args.enabled,
        buybackBps: args.buybackBps,
        targetSol: args.targetSol,
      });
      const signature = await sendInstructions([ix], wallet.address);
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, readBigRed, connection]
  );

  const topUpBigRed = useCallback(
    async (mint: PublicKey, amount: bigint): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      if (amount <= 0n) {
        throw new TxError({ message: "Enter an amount above zero.", code: "AMOUNT_TOO_SMALL" });
      }
      const { quote, state } = await readBigRed(mint);
      // A handed-over market can never fire Big Red again (see
      // configureBigRed), so a top-up would only sit in the vault until it
      // was reclaimed. Refused before the prompt.
      if (state.handedOver) {
        throw new TxError({ message: FEE_SHARING_BIG_RED_UNAVAILABLE_COPY, code: "BIG_RED_HANDED_OVER" });
      }
      const ix = buildTopUpBigRedInstruction({
        mint,
        payer: new PublicKey(wallet.address),
        amount,
        quote,
      });
      const signature = await sendInstructions([ix], wallet.address);
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, readBigRed]
  );

  const executeBigRed = useCallback(
    async (mint: PublicKey): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      if (!isBigRedConfigured()) {
        // The fire names the DEX program and its PDAs; with the id at the
        // sentinel those derive under the System Program.
        throw new TxError({
          message:
            "The Sigma DEX program id is not configured (NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID), so Big Red cannot fire against the pool.",
          code: "BIG_RED_NOT_CONFIGURED",
        });
      }
      const view = await readBigRed(mint);
      const { market, plan, dexConfig, quote } = view;
      if (!dexConfig) {
        throw new TxError({
          message: "The DEX config account could not be read, so the fire's treasury account is unknown.",
          code: "DEX_CONFIG_UNREADABLE",
        });
      }
      // Which path will the program take for THIS wallet? AUTO is permissionless;
      // MANUAL needs the creator or the config authority. Refuse with the gate's
      // own sentence rather than let the program say Unauthorized/Underfunded.
      let isAuthority = false;
      if (market.creator !== wallet.address) {
        try {
          isAuthority = (await fetchSigmaConfig(connection))?.authority === wallet.address;
        } catch {
          isAuthority = false;
        }
      }
      const isKeeper = market.creator === wallet.address || isAuthority;
      if (!isKeeper && !plan.canAutoFire) {
        throw new TxError({
          message:
            "Only the token's creator can fire Big Red manually. " +
            (plan.autoBlockers.length > 0
              ? `Automatic fire is not available: ${describeBigRedBlocker(plan.autoBlockers[0]!)}`
              : ""),
          code: "BIG_RED_NOT_CREATOR",
        });
      }
      if (isKeeper && !plan.canManualFire && !plan.canAutoFire) {
        throw new TxError({
          message: plan.manualBlockers.map(describeBigRedBlocker).join(" "),
          code: "BIG_RED_NOT_FIREABLE",
        });
      }
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      requireKnownHook(mintInfo, mint);
      const creator = new PublicKey(market.creator);
      const ix = buildExecuteBigRedInstruction({
        mint,
        creator,
        cranker: new PublicKey(wallet.address),
        dexTreasury: new PublicKey(dexConfig.treasury),
        tokenProgram: mintInfo.tokenProgram,
        quote,
      });
      if (mintInfo.hooked) {
        // BOTH rows — the pool's for the two swaps, the vault's for the LP
        // deposit. See buildExecuteBigRedInstruction's docblock.
        await appendBigRedFireHookAccounts(connection, ix, {
          mint,
          creator,
          tokenProgram: mintInfo.tokenProgram,
        });
      } else if (isGoldHookProgram(mintInfo.hookProgram)) {
        // The composite hook (every launch since the pivot): the same two
        // legs, derived locally — pool → creator for the swaps, the Big Red
        // vault → pool for the LP deposit — plus the split's keys, which the
        // DEX swaps inside the fire route by (the team wallet when the team
        // has a share; TeamWalletMissing without it).
        const [poolPda] = deriveDexPool(mint);
        const [bigRedVault] = deriveBigRedVault(mint);
        appendGoldHookAccounts(ix, mint, poolPda, creator);
        appendGoldHookAccounts(ix, mint, bigRedVault, poolPda);
      }
      // The split's keys, which the DEX swaps inside the fire route by. Read
      // for EVERY fire, not only the composite-hook branch: the team leg is
      // owed whenever the record says so. The team destination is the team's
      // ["fee_vault", team] PDA under the DEX id (review 2026-11-01) — the
      // inner swaps are the DEX's, so the launchpad-id vault would not be
      // found (FeeVaultMissing, DEX 6030). The creator's DEX vault is already
      // in the builder's tail.
      await appendBigRedSplitKeys(connection, ix, mint);
      // A fire is two DEX swaps, an add_liquidity and up to five transfers (plus
      // the hook on each on a hooked mint) — far past the 200k default. The
      // suites send it under 400k–800k; 600k is the house figure for a
      // multi-program instruction.
      const signature = await sendInstructions(
        [ComputeBudgetProgram.setComputeUnitLimit({ units: BIG_RED_FIRE_COMPUTE_UNITS }), ix],
        wallet.address
      );
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, readBigRed, connection]
  );

  const reclaimBigRed = useCallback(
    async (mint: PublicKey): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const { market, plan, quote } = await readBigRed(mint);
      if (market.creator !== wallet.address) {
        throw new TxError({
          message: "Only the token's creator can reclaim the Big Red pot.",
          code: "BIG_RED_NOT_CREATOR",
        });
      }
      if (!plan.reclaimable) {
        throw new TxError({
          message:
            "The pot cannot be reclaimed while Big Red is enabled on a live pool — fire it, or disable Big Red first.",
          code: "BIG_RED_NOT_RECLAIMABLE",
        });
      }
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      requireKnownHook(mintInfo, mint);
      const creator = new PublicKey(wallet.address);
      const [vault] = deriveBigRedVault(mint);
      const [lpMint] = deriveDexLpMint(mint);
      // The residue slots are `associated_token::` accounts that must EXIST to
      // deserialize, so each is passed only when the vault's ATA is on chain.
      const vaultToken = getAssociatedTokenAddressSync(mint, vault, true, mintInfo.tokenProgram);
      const vaultLp = getAssociatedTokenAddressSync(lpMint, vault, true, mintInfo.tokenProgram);
      let residue = { tokens: false, lp: false };
      try {
        const [vt, vl] = await connection.getMultipleAccountsInfo([vaultToken, vaultLp], "confirmed");
        residue = { tokens: vt !== null, lp: vl !== null };
      } catch (e) {
        throw new TxError({
          message: `RPC unreachable: ${(e as Error).message}`,
          code: "RPC_FAILED",
        });
      }
      const ix = buildReclaimBigRedInstruction({
        mint,
        creator,
        tokenProgram: mintInfo.tokenProgram,
        residue,
        quote,
      });
      if (mintInfo.hooked && residue.tokens) {
        await appendBigRedReclaimHookAccounts(connection, ix, {
          mint,
          creator,
          tokenProgram: mintInfo.tokenProgram,
        });
      } else if (isGoldHookProgram(mintInfo.hookProgram) && residue.tokens) {
        // The reclaim's one hooked transfer: vault_token → creator_token,
        // owner = the Big Red vault PDA (no row) → the creator.
        appendGoldHookAccounts(ix, mint, vault, creator);
      }
      const signature = await sendInstructions([ix], wallet.address);
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, readBigRed, connection]
  );

  /* ── The marketing bolt-on (pivot §6.2) ─────────────────────── */
  //
  // Launchpad instructions now (sigma-marketing is retired): the claim and the
  // tax end in hooked transfers whose composite extras are derived locally;
  // the settle burns and needs none; the publish is the authority's.

  const claimMarketing = useCallback(
    async (mint: PublicKey, args: { points: bigint; proof: Uint8Array[] }): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const user = new PublicKey(wallet.address);
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      requireKnownHook(mintInfo, mint);
      const ix = buildClaimMarketingV2Instruction({
        mint,
        claimant: user,
        points: args.points,
        proof: args.proof,
        tokenProgram: mintInfo.tokenProgram,
      });
      // vault → claimant ATA: source owner the MARKET PDA (the vault's
      // authority, no row), destination owner the claimant — whose row the
      // instruction's enroll_allocation CPI creates in this same transaction.
      appendGoldHookAccounts(ix, mint, deriveSigmaMarket(mint)[0], user);
      const signature = await sendInstructions(
        [ComputeBudgetProgram.setComputeUnitLimit({ units: MARKETING_LAUNCH_COMPUTE_UNITS }), ix],
        wallet.address
      );
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, connection]
  );

  const settleMarketing = useCallback(
    async (mint: PublicKey): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      const ix = buildSettleMarketingInstruction({ mint, tokenProgram: mintInfo.tokenProgram });
      const signature = await sendInstructions([ix], wallet.address);
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, connection]
  );

  const payPaperHandsTax = useCallback(
    async (mint: PublicKey, excess: bigint): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      if (excess <= 0n) {
        throw new TxError({ message: "No paper-hands tax is due — the excess is zero.", code: "AMOUNT_TOO_SMALL" });
      }
      const user = new PublicKey(wallet.address);
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      requireKnownHook(mintInfo, mint);
      // The founder and the split come off the chain (the quote's batched
      // read), never from input: the program pins both destinations.
      const quote = await quotePaperHandsTax({ connection, mint, wallet: user, amount: 0n });
      if (!quote.founder) {
        throw new TxError({ message: "This coin has no pre-launch marketing allocation on chain.", code: "MARKET_NOT_FOUND" });
      }
      const userToken = getAssociatedTokenAddressSync(mint, user, false, mintInfo.tokenProgram);
      const ix = buildPayPaperHandsTaxInstruction({
        mint,
        payer: user,
        founder: quote.founder,
        split: quote.split,
        excess,
        payerToken: userToken,
        tokenProgram: mintInfo.tokenProgram,
      });
      const signature = await sendInstructions([ix], wallet.address);
      return { signature, mint: mint.toBase58(), paperHandsTax: { excess, tax: taxForExcess(excess) } };
    },
    [wallet.address, sendInstructions, connection]
  );

  const publishMarketingSnapshot = useCallback(
    async (
      mint: PublicKey,
      args: { root: Uint8Array; totalPoints: bigint; participantCount: number }
    ): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const ix = buildPublishMarketingSnapshotInstruction({
        authority: new PublicKey(wallet.address),
        mint,
        root: args.root,
        totalPoints: args.totalPoints,
        participantCount: args.participantCount,
      });
      const signature = await sendInstructions([ix], wallet.address);
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions]
  );

  /* ── Pre-launch marketing: the founder's switch, list and slices
     (2026-10-17; docs/pre-launch-marketing-2026-10-17.md §3.3–§3.4) ── */

  /** The allocation the founder is about to write, checked the program's way
   *  before any prompt. Curated allocations take the curated path. */
  const readFounderAllocation = useCallback(
    async (mint: PublicKey, founder: PublicKey, purpose: "list" | "slices") => {
      let allocation: Awaited<ReturnType<typeof readMarketingAllocation>>;
      try {
        allocation = await readMarketingAllocation(connection, mint);
      } catch (e) {
        throw new TxError({ message: `Couldn't read the allocation: ${(e as Error).message}`, code: "RPC_FAILED" });
      }
      if (!allocation) {
        throw new TxError({ message: "This coin has no pre-launch marketing allocation on chain.", code: "MARKET_NOT_FOUND" });
      }
      if (purpose === "list" && allocation.curated) {
        throw new TxError({
          message: "A founder-curated allocation has no open/whitelist switch and no member list — publish its slices instead.",
          code: "GATE_CURATED",
        });
      }
      if (allocation.founder !== founder.toBase58()) {
        throw new TxError({
          message: `Only the launch's founder can change its pre-launch marketing — connect ${allocation.founder.slice(0, 4)}…${allocation.founder.slice(-4)}.`,
          code: "NOT_FOUNDER",
        });
      }
      if (allocation.settled) {
        throw new TxError({ message: "This allocation has been settled — its remainder was burned.", code: "SETTLED" });
      }
      if (BigInt(Math.floor(Date.now() / 1000)) >= allocation.claimEnd) {
        throw new TxError({
          message: "The window has closed: the list and the slices are frozen with the final snapshot.",
          code: "WINDOW_CLOSED",
        });
      }
      return allocation;
    },
    [connection]
  );

  const setMarketingMode = useCallback(
    async (mint: PublicKey, args: { expectedVersion: number; mode: MarketingGateModeName }): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const founder = new PublicKey(wallet.address);
      await readFounderAllocation(mint, founder, "list");
      const [gateAddr] = deriveMarketingGate(deriveMarketingAllocation(mint)[0]);
      const info = await connection.getAccountInfo(gateAddr, "confirmed").catch((e: unknown) => {
        throw new TxError({ message: `Couldn't read the gate: ${(e as Error).message}`, code: "RPC_FAILED" });
      });
      const gate = info && info.owner.equals(SIGMA_PROGRAM_ID) ? decodeMarketingGateAccount(info.data) : null;
      const version = gate?.version ?? 0;
      if (version !== args.expectedVersion) {
        throw new TxError({
          message: "The list's mode changed since this page loaded — reload and try again.",
          code: "GATE_STALE",
        });
      }
      if (args.mode === "WHITELIST" && (gate?.approvedCount ?? 0) === 0) {
        throw new TxError({
          message: "Whitelist mode needs at least one approved wallet saved on chain — save the list first.",
          code: "WHITELIST_EMPTY",
        });
      }
      const ix = buildSetMarketingModeInstruction({ founder, mint, expectedVersion: args.expectedVersion, mode: args.mode });
      const signature = await sendInstructions([ix], wallet.address);
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, connection, readFounderAllocation]
  );

  const setMarketingMembers = useCallback(
    async (
      mint: PublicKey,
      entries: { wallet: string; status: MarketingMemberStatusName }[]
    ): Promise<{ signatures: string[]; written: number; mint: string }> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const founder = new PublicKey(wallet.address);
      const allocation = await readFounderAllocation(mint, founder, "list");
      const seen = new Set<string>();
      const parsed = entries.map((e) => {
        let pk: PublicKey;
        try {
          pk = new PublicKey(e.wallet);
        } catch {
          throw new TxError({ message: `"${e.wallet}" is not a valid Solana address.`, code: "MEMBER_INVALID" });
        }
        const key = pk.toBase58();
        if (seen.has(key)) throw new TxError({ message: `${key} is listed twice — save it once.`, code: "MEMBER_INVALID" });
        seen.add(key);
        if (key === allocation.founder) {
          throw new TxError({
            message: "The founder's own wallet cannot be on its list — the founder never claims.",
            code: "MEMBER_INVALID",
          });
        }
        return { wallet: pk, status: e.status };
      });
      const signatures: string[] = [];
      let written = 0;
      for (let i = 0; i < parsed.length; i += MEMBER_WRITES_PER_TX) {
        const chunk = parsed.slice(i, i + MEMBER_WRITES_PER_TX);
        const ixs = chunk.map((c) => buildSetMarketingMemberInstruction({ founder, mint, wallet: c.wallet, status: c.status }));
        try {
          signatures.push(await sendInstructions(ixs, wallet.address));
        } catch (e) {
          const err = e instanceof TxError ? e : new TxError({ message: (e as Error).message, code: "UNKNOWN" });
          throw new TxError({
            message: `${written} of ${parsed.length} changes were saved on chain before this one failed: ${err.message}`,
            code: err.code,
            signature: err.signature,
            logs: err.logs,
            programError: err.programError,
          });
        }
        written += chunk.length;
      }
      return { signatures, written, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, readFounderAllocation]
  );

  const publishCuratedSnapshot = useCallback(
    async (mint: PublicKey, slices: MarketingSlice[]): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const founder = new PublicKey(wallet.address);
      // ONE PASS: the allocation, then every claim of it, planned only when
      // Σ claimed equals the allocation's total_claimed (planCuratedPublish's
      // CLAIMS_INCONSISTENT) — that total_claimed is what the publish sends
      // as its compare-and-swap (review fix, 2026-10-17). A claim landing
      // between the two reads makes them disagree; the pair is re-read a
      // couple of times before the plan names it.
      const planNow = async () => {
        let plan: Awaited<ReturnType<typeof planCuratedPublish>> | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          if (attempt > 0) await new Promise((r) => setTimeout(r, 800 * attempt));
          const allocation = await readFounderAllocation(mint, founder, "slices");
          // Nothing can have been claimed before the first publish (claims
          // need a snapshot), so the composer's publish right after the create
          // skips the scan — the plan still checks total_claimed is 0.
          let claimed = new Map<string, bigint>();
          if (allocation.snapshotVersion > 0 || allocation.totalClaimed > 0n) {
            try {
              claimed = await readAllocationClaims(connection, mint);
            } catch (e) {
              throw new TxError({
                message: `Couldn't read what has already been claimed, so the slices were not published: ${(e as Error).message}`,
                code: "CLAIMS_READ_FAILED",
              });
            }
          }
          plan = await planCuratedPublish({ allocation, signer: founder.toBase58(), slices, claimed });
          if (plan.ok || plan.code !== "CLAIMS_INCONSISTENT") break;
        }
        return plan!;
      };
      const plan = await planNow();
      if (!plan.ok) throw new TxError({ message: plan.message, code: plan.code });
      const ix = buildPublishCuratedSnapshotInstruction({
        founder,
        mint,
        root: plan.root,
        participantCount: plan.participantCount,
        expectedTotalClaimed: plan.expectedTotalClaimed,
      });
      try {
        const signature = await sendInstructions([ix], wallet.address);
        return { signature, mint: mint.toBase58() };
      } catch (e) {
        // MarketingCuratedClaimsMoved (6102): a claim landed under the live
        // root while the wallet prompt was open, so these slices were planned
        // without it. Nothing moved. Re-plan against the claims as they are
        // now, so the founder is told whether the same slices still fit, and
        // hand it back to review rather than re-prompting a signature over a
        // set it has not looked at again.
        const pe = e instanceof TxError ? e.programError : null;
        if (!(e instanceof TxError) || !pe || pe.programId !== SIGMA_PROGRAM_ID.toBase58() || pe.code !== 6102) throw e;
        let replan: Awaited<ReturnType<typeof planCuratedPublish>> | null = null;
        try {
          replan = await planNow();
        } catch {
          replan = null;
        }
        throw new TxError({
          message:
            replan && !replan.ok ? `${CURATED_CLAIMS_MOVED_MESSAGE} ${replan.message}` : CURATED_CLAIMS_MOVED_MESSAGE,
          code: "CURATED_CLAIMS_MOVED",
          signature: e.signature,
          logs: e.logs,
        });
      }
    },
    [wallet.address, sendInstructions, connection, readFounderAllocation]
  );

  /* ── Read side ──────────────────────────────────────────── */

  const fetchMarket = useCallback(
    async (mint: PublicKey): Promise<SigmaMarketSnapshot | null> => {
      const [market] = deriveSigmaMarket(mint);
      const account = await connection.getAccountInfo(market, "confirmed");
      if (!account) return null;
      return decodeMarketAccount(account.data);
    },
    [connection]
  );

  const fetchContribution = useCallback(
    async (mint: PublicKey): Promise<SigmaContributionSnapshot | null> => {
      if (!tradeAddress) return null;
      const [market] = deriveSigmaMarket(mint);
      const [contribution] = deriveSigmaContribution(
        market,
        new PublicKey(tradeAddress)
      );
      const account = await connection.getAccountInfo(
        contribution,
        "confirmed"
      );
      if (!account) return null;
      return decodeContributionAccount(account.data);
    },
    [connection, tradeAddress]
  );

  /** Market + fee read shared by both quotes. */
  const readQuoteInputs = useCallback(
    async (
      mint: PublicKey
    ): Promise<{ market: SigmaMarketSnapshot; feeBps: number }> => {
      const market = await fetchMarket(mint);
      if (!market) {
        throw new TxError({
          message: `No on-chain market for mint ${mint.toBase58()}.`,
          code: "MARKET_NOT_FOUND",
        });
      }
      let feeBps: number | undefined;
      try {
        feeBps = (await fetchSigmaConfig(connection))?.tradeFeeBps;
      } catch {
        feeBps = undefined; // fall through to the constants.rs default
      }
      return { market, feeBps: feeBps ?? DEFAULT_TRADE_FEE_BPS };
    },
    [connection, fetchMarket]
  );

  const quoteBuy = useCallback(
    async (mint: PublicKey, solIn: number): Promise<bigint> => {
      const lamports = BigInt(Math.round(solIn * LAMPORTS_PER_SOL));
      const { market, feeBps } = await readQuoteInputs(mint);
      // Snipe fee by elapsed seconds, waived for the creator — the same fill
      // the program's buy settles (curve::quote_buy).
      return quoteBuyTokensOut(market, lamports, feeBps, buyQuoteOpts(market, tradeAddress));
    },
    [readQuoteInputs, tradeAddress]
  );

  const quoteSell = useCallback(
    async (mint: PublicKey, tokensIn: bigint): Promise<bigint> => {
      const { market, feeBps } = await readQuoteInputs(mint);
      return quoteSellSolOut(market, tokensIn, feeBps);
    },
    [readQuoteInputs]
  );

  /** What the Create modal's first-buy preview needs: the on-chain Config
   *  (the fresh curve and the fee) and the connected wallet's SOL balance.
   *  Either is null when it can't be read; the modal refuses rather than
   *  guesses. */
  const readFirstBuyContext = useCallback(async (): Promise<{
    config: SigmaConfigSnapshot | null;
    balanceLamports: bigint | null;
  }> => {
    const [config, balanceLamports] = await Promise.all([
      fetchSigmaConfig(connection).catch(() => null),
      wallet.address
        ? connection
            .getBalance(new PublicKey(wallet.address), "confirmed")
            .then((b) => BigInt(b))
            .catch(() => null)
        : Promise.resolve(null),
    ]);
    return { config, balanceLamports };
  }, [connection, wallet.address]);

  // We evaluate the configured + missingEnvKeys snapshots once per
  // render rather than baking them into useMemo — the values are
  // module-level and don't change at runtime, but reading via the
  // helper functions keeps the public API surface aligned with how
  // the rest of the codebase asks about config state.
  const configured = isSigmaConfigured();
  const missingEnvKeys = missingProgramEnvKeys();

  return {
    // `ready` now requires the program env vars are configured too —
    // a wallet alone isn't sufficient for the user to do anything
    // useful with the launchpad. UI surfaces gating on `ready` see
    // the "Configure launchpad" copy when env is missing, then the
    // "Connect Sigma wallet" copy when env is set but wallet isn't,
    // then the "Buy / Sell / Launch" copy when both are good.
    ready: configured && wallet.ready && !!wallet.address,
    configured,
    missingEnvKeys,
    walletAddress: wallet.address,
    tradeWalletAddress: tradeAddress,
    // The same readiness as the Sigma wallet's: even a linked wallet signs
    // through SigmaWalletBridge, which needs the Sigma wallet loaded.
    tradeReady: configured && wallet.ready && !!tradeAddress,
    // The wallet modal (Sigma wallet, and Phantom / Backpack / MetaMask to
    // link). This used to call Privy's importWallet() with no key, which
    // resolved as a stub before the SDK loaded and threw after, so Fast Buy
    // could say "Wallet connected" with nothing connected. Now it rejects
    // unless a signer is published when the modal closes.
    connect: () => connectWalletForTrade(() => readWindowSigner() !== null),
    createPumpMax,
    createFairLaunch,
    createSplitLaunch,
    createZerocapLaunch,
    armZerocap,
    claimZerocap,
    buy,
    sell,
    claimPresale,
    refundPresale,
    readFeeVaults,
    claimFeeVault,
    // Fee sharing (sigma-fee-sharing)
    readFeeSharing,
    lockFeeShares,
    distributeCreatorFees,
    // The marketing bolt-on (pivot §6.2)
    claimMarketing,
    settleMarketing,
    payPaperHandsTax,
    publishMarketingSnapshot,
    // Pre-launch marketing's founder writes (2026-10-17)
    setMarketingMode,
    setMarketingMembers,
    publishCuratedSnapshot,
    quoteBuy,
    quoteSell,
    readFirstBuyContext,
    fetchMarket,
    fetchContribution,
    // Big Red
    configureBigRed,
    topUpBigRed,
    executeBigRed,
    reclaimBigRed,
    readBigRed,
  };
}

/* ── Wallet bridge ─────────────────────────────────────────── */
//
// We can't call `useWallets()` inside an arbitrary async callback,
// so we ship a tiny `<SigmaWalletBridge />` component that mirrors
// the active Privy wallet object onto a global ref. Callers read
// the ref via `readWindowSigner()` at signing time.
//
// This avoids the alternative of dragging the wallet object through
// every action's argument list, which would defeat the purpose of
// the hook abstraction.

type WindowSigner = {
  address: string;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
  /** t35u: version-0 signing (the one-transaction launch with the shared
   *  lookup table). Optional: a wallet that cannot sign v0 leaves it unset
   *  and the atomic launch refuses (V0_UNSUPPORTED_WALLET) or falls back to
   *  legacy when that fits — never to two transactions. */
  signVersionedTransaction?: (tx: VersionedTransaction) => Promise<VersionedTransaction>;
};

declare global {
  // eslint-disable-next-line no-var
  var __sigmaWalletSigner__: WindowSigner | null | undefined;
}

/** Read the currently-published wallet signer (or null when signed out /
 *  Privy not ready). Exported so other transaction surfaces (e.g. the
 *  wallet Withdraw modal) can sign through the SAME bridge as trades
 *  instead of inventing their own key plumbing. */
export function readWindowSigner(): WindowSigner | null {
  if (typeof globalThis === "undefined") return null;
  return globalThis.__sigmaWalletSigner__ ?? null;
}

/** Component-level imperative setter — `<SigmaWalletBridge />`
 *  mounts at the app root and calls this on every wallet change. */
export function publishWindowSigner(signer: WindowSigner | null): void {
  if (typeof globalThis === "undefined") return;
  globalThis.__sigmaWalletSigner__ = signer;
}
