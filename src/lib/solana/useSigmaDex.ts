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
import { connectWalletForTrade } from "@/components/wallet/walletConnect";
import { useTradingSolanaAddress } from "@/lib/wallet/activeWallet";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import {
  NoWalletError,
  NotConfiguredError,
  TxError,
  buildPaperHandsPrepay,
  fetchFailedTxLogs,
  readMintInfoOrLegacy,
  requireKnownHook,
  type SigmaTxResult,
} from "./useSigma";
import { logsFromSendError, parseProgramErrorFromLogs } from "./txErrorLogs";
// A pool whose token carries Sigma's paper-hands hook forwards the hook's
// accounts on every pool-token transfer (DEX `transfer_pool_token`), so the
// client appends them per direction — and an OUTFLOW from the trader (a
// sell, a liquidity deposit) prepays the paper-hands tax through the same
// helper useSigma.sell uses, so the one tax line the swap panel shows is true
// on both venues. Legacy pools take none of these branches and their
// transactions are unchanged.
import { appendHookAccounts } from "@/lib/marketing/client/hookAccounts";
// Every launch mint since the fee-split pivot carries the COMPOSITE sigma-gold
// hook (docs/fee-split-pivot-2026-10-11.md §6.3, §6.4): its accounts are
// five PDAs derived from the mint and the two OWNERS (the pool PDA and the
// trader), and the DEX reads the Gold config and vault out of that same list
// to route the holders cut on `swap` (find_gold_route). The hook runs the
// paper-hands rule too, so a SELL from a claimant prepays like the curve's.
import { appendGoldHookAccounts, isGoldHookProgram } from "@/lib/gold/hookAccounts";
// The split (pivot §6.4): the DEX reads the launchpad's ["split", mint] record
// by offset from the swap's remaining accounts — the launchpad client's own
// helpers, reused as-is. Legacy pools still read the ["referral", mint] PDA.
import { deriveFeeVault, feeVaultMeta, launchReferralKeys, launchSplitKeys, readLaunchReferral, readLaunchSplit } from "@/lib/solana/programs";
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
  deriveDexPoolVault,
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
  dexQuotePool,
  dexFloorQuotePool,
  type DexPoolSnapshot,
  type DexPoolState,
  type DexConfigSnapshot,
} from "./dexPoolDecode";
import { fetchDexPoolState } from "./dexPoolState";
import { DEFAULT_SLIPPAGE_PCT } from "@/lib/trading/slippage";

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
    // Message unchanged (regexed elsewhere); the logs and the raising program
    // ride alongside so describeTxError can name a hook refusal rather than
    // print `custom program error: 0x1774`.
    const logs = logsFromSendError(e);
    throw new TxError({
      message: `Send failed: ${(e as Error).message}`,
      code: "SEND_FAILED",
      logs,
      programError: parseProgramErrorFromLogs(logs),
    });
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
  /** Referrer SOL recipient (app-supplied). Omit → the slice stays with the
   *  CREATOR on-chain, never with House. */
  referrer?: PublicKey | null;
}

export interface UseSigmaDexApi {
  ready: boolean;
  configured: boolean;
  missingEnvKeys: string[];
  walletAddress: string | null;
  connect: () => Promise<void>;
  fetchPool: (mint: PublicKey) => Promise<DexPoolSnapshot | null>;
  /** The pool WITH its fee tier: reserves, the mint's live supply and whether
   *  it is a quote pool, read in one call. `largeTier` is the tier the chain
   *  charges the next swap — use this, not `fetchPool().largeCap`, for
   *  anything that prices, sizes or labels a trade. */
  fetchPoolState: (mint: PublicKey) => Promise<DexPoolState | null>;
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
  // Every DEX action (swaps and liquidity) is built for the wallet picked in
  // the wallet modal, else the Sigma wallet (lib/wallet/activeWallet.ts;
  // founder 2026-12-11: a linked wallet signs its own DEX trades).
  const { address: tradeAddress } = useTradingSolanaAddress(wallet.address);
  const connection = useMemo(() => new Connection(SOLANA_RPC_URL, "confirmed"), []);

  const configured = isDexConfigured();
  const missingEnvKeys = missingDexEnvKeys();

  const requirePayer = useCallback((): string => {
    if (!configured) throw new NotConfiguredError(missingDexEnvKeys());
    if (!tradeAddress) throw new NoWalletError();
    return tradeAddress;
  }, [configured, tradeAddress]);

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

  const fetchPoolState = useCallback(
    (mint: PublicKey): Promise<DexPoolState | null> => fetchDexPoolState(connection, mint),
    [connection]
  );

  const requirePoolState = useCallback(
    async (mint: PublicKey): Promise<DexPoolState> => {
      const pool = await fetchPoolState(mint);
      if (!pool) {
        throw new TxError({
          message: `No DEX pool for ${mint.toBase58()} — the token hasn't graduated/migrated to the AMM.`,
          code: "POOL_NOT_FOUND",
        });
      }
      return pool;
    },
    [fetchPoolState]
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
      const state = await fetchPoolState(mint);
      if (!state) return 0n;
      return quoteDexBuy(dexQuotePool(state), BigInt(Math.round(solIn * LAMPORTS_PER_SOL)));
    },
    [fetchPoolState]
  );

  const quoteSell = useCallback(
    async (mint: PublicKey, tokensIn: bigint): Promise<bigint> => {
      const state = await fetchPoolState(mint);
      if (!state) return 0n;
      return quoteDexSell(dexQuotePool(state), tokensIn);
    },
    [fetchPoolState]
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
      const poolState = await requirePoolState(mint);
      const pool = poolState.pool;
      const treasury = await requireTreasury();
      const creator = pool.creator === SENTINEL ? null : new PublicKey(pool.creator);

      // Self-referral folds to the CREATOR on-chain — sigma-dex checks
      // `r.key() == user.key()` FIRST and returns `Referrer::SelfReferral`,
      // which `compute_fees` adds to the creator leg — so passing your own
      // address buys you nothing. Don't rely on that; pass null explicitly.
      //
      // ⚠️ THIS SAID "folds to House", the retired model's destination. The
      // distinction matters: under the old fold a self-referral enriched
      // Sigma, so the client guard protected Sigma; it now protects the
      // CREATOR, which is whose leg the slice comes out of.
      const nominee =
        opts.referrer && !opts.referrer.equals(userPk) ? opts.referrer : null;
      // ⚠️ THE TEAM WALLET IS THE MARKET'S, NOT THE CALLER'S (spec §1.6 D8;
      // pivot §6.4). On a SPLIT pool the named `referrer` slot carries the
      // TEAM wallet when the team has a share (`creator` carries the DEV cut,
      // the Gold vault the holders') and a nominee whose key is not the team
      // wallet is ignored by the program — so the nominee is dropped here
      // rather than sent to be ignored. With team 0 bps the slot is None. On a
      // LEGACY pool the program honours the ["referral", mint] PDA's wallet
      // when it rides in the remaining accounts (one cached read, as
      // useSigma.buy does), else the caller's nominee.
      const [team, split] = await Promise.all([
        readLaunchReferral(connection, mint),
        readLaunchSplit(connection, mint),
      ]);
      // ⚠️ FEE VAULTS (review 2026-11-01): on a pool Sigma launched (non-default
      // `creator`) the DEX pays the team / partner leg into the recipient's
      // ["fee_vault", wallet] PDA under the DEX id, found in the referrer slot
      // or the remaining accounts — never the wallet itself. A split pool with
      // a team share and no vault is refused (FeeVaultMissing, DEX 6030); a
      // legacy partner leg with no vault folds to the creator. So the slot
      // carries the VAULT on a Sigma pool, and the caller's nominee (a wallet,
      // paid directly) only on a creatorless pool.
      const dexVault = (w: PublicKey) => deriveFeeVault(w, DEX_PROGRAM_ID)[0];
      const referrer = split
        ? (split.teamBps > 0 ? dexVault(split.teamWallet) : null)
        : creator
          ? (team ? dexVault(team) : null)
          : nominee;

      let minOut = opts.minOut;
      if (minOut === undefined) {
        // THE FLOOR IS PRICED AT THE STANDARD TIER, WHATEVER THE TIER IS NOW.
        // The program re-decides the tier from the reserves it finds when the
        // swap executes, so the tier can differ from the one quoted:
        //   quoted STANDARD, executed LARGE — the trader receives about 1.0%
        //     MORE than quoted; any floor holds.
        //   quoted LARGE, executed STANDARD (a sell landed first and took the
        //     pool under the line) — the trader receives about 1.0% LESS. A
        //     floor built on the LARGE quote would revert every swap whose
        //     tolerance is under that 1%, and anyone can cause it with one
        //     sell on a pool near the line.
        // STANDARD is the higher fee, so its quote is the lower of the two and
        // `slippage × standard quote` is reachable in both directions. The
        // cost, stated: on a LARGE pool the effective tolerance is the user's
        // percentage plus the 1.0% between the tiers. The quote the user is
        // SHOWN (quoteBuy / quoteSell) stays at the tier in force.
        const floorPool = dexFloorQuotePool(poolState);
        const quoted = solToToken ? quoteDexBuy(floorPool, amountIn) : quoteDexSell(floorPool, amountIn);
        minOut = applySlippage(quoted, opts.slippagePct ?? DEFAULT_SLIPPAGE_PCT);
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

      // The mint's owner decides the ATA address and the token_program slot
      // (a pool is single-token-program, so it covers the LP side too);
      // whether it is hooked decides the extra accounts.
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      requireKnownHook(mintInfo, mint);
      const userToken = getAssociatedTokenAddressSync(mint, userPk, false, mintInfo.tokenProgram);
      const swapIx = buildSwapInstruction({
        mint,
        user: userPk,
        userToken,
        treasury,
        creator,
        referrer,
        amountIn,
        minOut,
        solToToken,
        tokenProgram: mintInfo.tokenProgram,
      });
      let paperHandsTax: SigmaTxResult["paperHandsTax"];
      const prepayIxs: TransactionInstruction[] = [];
      // ── THE SPLIT'S KEYS, ON EVERY TRADE OF A SPLIT POOL (pivot §6.4) ──
      // The ["split", mint] record (read-only), the team's DEX fee vault
      // (writable — already in the referrer slot above, so merged, never
      // doubled) and the
      // Gold config + vault. Omitting the record is REFUSED (SplitMissing,
      // 6028): the split cannot be routed around. On a legacy pool: the
      // partner's PDA + wallet whenever the launch has one — the program pays
      // the slice only if it can see both.
      const extra = split ? launchSplitKeys(mint, split, undefined, DEX_PROGRAM_ID) : launchReferralKeys(mint, team, undefined, DEX_PROGRAM_ID);
      // The creator's DEX fee vault (review 2026-11-01): a Sigma pool pays the
      // creator / dev leg there, and a SOL swap that owes it without the vault
      // is refused (FeeVaultMissing, DEX 6030). Writable; unused when the leg
      // is zero. The named `creator` slot keeps the wallet (pinned to
      // pool.creator, BadCreatorAccount).
      //
      // FEE SHARING: once a creator hands the leg over, `pool.creator` IS the
      // sharing config (set_pool_creator, or seed_pool on a later migrate),
      // and the whole gross creator leg accrues to the DEX's
      // ["fee_vault", config]. Nothing here changes for it — the pool is read
      // fresh for every swap (fetchPool is uncached), so both the named slot
      // and this vault follow the stored creator. Never cache `pool.creator`:
      // a pre-handover value is refused (BadCreatorAccount). The split record
      // and the team's vault still ride and the program ignores them.
      if (creator) extra.push(feeVaultMeta(creator, DEX_PROGRAM_ID));
      for (const k of extra) {
        const existing = swapIx.keys.find((m) => m.pubkey.equals(k.pubkey));
        if (existing) existing.isWritable = existing.isWritable || k.isWritable;
        else swapIx.keys.push(k);
      }
      if (mintInfo.hooked) {
        // LEGACY paper-hands hook (no such mint exists on devnet): BUY moves
        // pool_token → user_token signed by the pool PDA (the source owner,
        // which has no row, so the hook passes); SELL moves user_token →
        // pool_token signed by the trader, whose row — if they claimed from
        // the marketing allocation — the hook measures, so the SELL prepays
        // exactly as useSigma.sell does (one helper, one rule).
        const [poolPda] = deriveDexPool(mint);
        const poolToken = deriveDexPoolVault(mint, poolPda, mintInfo.tokenProgram);
        if (solToToken) {
          await appendHookAccounts(connection, swapIx, mint, poolToken, userToken, poolPda);
        } else {
          const prepay = await buildPaperHandsPrepay(connection, {
            mint,
            user: userPk,
            userToken,
            amount: amountIn,
            tokenProgram: mintInfo.tokenProgram,
            requireDisclosureAck: true,
          });
          prepayIxs.push(...prepay.ixs);
          paperHandsTax = prepay.paperHandsTax;
          await appendHookAccounts(connection, swapIx, mint, userToken, poolToken, userPk);
        }
      } else if (isGoldHookProgram(mintInfo.hookProgram)) {
        // THE COMPOSITE HOOK (every launch since the pivot). BUY: pool_token →
        // user_token (the pool PDA → the trader), an inflow — no quote. SELL:
        // the reverse, an outflow the hook measures against the trader's
        // paper-hands row — so the SELL prepays exactly as useSigma.sell does
        // (`pay_paper_hands_tax` BEFORE the swap, an unaffordable sell-all
        // refused by name, the P8 disclosure gate on a claimant's first sell).
        // Owners, not token accounts — the rows key on them. The config and
        // vault launchSplitKeys named above are merged, never doubled.
        const [poolPda] = deriveDexPool(mint);
        if (solToToken) {
          appendGoldHookAccounts(swapIx, mint, poolPda, userPk);
        } else {
          const prepay = await buildPaperHandsPrepay(connection, {
            mint,
            user: userPk,
            userToken,
            amount: amountIn,
            tokenProgram: mintInfo.tokenProgram,
            requireDisclosureAck: true,
          });
          prepayIxs.push(...prepay.ixs);
          paperHandsTax = prepay.paperHandsTax;
          appendGoldHookAccounts(swapIx, mint, userPk, poolPda);
        }
      }
      const ixs: TransactionInstruction[] = [
        // Idempotent — needed so a BUY can receive tokens; no-op for a SELL.
        createAssociatedTokenAccountIdempotentInstruction(
          userPk,
          userToken,
          userPk,
          mint,
          mintInfo.tokenProgram
        ),
        ...prepayIxs,
        swapIx,
      ];
      const signature = await sendDexTx(connection, ixs, payer, opts.execution);
      return {
        signature,
        mint: mint.toBase58(),
        ...(paperHandsTax ? { paperHandsTax } : {}),
      };
    },
    [connection, requirePayer, requirePoolState, requireTreasury]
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
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      requireKnownHook(mintInfo, mint);
      const userToken = getAssociatedTokenAddressSync(mint, userPk, false, mintInfo.tokenProgram);
      const addIx = buildAddLiquidityInstruction({
        mint,
        user: userPk,
        userToken,
        solIn,
        maxTokenIn,
        minLpOut: opts.minLpOut ?? 0n,
        tokenProgram: mintInfo.tokenProgram,
      });
      let paperHandsTax: SigmaTxResult["paperHandsTax"];
      const prepayIxs: TransactionInstruction[] = [];
      if (mintInfo.hooked) {
        // The deposit is an OUTFLOW from the provider (user_token →
        // pool_token, signed by the provider), so the hook measures it like
        // a sell, and a claimant adding liquidity inside the tax period
        // prepays like one. Quoted on `maxTokenIn`, THE BOUND, not on a
        // snapshot of the fill: the program deposits token_for_sol(sol_in) at
        // fill time, which is ≤ max_token_in, so an allowance for the bound
        // always covers the fill, while a snapshot would under-prepay on
        // adverse drift and be refused. The overpay is bounded by the
        // caller's drift buffer, and the unused allowance stays on the row
        // for the rest of the window.
        const [poolPda] = deriveDexPool(mint);
        const poolToken = deriveDexPoolVault(mint, poolPda, mintInfo.tokenProgram);
        const prepay = await buildPaperHandsPrepay(connection, {
          mint,
          user: userPk,
          userToken,
          amount: maxTokenIn,
          tokenProgram: mintInfo.tokenProgram,
        });
        prepayIxs.push(...prepay.ixs);
        paperHandsTax = prepay.paperHandsTax;
        await appendHookAccounts(connection, addIx, mint, userToken, poolToken, userPk);
      } else if (isGoldHookProgram(mintInfo.hookProgram)) {
        // user_token → pool_token: the provider → the pool PDA — an OUTFLOW
        // the composite hook measures, so a claimant prepays on the bound
        // exactly as above (no disclosure gate: a deposit is not a sell).
        const [poolPda] = deriveDexPool(mint);
        const prepay = await buildPaperHandsPrepay(connection, {
          mint,
          user: userPk,
          userToken,
          amount: maxTokenIn,
          tokenProgram: mintInfo.tokenProgram,
        });
        prepayIxs.push(...prepay.ixs);
        paperHandsTax = prepay.paperHandsTax;
        appendGoldHookAccounts(addIx, mint, userPk, poolPda);
      }
      const ixs: TransactionInstruction[] = [
        createAssociatedTokenAccountIdempotentInstruction(
          userPk,
          userToken,
          userPk,
          mint,
          mintInfo.tokenProgram
        ),
        ...prepayIxs,
        addIx,
      ];
      const signature = await sendDexTx(connection, ixs, payer);
      return {
        signature,
        mint: mint.toBase58(),
        ...(paperHandsTax ? { paperHandsTax } : {}),
      };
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
      const mintInfo = await readMintInfoOrLegacy(connection, mint);
      requireKnownHook(mintInfo, mint);
      const userToken = getAssociatedTokenAddressSync(mint, userPk, false, mintInfo.tokenProgram);
      const removeIx = buildRemoveLiquidityInstruction({
        mint,
        user: userPk,
        userToken,
        lpIn,
        minSolOut: opts.minSolOut ?? 0n,
        minTokenOut: opts.minTokenOut ?? 0n,
        tokenProgram: mintInfo.tokenProgram,
      });
      if (mintInfo.hooked) {
        // pool_token → user_token signed by the pool PDA: an inflow to the
        // provider, never measured, but Token-2022 still invokes the hook.
        const [poolPda] = deriveDexPool(mint);
        const poolToken = deriveDexPoolVault(mint, poolPda, mintInfo.tokenProgram);
        await appendHookAccounts(connection, removeIx, mint, poolToken, userToken, poolPda);
      } else if (isGoldHookProgram(mintInfo.hookProgram)) {
        // pool_token → user_token: the pool PDA → the provider.
        const [poolPda] = deriveDexPool(mint);
        appendGoldHookAccounts(removeIx, mint, poolPda, userPk);
      }
      const ixs: TransactionInstruction[] = [
        createAssociatedTokenAccountIdempotentInstruction(
          userPk,
          userToken,
          userPk,
          mint,
          mintInfo.tokenProgram
        ),
        removeIx,
      ];
      const signature = await sendDexTx(connection, ixs, payer);
      return { signature, mint: mint.toBase58() };
    },
    [connection, requirePayer]
  );

  const fetchLpBalance = useCallback(
    async (mint: PublicKey): Promise<bigint> => {
      if (!tradeAddress) return 0n;
      const [lpMint] = deriveDexLpMint(mint);
      // The LP mint lives under the POOL's token program (init_pool creates
      // it there), so its ATA address follows the launch mint's owner.
      const mintInfo = await readMintInfoOrLegacy(connection, mint).catch(() => null);
      if (!mintInfo) return 0n; // no such mint → no pool → no position
      const userLp = getAssociatedTokenAddressSync(
        lpMint,
        new PublicKey(tradeAddress),
        false,
        mintInfo.tokenProgram
      );
      try {
        const bal = await connection.getTokenAccountBalance(userLp, "confirmed");
        return BigInt(bal.value.amount);
      } catch {
        return 0n; // LP ATA doesn't exist → no position
      }
    },
    [connection, tradeAddress]
  );

  return {
    // Same readiness as before: the bridge that signs for the trading wallet
    // needs the Sigma wallet loaded.
    ready: configured && wallet.ready && !!tradeAddress,
    configured,
    missingEnvKeys,
    walletAddress: tradeAddress,
    // Same wallet modal as useSigma's connect; rejects unless a signer is
    // published when it closes (see connectWalletForTrade).
    connect: () => connectWalletForTrade(() => readWindowSigner() !== null),
    fetchPool,
    fetchPoolState,
    quoteBuy,
    quoteSell,
    swap,
    addLiquidity,
    removeLiquidity,
    fetchLpBalance,
  };
}
