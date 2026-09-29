"use client";

// useSigma — client hook for talking to the on-chain `sigma_launchpad`
// program. Provides the mutating actions (createFairLaunch /
// createPumpMax → create_launch, buy, sell, claimPresale) plus the
// read side (fetchMarket / fetchContribution / quoteBuy / quoteSell).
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
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import {
  pickJitoTipAccount,
  resolveSniperPlan,
  type SniperExecutionPlan,
  type TradeExecutionOverrides,
  type TxBuilder,
} from "@/lib/launchpad/sniperMode";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import {
  LAUNCH_MODE_FAIR_LAUNCH,
  LAUNCH_MODE_PRESALE_FIXED,
  LAUNCH_MODE_PRESALE_WHITELIST,
  ZERO_WHITELIST_ROOT,
  buildBuyInstruction,
  buildClaimPresaleInstruction,
  buildCreateLaunchInstruction,
  buildSellInstruction,
  deriveSigmaConfig,
  deriveSigmaContribution,
  deriveSigmaMarket,
  isSigmaConfigured,
  missingProgramEnvKeys,
} from "./programs";
import {
  DEFAULT_TRADE_FEE_BPS,
  decodeConfigAccount,
  decodeContributionAccount,
  decodeMarketAccount,
  quoteBuyTokensOut,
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
  constructor(opts: { message: string; code: string; signature?: string }) {
    super(opts.message);
    this.name = "TxError";
    this.code = opts.code;
    this.signature = opts.signature;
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
  /** Connected wallet address (or null when not ready). */
  walletAddress: string | null;
  /** Open the wallet connect flow. Surfaces Privy's import / connect
   *  modal — callers (e.g. FairLaunchCreateForm) invoke this before
   *  submit when ready is false. */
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

  /** Buy on a live market (presale contribution OR fair-launch buy
   *  — same instruction, the program disambiguates on launch_mode).
   *  `opts.minTokensOut` (default 0n) reaches the chain as the
   *  min_tokens_out slippage guard. */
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

  /** Estimated tokens out (raw, bigint) for a buy of `solIn` SOL at
   *  current reserves — exact mirror of the on-chain curve math
   *  including the trade fee. Only meaningful for curve modes. */
  quoteBuy: (mint: PublicKey, solIn: number) => Promise<bigint>;

  /** Estimated SOL out (lamports, bigint, net of fee) for a sell. */
  quoteSell: (mint: PublicKey, tokensIn: bigint) => Promise<bigint>;

  /** Read the current Market account state (full decode). Returns
   *  null if the account doesn't exist yet. */
  fetchMarket: (mint: PublicKey) => Promise<SigmaMarketSnapshot | null>;

  /** Read the connected wallet's presale Contribution for `mint`.
   *  Null when there's no wallet, no market, or no contribution. */
  fetchContribution: (
    mint: PublicKey
  ) => Promise<SigmaContributionSnapshot | null>;
}

export function useSigma(): UseSigmaApi {
  const wallet = useSigmaWallet();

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
      execution?: TradeExecutionOverrides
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
      const plan = resolveSniperPlan(getActivePreset(), execution);
      const budgetIxs = [
        ComputeBudgetProgram.setComputeUnitPrice({
          microLamports: plan.computeUnitPriceMicroLamports,
        }),
      ];
      // Sniper: attach a Jito tip transfer so the bundle is prioritized by the
      // block engine. (No tip on a standard trade.)
      if (plan.tipLamports > 0) {
        budgetIxs.push(
          SystemProgram.transfer({
            fromPubkey: new PublicKey(payerAddress),
            toPubkey: new PublicKey(pickJitoTipAccount()),
            lamports: plan.tipLamports,
          })
        );
      }
      tx.add(...budgetIxs, ...instructions);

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
      const signer = readWindowSigner();
      if (!signer) {
        throw new NoWalletError("Sigma wallet not ready to sign");
      }
      let signed: Transaction;
      try {
        signed = await signer.signTransaction(tx);
      } catch (e) {
        throw new TxError({
          message: `Wallet refused to sign: ${(e as Error).message}`,
          code: "SIGN_REJECTED",
        });
      }

      // Send. A standard trade is a single RPC submit. A Sniper trade
      // fans the signed tx out across builders/relays (Jito + bloXroute style)
      // and rebroadcasts so whichever route lands first wins.
      const raw = signed.serialize();
      let signature: string;
      try {
        signature = await submitRawTransaction(connection, raw, plan);
      } catch (e) {
        throw new TxError({
          message: `Send failed: ${(e as Error).message}`,
          code: "SEND_FAILED",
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
          throw new TxError({
            message: `Tx errored on-chain: ${JSON.stringify(conf.value.err)}`,
            code: "TX_ERROR",
            signature,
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
      opts: { assumeMissing?: boolean } = {}
    ): Promise<{ userToken: PublicKey; setupIxs: TransactionInstruction[] }> => {
      const userToken = getAssociatedTokenAddressSync(mint, user);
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
                mint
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
      // gate binds the creator like everyone else — a delay that the creator
      // could buy through would be advisory for exactly the party who set it.
      // The first buy sits in the SAME transaction as create_launch, so the
      // gate takes the launch down with it and the creator is told their coin
      // failed rather than that their two choices contradict. EVM makes the
      // same call: launchAndBuy exempts the creator from the snipe TAX and
      // never from the OPEN.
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
            minTokensOut: 0n,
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

  const buy = useCallback(
    async (
      mint: PublicKey,
      solIn: number,
      opts: BuyOpts = {}
    ): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const user = new PublicKey(wallet.address);
      let lamports = BigInt(Math.round(solIn * LAMPORTS_PER_SOL));

      // ── DO NOT SEND MORE SOL THAN THE CURVE CAN STILL FILL ──
      // The DEPLOYED buy() clamps tokens_out to the remaining supply without
      // reducing the SOL leg, and keeps the difference: on the graduating buy
      // of a FairLaunch a 5 SOL order took a fill worth 0.1067 SOL and charged
      // all 5. minTokensOut cannot catch it, because quoteBuyTokensOut applies
      // the same clamp — the floor is already below the fill.
      //
      // The program is fixed in this repo but that needs a REDEPLOY, so cap
      // here meanwhile. This protects the app's own call sites only; a
      // hand-built transaction still overpays until the redeploy lands.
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
        }
      } catch {
        // A failed read must not block a buy — the cap is a mitigation for a
        // bug in one branch, not a precondition for trading.
      }

      const [treasury, marketCreator] = await Promise.all([
        requireTreasury(connection),
        requireCreator(connection, mint),
      ]);
      const { userToken, setupIxs } = await ensureUserTokenAccount(mint, user);
      const ix = buildBuyInstruction({
        mint,
        user,
        userToken,
        treasury,
        creator: marketCreator,
        solIn: lamports,
        minTokensOut: opts.minTokensOut ?? 0n,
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
      });
      const signature = await sendInstructions(
        [...setupIxs, ix],
        wallet.address,
        [],
        opts.execution
      );
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, ensureUserTokenAccount, connection]
  );

  const sell = useCallback(
    async (
      mint: PublicKey,
      tokensIn: bigint,
      opts: SellOpts = {}
    ): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const user = new PublicKey(wallet.address);
      const [treasury, marketCreator] = await Promise.all([
        requireTreasury(connection),
        requireCreator(connection, mint),
      ]);
      const userToken = getAssociatedTokenAddressSync(mint, user);
      const ix = buildSellInstruction({
        mint,
        user,
        userToken,
        treasury,
        creator: marketCreator,
        tokensIn,
        minSolOut: opts.minSolOut ?? 0n,
      });
      const signature = await sendInstructions(
        [ix],
        wallet.address,
        [],
        opts.execution
      );
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, connection]
  );

  const claimPresale = useCallback(
    async (mint: PublicKey): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const user = new PublicKey(wallet.address);
      // Presale contributors paid SOL only — their token ATA usually
      // doesn't exist yet when they come to claim.
      const { userToken, setupIxs } = await ensureUserTokenAccount(mint, user);
      const ix = buildClaimPresaleInstruction({ mint, user, userToken });
      const signature = await sendInstructions(
        [...setupIxs, ix],
        wallet.address
      );
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions, ensureUserTokenAccount]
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
      if (!wallet.address) return null;
      const [market] = deriveSigmaMarket(mint);
      const [contribution] = deriveSigmaContribution(
        market,
        new PublicKey(wallet.address)
      );
      const account = await connection.getAccountInfo(
        contribution,
        "confirmed"
      );
      if (!account) return null;
      return decodeContributionAccount(account.data);
    },
    [connection, wallet.address]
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
      return quoteBuyTokensOut(market, lamports, feeBps);
    },
    [readQuoteInputs]
  );

  const quoteSell = useCallback(
    async (mint: PublicKey, tokensIn: bigint): Promise<bigint> => {
      const { market, feeBps } = await readQuoteInputs(mint);
      return quoteSellSolOut(market, tokensIn, feeBps);
    },
    [readQuoteInputs]
  );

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
    connect: async () => {
      // Privy exposes two affordances:
      //   • importExternalWallet — for users who want to bring their
      //     own Phantom/etc. We prefer this since the embedded wallet
      //     should already exist for signed-in users.
      //   • connectViaWalletConnect — for cross-device users.
      // We try import first (most common path), the calling UI can
      // expose a "more options" link to walletConnect later.
      await wallet.importExternalWallet();
    },
    createPumpMax,
    createFairLaunch,
    buy,
    sell,
    claimPresale,
    quoteBuy,
    quoteSell,
    fetchMarket,
    fetchContribution,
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
