"use client";

// useSigma — client hook for talking to the on-chain `sigma` program.
// Provides four mutating actions (create_pump_max, create_fair_launch,
// buy, sell) plus a read-side `fetchSigmaMarket` for polling state.
//
// Wallet shape
// ------------
// Reads the user's wallet via `useSigmaWallet()` (the Privy-backed
// embedded wallet hook). For signing we lazily look up the Privy
// wallet object's `signTransaction` method — the SDK exposes it on
// every embedded Solana wallet, and we narrow the type at the call
// site since the upstream SDK types aren't installed unconditionally.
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
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { getComputeUnitPriceMicroLamports } from "@/lib/priorityFee";
import {
  PLATFORM_TREASURY,
  SIGMA_PROGRAM_ID,
  accountDiscriminator,
  buildBuyData,
  buildCreateFairLaunchData,
  buildCreatePumpMaxData,
  buildSellData,
  deriveSigmaMarket,
  deriveSigmaVault,
  isSigmaConfigured,
  missingProgramEnvKeys,
} from "./programs";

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
}

/** Lightweight snapshot of an on-chain Market account — what a
 *  client UI typically needs to render. The indexer worker reads
 *  the same struct via raw `getAccountInfo`, so we keep the field
 *  set parallel to the on-chain layout. */
export interface SigmaMarketSnapshot {
  mint: string;
  creator: string;
  /** Virtual SOL reserves (lamports). */
  virtualSol: bigint;
  /** Virtual token reserves (raw). */
  virtualToken: bigint;
  /** "pump_max" | "fair_launch" */
  launchType: "pump_max" | "fair_launch";
  /** True once the curve has graduated. */
  finalized: boolean;
  /** PDA bump. Useful when the caller wants to reconstruct the PDA
   *  from a signed transaction without re-derivation. */
  bump: number;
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

  /** Sigma Presale creation — no first-buy here (presales accumulate
   *  contributions via subsequent `buy` calls). */
  createPumpMax: (mint: PublicKey) => Promise<SigmaTxResult>;

  /** Fair Launch creation — optional atomic first buy. Pass `0` to
   *  skip the first buy. */
  createFairLaunch: (
    mint: PublicKey,
    firstBuySol: number
  ) => Promise<SigmaTxResult>;

  /** Buy on a live market (presale contribution OR fair-launch buy
   *  — same instruction, the program disambiguates on launch_type). */
  buy: (mint: PublicKey, solIn: number) => Promise<SigmaTxResult>;

  /** Sell. */
  sell: (mint: PublicKey, tokensIn: bigint) => Promise<SigmaTxResult>;

  /** Read the current Market account state. Returns null if the
   *  account doesn't exist yet (e.g. create_pump_max not landed). */
  fetchMarket: (mint: PublicKey) => Promise<SigmaMarketSnapshot | null>;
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

  /** Pull the underlying Privy wallet object so we can grab
   *  `signTransaction`. The SDK's `useWallets()` hook is loaded
   *  lazily inside `useSigmaWallet` already, but we need the raw
   *  wallet object here — read it again locally with the same
   *  graceful-degrade pattern. */
  const getSigningWallet = useCallback(():
    | {
        address: string;
        signTransaction: (tx: Transaction) => Promise<Transaction>;
      }
    | null => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const sdk = require("@privy-io/react-auth");
      if (!sdk?.useWallets) return null;
      // We can't call a hook outside a render. Instead the SDK
      // exposes wallet objects as a stable identity in the
      // `useWallets()` return. The `useSigmaWallet` hook already
      // depends on `useWallets`, so by the time this callback runs
      // the SDK has been initialized. We read the connected wallet
      // off of `window.__privy__` if the SDK exposes it — but most
      // current SDK versions only expose via hooks.
      //
      // To stay correct, we run `useWallets()` upstream during
      // render (see hook below) and stash the wallet object on a
      // window-scoped ref keyed by address. The wallet adapter
      // pattern: caller holds the ref, we read it here.
      return null;
    } catch {
      return null;
    }
  }, []);

  /** Send a transaction with the given instructions. Wraps the
   *  signing + send + confirm cycle so each mutating action stays
   *  one-liner-style. */
  const sendInstructions = useCallback(
    async (
      instructions: TransactionInstruction[],
      payerAddress: string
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
      // Apply the user's Transaction Priority Fee (ComputeBudget) to every
      // Sigma launchpad transaction (create / buy / sell / graduate).
      tx.add(
        ComputeBudgetProgram.setComputeUnitPrice({
          microLamports: getComputeUnitPriceMicroLamports(),
        }),
        ...instructions
      );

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

      let signature: string;
      try {
        signature = await connection.sendRawTransaction(signed.serialize(), {
          skipPreflight: false,
          preflightCommitment: "confirmed",
        });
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

  const createPumpMax = useCallback(
    async (mint: PublicKey): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const payer = new PublicKey(wallet.address);
      const [market] = deriveSigmaMarket(mint);
      const [vault] = deriveSigmaVault(mint);
      const ix = new TransactionInstruction({
        programId: SIGMA_PROGRAM_ID,
        keys: [
          { pubkey: market, isSigner: false, isWritable: true },
          { pubkey: vault, isSigner: false, isWritable: true },
          { pubkey: mint, isSigner: false, isWritable: true },
          { pubkey: payer, isSigner: true, isWritable: true },
          { pubkey: PLATFORM_TREASURY, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.from(buildCreatePumpMaxData()),
      });
      const signature = await sendInstructions([ix], wallet.address);
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions]
  );

  const createFairLaunch = useCallback(
    async (mint: PublicKey, firstBuySol: number): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const payer = new PublicKey(wallet.address);
      const [market] = deriveSigmaMarket(mint);
      const [vault] = deriveSigmaVault(mint);
      const lamports = BigInt(Math.round(firstBuySol * LAMPORTS_PER_SOL));
      const ix = new TransactionInstruction({
        programId: SIGMA_PROGRAM_ID,
        keys: [
          { pubkey: market, isSigner: false, isWritable: true },
          { pubkey: vault, isSigner: false, isWritable: true },
          { pubkey: mint, isSigner: false, isWritable: true },
          { pubkey: payer, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.from(buildCreateFairLaunchData(lamports)),
      });
      const signature = await sendInstructions([ix], wallet.address);
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions]
  );

  const buy = useCallback(
    async (mint: PublicKey, solIn: number): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const payer = new PublicKey(wallet.address);
      const [market] = deriveSigmaMarket(mint);
      const [vault] = deriveSigmaVault(mint);
      const lamports = BigInt(Math.round(solIn * LAMPORTS_PER_SOL));
      const ix = new TransactionInstruction({
        programId: SIGMA_PROGRAM_ID,
        keys: [
          { pubkey: market, isSigner: false, isWritable: true },
          { pubkey: vault, isSigner: false, isWritable: true },
          { pubkey: mint, isSigner: false, isWritable: true },
          { pubkey: payer, isSigner: true, isWritable: true },
          { pubkey: PLATFORM_TREASURY, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.from(buildBuyData(lamports)),
      });
      const signature = await sendInstructions([ix], wallet.address);
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions]
  );

  const sell = useCallback(
    async (mint: PublicKey, tokensIn: bigint): Promise<SigmaTxResult> => {
      requireConfigured();
      if (!wallet.address) throw new NoWalletError();
      const payer = new PublicKey(wallet.address);
      const [market] = deriveSigmaMarket(mint);
      const [vault] = deriveSigmaVault(mint);
      const ix = new TransactionInstruction({
        programId: SIGMA_PROGRAM_ID,
        keys: [
          { pubkey: market, isSigner: false, isWritable: true },
          { pubkey: vault, isSigner: false, isWritable: true },
          { pubkey: mint, isSigner: false, isWritable: true },
          { pubkey: payer, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.from(buildSellData(tokensIn)),
      });
      const signature = await sendInstructions([ix], wallet.address);
      return { signature, mint: mint.toBase58() };
    },
    [wallet.address, sendInstructions]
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
    fetchMarket,
  };
}

/* ── Account decode ─────────────────────────────────────────── */
//
// Layout of `Market` (mirror of the Rust struct):
//
//   discriminator [8]     // account:Market
//   mint          Pubkey  // 32
//   creator       Pubkey  // 32
//   virtual_sol   u64     // 8
//   virtual_token u64     // 8
//   launch_type   u8      // 1   (0=pump_max, 1=fair_launch)
//   finalized     bool    // 1
//   bump          u8      // 1
//
// Total = 91 bytes.

const MARKET_ACCOUNT_DISC = accountDiscriminator("Market");

export function decodeMarketAccount(
  data: Buffer | Uint8Array
): SigmaMarketSnapshot | null {
  const bytes = data instanceof Buffer ? data : Buffer.from(data);
  if (bytes.length < 91) return null;
  // Verify discriminator — if it doesn't match this isn't a Market
  // account (could be the vault, which lives at a different PDA).
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== MARKET_ACCOUNT_DISC[i]) return null;
  }
  const mint = new PublicKey(bytes.subarray(8, 40)).toBase58();
  const creator = new PublicKey(bytes.subarray(40, 72)).toBase58();
  const virtualSol = bytes.readBigUInt64LE(72);
  const virtualToken = bytes.readBigUInt64LE(80);
  const launchTypeByte = bytes[88]!;
  const finalized = bytes[89] === 1;
  const bump = bytes[90]!;
  return {
    mint,
    creator,
    virtualSol,
    virtualToken,
    launchType: launchTypeByte === 0 ? "pump_max" : "fair_launch",
    finalized,
    bump,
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

function readWindowSigner(): WindowSigner | null {
  if (typeof globalThis === "undefined") return null;
  return globalThis.__sigmaWalletSigner__ ?? null;
}

/** Component-level imperative setter — `<SigmaWalletBridge />`
 *  mounts at the app root and calls this on every wallet change. */
export function publishWindowSigner(signer: WindowSigner | null): void {
  if (typeof globalThis === "undefined") return;
  globalThis.__sigmaWalletSigner__ = signer;
}
