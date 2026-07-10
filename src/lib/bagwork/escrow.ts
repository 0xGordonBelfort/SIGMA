// Bag Work — bounty-escrow adapter (client build/send + server verify).
//
// ⚠️  The existing on-chain escrow (programs/prediction-escrow) is a
// PARIMUTUEL prediction escrow: its release (`claim`) is hard-wired
// `#[account(has_one = user)]` with `user` as the signer, so it can ONLY
// pay funds back to the depositor — never to a different worker. A bounty
// (poster funds → a DIFFERENT worker redeems → poster refunded on
// cancel/expire) therefore needs a NEW program: `programs/bounty-escrow`
// (see BOUNTY_ESCROW_SPEC.md). This module is the client seam for that
// program, written to match Fable 5's conventions EXACTLY:
//
//   • deposits/redeems/refunds are CLIENT-SIGNED via the shared
//     window.__sigmaWalletSigner__ Privy bridge — the server never signs
//     and holds no keypair;
//   • the server only VERIFIES the confirmed signature and mirrors a
//     Prisma row (fail-closed), with the tx hash stored @unique.
//
// Until NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID is set to a deployed program,
// isBagworkEscrowConfigured() is false and every build/send call throws
// BagworkEscrowNotConfiguredError, so no half-formed on-chain tx can ship.
// The instruction discriminators/layouts below are PROVISIONAL and MUST be
// regenerated from the real IDL when the program is built.

import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { USDC_MINT, SOLANA_RPC_URL, getConnection } from "@/lib/solanaConfig";
import { getComputeUnitPriceMicroLamports } from "@/lib/priorityFee";

/* ── Program id + config ─────────────────────────────────────────────── */

export const BAGWORK_ESCROW_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID ??
    PublicKey.default.toBase58()
);

export const BAGWORK_USDC_MINT = USDC_MINT;

/** True once a real bounty-escrow program id is configured for this cluster. */
export function isBagworkEscrowConfigured(): boolean {
  return !BAGWORK_ESCROW_PROGRAM_ID.equals(PublicKey.default);
}

export const Currency = { SOL: 0, USDC: 1 } as const;

/* ── Errors (local, so this module is safe to import server-side) ─────── */

export class BagworkEscrowNotConfiguredError extends Error {
  code = "ESCROW_NOT_DEPLOYED" as const;
  constructor(msg = "The bounty-escrow program is not deployed on this cluster.") {
    super(msg);
    this.name = "BagworkEscrowNotConfiguredError";
  }
}
export class BagworkNoWalletError extends Error {
  code = "NO_WALLET" as const;
  constructor(msg = "Wallet not ready to sign.") {
    super(msg);
    this.name = "BagworkNoWalletError";
  }
}
export class BagworkEscrowTxError extends Error {
  code: string;
  constructor(args: { message: string; code?: string }) {
    super(args.message);
    this.name = "BagworkEscrowTxError";
    this.code = args.code ?? "TX_FAILED";
  }
}

/* ── PDAs ─────────────────────────────────────────────────────────────── */

const BOUNTY_SEED = Buffer.from("bounty");
const VAULT_SEED = Buffer.from("vault");

/** The per-bounty escrow account (also the SOL vault, mirroring how the
 *  prediction Market PDA doubles as its own SOL vault). */
export function deriveBountyEscrow(bountyId: string): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [BOUNTY_SEED, Buffer.from(bountyId)],
    BAGWORK_ESCROW_PROGRAM_ID
  );
  return pda;
}

/** The USDC SPL vault token account (authority = the bounty escrow PDA). */
export function deriveBountyVaultToken(bountyId: string): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [VAULT_SEED, deriveBountyEscrow(bountyId).toBuffer()],
    BAGWORK_ESCROW_PROGRAM_ID
  );
  return pda;
}

/* ── Instruction encoders (PROVISIONAL — regenerate from IDL) ─────────── */

// Anchor `global:<name>` sha256[..8] discriminators, filled in once the
// program is generated. Kept zeroed so a misconfigured build can never
// accidentally target the wrong instruction (isBagworkEscrowConfigured()
// gates all callers first).
const IX_DISC: Record<"create_bounty" | "redeem" | "refund", Buffer> = {
  create_bounty: Buffer.alloc(8),
  redeem: Buffer.alloc(8),
  refund: Buffer.alloc(8),
};

function u64le(v: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
}

export interface CreateBountyArgs {
  poster: PublicKey;
  bountyId: string;
  amountRaw: bigint;
  /** null = native SOL; otherwise the reward token's mint (USDC or any SPL). */
  mint: PublicKey | null;
  posterToken?: PublicKey; // SPL only — poster's ATA for `mint`
}

/** create_bounty(amount): poster funds the escrow vault (SOL or any SPL mint). */
export function ixCreateBounty(a: CreateBountyArgs): TransactionInstruction {
  requireConfigured();
  const escrow = deriveBountyEscrow(a.bountyId);
  const data = Buffer.concat([IX_DISC.create_bounty, u64le(a.amountRaw)]);
  const keys = !a.mint
    ? [
        { pubkey: escrow, isSigner: false, isWritable: true },
        { pubkey: a.poster, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ]
    : [
        { pubkey: escrow, isSigner: false, isWritable: true },
        { pubkey: a.poster, isSigner: true, isWritable: true },
        { pubkey: a.mint, isSigner: false, isWritable: false },
        {
          pubkey: a.posterToken ?? getAssociatedTokenAddressSync(a.mint, a.poster),
          isSigner: false,
          isWritable: true,
        },
        { pubkey: deriveBountyVaultToken(a.bountyId), isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ];
  return new TransactionInstruction({ programId: BAGWORK_ESCROW_PROGRAM_ID, keys, data });
}

export interface ReleaseArgs {
  signer: PublicKey; // poster (or Config authority) — releases to the worker
  bountyId: string;
  claimer: PublicKey;
  mint: PublicKey | null;
  claimerToken?: PublicKey;
}

/** redeem(): release the FULL reward from escrow to the worker. The SPL
 *  branch carries mint + system/ATA programs and a WRITABLE signer so the
 *  program can init_if_needed the claimer's ATA (first-time holders of a
 *  meme-coin reward have no token account yet; the signer pays rent). */
export function ixRedeem(a: ReleaseArgs): TransactionInstruction {
  requireConfigured();
  const escrow = deriveBountyEscrow(a.bountyId);
  const data = IX_DISC.redeem;
  const keys = !a.mint
    ? [
        { pubkey: escrow, isSigner: false, isWritable: true },
        { pubkey: a.signer, isSigner: true, isWritable: false },
        { pubkey: a.claimer, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ]
    : [
        { pubkey: escrow, isSigner: false, isWritable: true },
        { pubkey: a.signer, isSigner: true, isWritable: true },
        { pubkey: a.claimer, isSigner: false, isWritable: false },
        { pubkey: a.mint, isSigner: false, isWritable: false },
        { pubkey: deriveBountyVaultToken(a.bountyId), isSigner: false, isWritable: true },
        {
          pubkey: a.claimerToken ?? getAssociatedTokenAddressSync(a.mint, a.claimer),
          isSigner: false,
          isWritable: true,
        },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ];
  return new TransactionInstruction({ programId: BAGWORK_ESCROW_PROGRAM_ID, keys, data });
}

export interface RefundArgs {
  poster: PublicKey;
  bountyId: string;
  mint: PublicKey | null;
  posterToken?: PublicKey;
}

/** refund(): return the reward from escrow to the poster (cancel/expire).
 *  Poster is WRITABLE in both branches (receives lamports / pays or reclaims
 *  rent when the vault + Bounty PDA close). */
export function ixRefund(a: RefundArgs): TransactionInstruction {
  requireConfigured();
  const escrow = deriveBountyEscrow(a.bountyId);
  const data = IX_DISC.refund;
  const keys = !a.mint
    ? [
        { pubkey: escrow, isSigner: false, isWritable: true },
        { pubkey: a.poster, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ]
    : [
        { pubkey: escrow, isSigner: false, isWritable: true },
        { pubkey: a.poster, isSigner: true, isWritable: true },
        { pubkey: a.mint, isSigner: false, isWritable: false },
        { pubkey: deriveBountyVaultToken(a.bountyId), isSigner: false, isWritable: true },
        {
          pubkey: a.posterToken ?? getAssociatedTokenAddressSync(a.mint, a.poster),
          isSigner: false,
          isWritable: true,
        },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ];
  return new TransactionInstruction({ programId: BAGWORK_ESCROW_PROGRAM_ID, keys, data });
}

function requireConfigured() {
  if (!isBagworkEscrowConfigured()) throw new BagworkEscrowNotConfiguredError();
}

/* ── Client send (window bridge, mirrors escrow/useEscrow.sendInstructions) ── */

type WindowSigner = {
  address: string;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
};

function readWindowSigner(): WindowSigner | null {
  return (
    (globalThis as { __sigmaWalletSigner__?: WindowSigner | null })
      .__sigmaWalletSigner__ ?? null
  );
}

/**
 * Build → sign (Privy bridge) → send → confirm, exactly like the prediction
 * escrow flow. Client-only (needs window.__sigmaWalletSigner__). Returns the
 * confirmed signature for the follow-up mirror POST.
 */
export async function sendBountyTx(
  instructions: TransactionInstruction[],
  payerAddress: string
): Promise<string> {
  requireConfigured();
  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const bh = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: new PublicKey(payerAddress),
    recentBlockhash: bh.blockhash,
  });
  tx.add(
    ComputeBudgetProgram.setComputeUnitPrice({
      microLamports: getComputeUnitPriceMicroLamports(),
    }),
    ...instructions
  );
  const wsigner = readWindowSigner();
  if (!wsigner) throw new BagworkNoWalletError();
  const signed = await wsigner.signTransaction(tx);
  const signature = await connection.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  await connection.confirmTransaction(
    { signature, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight },
    "confirmed"
  );
  return signature;
}

/* ── Server verify (mirrors escrow/verifyTx.verifyPlaceBetTx) ──────────── */

export type DepositVerify =
  | { ok: true; poster: string; signature: string }
  | { ok: false; status: number; error: string; message: string };

/**
 * Verify a confirmed create_bounty signature server-side. Requirements:
 * tx landed without error, references the bounty-escrow program, is signed
 * by the expected poster wallet, AND writes to THIS bounty's escrow PDA
 * (deriveBountyEscrow(bountyId)) — so a signature for a different bounty,
 * or any unrelated program-touching tx, cannot mark this bounty FUNDED.
 *
 * ⚠️ Amount + mint are NOT yet decoded from the instruction data — that
 * decode is blocked on the real program IDL (discriminators are provisional).
 * It is a REQUIRED hardening step before mainnet: see BOUNTY_ESCROW_SPEC.md
 * §Post-build. Until then a poster could underfund their own bounty's PDA;
 * the PDA binding at least confines any such lie to the bounty they funded.
 */
export async function verifyBountyDeposit(
  signature: string,
  expected: { posterWallet: string; bountyId: string }
): Promise<DepositVerify> {
  if (!isBagworkEscrowConfigured()) {
    return {
      ok: false,
      status: 503,
      error: "ESCROW_NOT_DEPLOYED",
      message: "The bounty-escrow program is not deployed on this cluster.",
    };
  }
  let connection: Connection;
  try {
    connection = getConnection();
  } catch {
    return { ok: false, status: 502, error: "RPC_UNAVAILABLE", message: "Could not reach the RPC." };
  }
  try {
    const tx = await connection.getParsedTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx) return { ok: false, status: 400, error: "TX_NOT_FOUND", message: "Deposit transaction not found." };
    if (tx.meta?.err) return { ok: false, status: 400, error: "TX_FAILED", message: "Deposit transaction failed on-chain." };

    const keys = tx.transaction.message.accountKeys;
    const touchesProgram = keys.some(
      (k) => k.pubkey.toBase58() === BAGWORK_ESCROW_PROGRAM_ID.toBase58()
    );
    if (!touchesProgram)
      return { ok: false, status: 400, error: "WRONG_PROGRAM", message: "Signature does not reference bounty-escrow." };

    const escrowPda = deriveBountyEscrow(expected.bountyId).toBase58();
    const touchesThisBounty = keys.some((k) => k.pubkey.toBase58() === escrowPda);
    if (!touchesThisBounty)
      return { ok: false, status: 400, error: "WRONG_BOUNTY", message: "Signature does not fund this bounty's escrow." };

    const signedByPoster = keys.some(
      (k) => k.signer && k.pubkey.toBase58() === expected.posterWallet
    );
    if (!signedByPoster)
      return { ok: false, status: 400, error: "WRONG_SIGNER", message: "Deposit was not signed by the poster wallet." };

    return { ok: true, poster: expected.posterWallet, signature };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: "VERIFY_FAILED",
      message: err instanceof Error ? err.message : "Verification error.",
    };
  }
}

export type ProgramTxVerify =
  | { ok: true; signature: string }
  | { ok: false; status: number; error: string; message: string };

/**
 * Confirmed-tx check for release/refund signatures: landed without error,
 * references the bounty-escrow program, AND touches THIS bounty's escrow PDA
 * — so a signature from a different bounty (or this bounty's own public
 * deposit signature reused as "proof") cannot settle the ledger. The signer
 * varies by instruction (poster/authority for release, poster for refund),
 * so this intentionally does not constrain the signer — callers pair it with
 * their own DB-state guards, reject reuse of the bounty's known signatures,
 * and store the result @unique for idempotency.
 *
 * ⚠️ Instruction-level decode (redeem vs refund discriminator, recipient,
 * amount) is blocked on the real program IDL — REQUIRED before mainnet
 * (BOUNTY_ESCROW_SPEC.md §Post-build).
 */
export async function verifyBountyProgramTx(signature: string, bountyId: string): Promise<ProgramTxVerify> {
  if (!isBagworkEscrowConfigured()) {
    return {
      ok: false,
      status: 503,
      error: "ESCROW_NOT_DEPLOYED",
      message: "The bounty-escrow program is not deployed on this cluster.",
    };
  }
  let connection: Connection;
  try {
    connection = getConnection();
  } catch {
    return { ok: false, status: 502, error: "RPC_UNAVAILABLE", message: "Could not reach the RPC." };
  }
  try {
    const tx = await connection.getParsedTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx) return { ok: false, status: 400, error: "TX_NOT_FOUND", message: "Transaction not found." };
    if (tx.meta?.err) return { ok: false, status: 400, error: "TX_FAILED", message: "Transaction failed on-chain." };
    const keys = tx.transaction.message.accountKeys;
    const touches = keys.some((k) => k.pubkey.toBase58() === BAGWORK_ESCROW_PROGRAM_ID.toBase58());
    if (!touches)
      return { ok: false, status: 400, error: "WRONG_PROGRAM", message: "Signature does not reference bounty-escrow." };
    const escrowPda = deriveBountyEscrow(bountyId).toBase58();
    const touchesThisBounty = keys.some((k) => k.pubkey.toBase58() === escrowPda);
    if (!touchesThisBounty)
      return { ok: false, status: 400, error: "WRONG_BOUNTY", message: "Signature does not reference this bounty's escrow." };
    return { ok: true, signature };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: "VERIFY_FAILED",
      message: err instanceof Error ? err.message : "Verification error.",
    };
  }
}
