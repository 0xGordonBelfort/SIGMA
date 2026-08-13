"use client";

// useSigmaDex — client hook for the on-chain `sigma-dex` AMM (post-graduation
// trading). Mirrors useSigma: reads the Privy wallet via useSigmaWallet, signs
// through the same window-scoped signer bridge published by <SigmaWalletBridge/>,
// and reuses the launchpad error types. Instruction encoding lives in
// ./dexPrograms; pool decode + SOL-skim quote math live in ./dexPoolDecode
// (server-safe). useSigma itself is NOT modified.

import { useCallback, useMemo } from "react";
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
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
import { NoWalletError, NotConfiguredError, TxError, type SigmaTxResult } from "./useSigma";
import {
  priorityFeeSolToMicroLamportsPerCu,
  type TradeExecutionOverrides,
} from "@/lib/launchpad/sniperMode";
import {
  isDexConfigured,
  missingDexEnvKeys,
  deriveDexConfig,
  deriveDexPool,
  deriveDexLpMint,
  buildSwapInstruction,
  buildAddLiquidityInstruction,
  buildRemoveLiquidityInstruction,
  DEX_PROGRAM_ID,
} from "./dexPrograms";
import {
  decodePoolAccount,
  decodeDexConfigAccount,
  quoteDexBuy,
  quoteDexSell,
  applySlippage,
  type DexPoolSnapshot,
  type DexConfigSnapshot,
} from "./dexPoolDecode";

/** Modest priority fee so swaps land under load (no sniper routing here —
 *  that's a launchpad-specific concern). */
const DEX_PRIORITY_FEE_MICROLAMPORTS = 50_000;
const DEX_CONFIG_CACHE_TTL_MS = 60_000;
const SENTINEL = PublicKey.default.toBase58();

/* ── Wallet bridge (shared global set by <SigmaWalletBridge/>) ── */

function readWindowSigner():
  | { address: string; signTransaction: (tx: Transaction) => Promise<Transaction> }
  | null {
  if (typeof globalThis === "undefined") return null;
  return globalThis.__sigmaWalletSigner__ ?? null;
}

/* ── DEX Config read (cached) — holds the House treasury account ── */

let dexConfigCache: { value: DexConfigSnapshot; fetchedAt: number } | null = null;

async function fetchDexConfigCached(
  connection: Connection
): Promise<DexConfigSnapshot | null> {
  if (dexConfigCache && Date.now() - dexConfigCache.fetchedAt < DEX_CONFIG_CACHE_TTL_MS) {
    return dexConfigCache.value;
  }
  const [configPda] = deriveDexConfig();
  const account = await connection.getAccountInfo(configPda, "confirmed");
  // Owner check: the DEX `Config` shares its discriminator with the launchpad
  // Config, so verify the account is actually owned by the DEX program before
  // decoding (defense against same-discriminator confusion).
  if (!account || !account.owner.equals(DEX_PROGRAM_ID)) return null;
  const decoded = decodeDexConfigAccount(account.data);
  if (decoded) dexConfigCache = { value: decoded, fetchedAt: Date.now() };
  return decoded;
}

/** Sign + send + confirm, reusing the window signer. Mirrors useSigma's
 *  sendInstructions (standard path, no sniper fan-out).
 *
 *  `execution.priorityFeeSol` pins the compute-unit price for this one trade
 *  (the ⚡ Quick Buy panel's figure); omitted, the modest module default is
 *  used exactly as before. `execution.mevProtection` is deliberately NOT
 *  consulted here: this sender broadcasts over the public RPC and has no
 *  bundle/relay route at all, so there is no honest way to act on it — and
 *  charging a relay tip on a path that cannot protect the trade would be the
 *  same lie sniperMode.ts already refuses to tell. */
async function sendDexTx(
  connection: Connection,
  instructions: TransactionInstruction[],
  payerAddress: string,
  execution?: TradeExecutionOverrides
): Promise<string> {
  let blockhash: { blockhash: string; lastValidBlockHeight: number };
  try {
    blockhash = await connection.getLatestBlockhash("confirmed");
  } catch (e) {
    throw new TxError({ message: `RPC unreachable: ${(e as Error).message}`, code: "RPC_FAILED" });
  }
  const tx = new Transaction({
    feePayer: new PublicKey(payerAddress),
    recentBlockhash: blockhash.blockhash,
  });
  tx.add(
    ComputeBudgetProgram.setComputeUnitPrice({
      microLamports:
        execution?.priorityFeeSol !== undefined
          ? priorityFeeSolToMicroLamportsPerCu(execution.priorityFeeSol)
          : DEX_PRIORITY_FEE_MICROLAMPORTS,
    }),
    ...instructions
  );
  const signer = readWindowSigner();
  if (!signer) throw new NoWalletError("Sigma wallet not ready to sign");
  let signed: Transaction;
  try {
    signed = await signer.signTransaction(tx);
  } catch (e) {
    throw new TxError({ message: `Wallet refused to sign: ${(e as Error).message}`, code: "SIGN_REJECTED" });
  }
  let signature: string;
  try {
    signature = await connection.sendRawTransaction(signed.serialize());
  } catch (e) {
    throw new TxError({ message: `Send failed: ${(e as Error).message}`, code: "SEND_FAILED" });
  }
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
    throw new TxError({ message: `Confirm failed: ${(e as Error).message}`, code: "CONFIRM_FAILED", signature });
  }
  return signature;
}

/* ── Hook ────────────────────────────────────────────────────── */

export interface DexSwapOpts {
  /** Explicit min-out (overrides slippage). On-chain `min_out`. */
  minOut?: bigint;
  /** Slippage tolerance % used to derive min-out from the quote (default 1). */
  slippagePct?: number;
  /** Execution preferences for THIS swap. Only `priorityFeeSol` is actionable
   *  on the AMM path — see sendDexTx. */
  execution?: TradeExecutionOverrides;
  /** Referrer SOL recipient (app-supplied). Omit → folds to House on-chain. */
  referrer?: PublicKey | null;
}

export interface UseSigmaDexApi {
  ready: boolean;
  configured: boolean;
  missingEnvKeys: string[];
  walletAddress: string | null;
  connect: () => Promise<void>;
  fetchPool: (mint: PublicKey) => Promise<DexPoolSnapshot | null>;
  /** Gross tokens out for a SOL buy (before slippage). */
  quoteBuy: (mint: PublicKey, solIn: number) => Promise<bigint>;
  /** Net SOL out (lamports) for a token sell (after the fee). */
  quoteSell: (mint: PublicKey, tokensIn: bigint) => Promise<bigint>;
  /** Swap on the AMM. `solToToken`: true = BUY (amountIn lamports), false =
   *  SELL (amountIn raw tokens). */
  swap: (
    mint: PublicKey,
    amountIn: bigint,
    solToToken: boolean,
    opts?: DexSwapOpts
  ) => Promise<SigmaTxResult>;
  addLiquidity: (
    mint: PublicKey,
    solIn: bigint,
    maxTokenIn: bigint,
    opts?: { minLpOut?: bigint }
  ) => Promise<SigmaTxResult>;
  removeLiquidity: (
    mint: PublicKey,
    lpIn: bigint,
    opts?: { minSolOut?: bigint; minTokenOut?: bigint }
  ) => Promise<SigmaTxResult>;
  /** The connected wallet's raw LP-token balance for this pool (0n if none) —
   *  for converting a "remove N%" into an `lpIn` amount. */
  fetchLpBalance: (mint: PublicKey) => Promise<bigint>;
}

export function useSigmaDex(): UseSigmaDexApi {
  const wallet = useSigmaWallet();
  const connection = useMemo(() => new Connection(SOLANA_RPC_URL, "confirmed"), []);

  const configured = isDexConfigured();
  const missingEnvKeys = missingDexEnvKeys();

  const requirePayer = useCallback((): string => {
    if (!configured) throw new NotConfiguredError(missingDexEnvKeys());
    if (!wallet.address) throw new NoWalletError();
    return wallet.address;
  }, [configured, wallet.address]);

  const fetchPool = useCallback(
    async (mint: PublicKey): Promise<DexPoolSnapshot | null> => {
      const [pool] = deriveDexPool(mint);
      const account = await connection.getAccountInfo(pool, "confirmed");
      // Only decode an account actually owned by the DEX program (defensive —
      // the PDA is DEX-derived, but this rejects any spoofed/foreign account).
      if (!account || !account.owner.equals(DEX_PROGRAM_ID)) return null;
      return decodePoolAccount(account.data);
    },
    [connection]
  );

  const requirePool = useCallback(
    async (mint: PublicKey): Promise<DexPoolSnapshot> => {
      const pool = await fetchPool(mint);
      if (!pool) {
        throw new TxError({
          message: `No DEX pool for ${mint.toBase58()} — the token hasn't graduated/migrated to the AMM.`,
          code: "POOL_NOT_FOUND",
        });
      }
      return pool;
    },
    [fetchPool]
  );

  // Fetch the DEX config (cached) and reject a PAUSED dex with a clear error, so
  // swap / addLiquidity fail fast BEFORE building+signing rather than surfacing
  // the on-chain `Paused` error as a generic TX_ERROR. removeLiquidity is NOT
  // gated — the program intentionally lets LPs exit while paused.
  const requireActiveConfig = useCallback(async (): Promise<DexConfigSnapshot> => {
    const config = await fetchDexConfigCached(connection);
    if (!config) {
      throw new TxError({
        message: "DEX config account not found on-chain — the program isn't initialized on this cluster.",
        code: "CONFIG_NOT_FOUND",
      });
    }
    if (config.paused) {
      throw new TxError({ message: "DEX trading is paused.", code: "DEX_PAUSED" });
    }
    return config;
  }, [connection]);

  const requireTreasury = useCallback(async (): Promise<PublicKey> => {
    const config = await requireActiveConfig();
    return new PublicKey(config.treasury);
  }, [requireActiveConfig]);

  const quoteBuy = useCallback(
    async (mint: PublicKey, solIn: number): Promise<bigint> => {
      const pool = await fetchPool(mint);
      if (!pool) return 0n;
      return quoteDexBuy(pool, BigInt(Math.round(solIn * LAMPORTS_PER_SOL)));
    },
    [fetchPool]
  );

  const quoteSell = useCallback(
    async (mint: PublicKey, tokensIn: bigint): Promise<bigint> => {
      const pool = await fetchPool(mint);
      if (!pool) return 0n;
      return quoteDexSell(pool, tokensIn);
    },
    [fetchPool]
  );

  const swap = useCallback(
    async (
      mint: PublicKey,
      amountIn: bigint,
      solToToken: boolean,
      opts: DexSwapOpts = {}
    ): Promise<SigmaTxResult> => {
      const payer = requirePayer();
      const userPk = new PublicKey(payer);
      const pool = await requirePool(mint);
      const treasury = await requireTreasury();
      const creator = pool.creator === SENTINEL ? null : new PublicKey(pool.creator);

      // Self-referral folds to House on-chain (the program checks
      // referrer == user), but don't rely on that — pass null explicitly.
      const referrer =
        opts.referrer && !opts.referrer.equals(userPk) ? opts.referrer : null;

      let minOut = opts.minOut;
      if (minOut === undefined) {
        const quoted = solToToken ? quoteDexBuy(pool, amountIn) : quoteDexSell(pool, amountIn);
        minOut = applySlippage(quoted, opts.slippagePct ?? 1);
        // Fail CLOSED: a derived min-out of 0 means the quote rounded below the
        // protectable minimum (dust / extremely thin pool). Submitting a swap
        // with min_out=0 would be an UNPROTECTED swap on-chain (the program's
        // `out >= min_out` guard is trivially satisfied) — reject instead. An
        // explicit caller-supplied opts.minOut is left untouched (deliberate).
        if (minOut <= 0n) {
          throw new TxError({
            message: "Amount too small: the quote rounds below the protectable minimum.",
            code: "AMOUNT_TOO_SMALL",
          });
        }
      }

      const userToken = getAssociatedTokenAddressSync(mint, userPk);
      const ixs: TransactionInstruction[] = [
        // Idempotent — needed so a BUY can receive tokens; no-op for a SELL.
        createAssociatedTokenAccountIdempotentInstruction(userPk, userToken, userPk, mint),
        buildSwapInstruction({
          mint,
          user: userPk,
          userToken,
          treasury,
          creator,
          referrer,
          amountIn,
          minOut,
          solToToken,
        }),
      ];
      const signature = await sendDexTx(connection, ixs, payer, opts.execution);
      return { signature, mint: mint.toBase58() };
    },
    [connection, requirePayer, requirePool, requireTreasury]
  );

  const addLiquidity = useCallback(
    async (
      mint: PublicKey,
      solIn: bigint,
      maxTokenIn: bigint,
      opts: { minLpOut?: bigint } = {}
    ): Promise<SigmaTxResult> => {
      const payer = requirePayer();
      // On-chain add_liquidity is pause-gated — fail fast with a clear error.
      await requireActiveConfig();
      const userPk = new PublicKey(payer);
      const userToken = getAssociatedTokenAddressSync(mint, userPk);
      const ixs: TransactionInstruction[] = [
        createAssociatedTokenAccountIdempotentInstruction(userPk, userToken, userPk, mint),
        buildAddLiquidityInstruction({
          mint,
          user: userPk,
          userToken,
          solIn,
          maxTokenIn,
          minLpOut: opts.minLpOut ?? 0n,
        }),
      ];
      const signature = await sendDexTx(connection, ixs, payer);
      return { signature, mint: mint.toBase58() };
    },
    [connection, requirePayer, requireActiveConfig]
  );

  const removeLiquidity = useCallback(
    async (
      mint: PublicKey,
      lpIn: bigint,
      opts: { minSolOut?: bigint; minTokenOut?: bigint } = {}
    ): Promise<SigmaTxResult> => {
      const payer = requirePayer();
      const userPk = new PublicKey(payer);
      const userToken = getAssociatedTokenAddressSync(mint, userPk);
      const ixs: TransactionInstruction[] = [
        createAssociatedTokenAccountIdempotentInstruction(userPk, userToken, userPk, mint),
        buildRemoveLiquidityInstruction({
          mint,
          user: userPk,
          userToken,
          lpIn,
          minSolOut: opts.minSolOut ?? 0n,
          minTokenOut: opts.minTokenOut ?? 0n,
        }),
      ];
      const signature = await sendDexTx(connection, ixs, payer);
      return { signature, mint: mint.toBase58() };
    },
    [connection, requirePayer]
  );

  const fetchLpBalance = useCallback(
    async (mint: PublicKey): Promise<bigint> => {
      if (!wallet.address) return 0n;
      const [lpMint] = deriveDexLpMint(mint);
      const userLp = getAssociatedTokenAddressSync(
        lpMint,
        new PublicKey(wallet.address)
      );
      try {
        const bal = await connection.getTokenAccountBalance(userLp, "confirmed");
        return BigInt(bal.value.amount);
      } catch {
        return 0n; // LP ATA doesn't exist → no position
      }
    },
    [connection, wallet.address]
  );

  return {
    ready: configured && wallet.ready && !!wallet.address,
    configured,
    missingEnvKeys,
    walletAddress: wallet.address,
    connect: async () => {
      await wallet.importExternalWallet();
    },
    fetchPool,
    quoteBuy,
    quoteSell,
    swap,
    addLiquidity,
    removeLiquidity,
    fetchLpBalance,
  };
}
