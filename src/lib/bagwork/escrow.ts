// Bag Work — bounty-escrow adapter (client build/send + server verify).
//
// REGENERATED 2026-07-11 from the BUILT program's IDL
// (programs/bounty-escrow → target/idl/bounty_escrow.json, copied alongside
// this file as ./bounty_escrow.json). Discriminators, account orders and
// argument layouts below are AUTHORITATIVE for program id
// 4vfxMzoTuaADDZB7yzVVNWh9ZdF5EJB1QNWJS4itD4BD — if the program changes,
// `anchor build` and regenerate. 27/27 localnet tests pass against these
// exact shapes (tests/bounty-escrow.test.ts).
//
// Conventions (matching the prediction-escrow seam):
//   • deposits/approvals/redeems/refunds are CLIENT-SIGNED via the shared
//     window.__sigmaWalletSigner__ Privy bridge — the server never signs
//     and holds no keypair;
//   • the server only VERIFIES the confirmed signature (now INCLUDING the
//     instruction decode: discriminator, bounty id, amount, winners, mint)
//     and mirrors a Prisma row (fail-closed), tx hash stored @unique;
//   • Anchor OPTIONAL accounts: a None slot is passed as the PROGRAM ID
//     (readonly, non-signer) — required because mandatory accounts follow.
//
// Trust model recap (see programs/bounty-escrow/src/lib.rs): approval is
// ON-CHAIN — approve_claim mints a ClaimTicket PDA and redeem pays ONLY that
// ticket's claimer; every bounty carries a required refund deadline (the
// poster/authority trust boundary, ≤ 1 year).
//
// Until NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID is set to the deployed program,
// isBagworkEscrowConfigured() is false and every build/send call throws
// BagworkEscrowNotConfiguredError, so no half-formed on-chain tx can ship.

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
import bs58 from "bs58";
import { USDC_MINT, SOLANA_RPC_URL, getConnection } from "@/lib/solanaConfig";
import { getComputeUnitPriceMicroLamports } from "@/lib/priorityFee";
import { pickProgramId } from "@/lib/solana/programIds";

/* ── Program id + config ─────────────────────────────────────────────── */

export const BAGWORK_ESCROW_PROGRAM_ID = new PublicKey(
  pickProgramId("NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID", process.env.NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID, process.env.NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID_MAINNET) ?? undefined ??
    PublicKey.default.toBase58()
);

export const BAGWORK_USDC_MINT = USDC_MINT;

/** True once a real bounty-escrow program id is configured for this cluster. */
export function isBagworkEscrowConfigured(): boolean {
  return !BAGWORK_ESCROW_PROGRAM_ID.equals(PublicKey.default);
}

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

/**
 * Broadcast SUCCEEDED but confirmation did not complete (RPC timeout,
 * blockhash expiry surfaced late, dropped websocket…). The transaction may
 * well have landed, so this carries the signature.
 *
 * Callers MUST NOT treat this as "the transaction failed" and re-sign: the
 * fund path re-signing on this error is how a second deposit gets broadcast
 * while the first is still settling, orphaning funds in the escrow PDA.
 * Check the signature's status first.
 */
export class BagworkEscrowUnconfirmedError extends Error {
  code = "TX_UNCONFIRMED";
  signature: string;
  constructor(signature: string, cause?: unknown) {
    super(
      `Transaction ${signature} was broadcast but not confirmed in time. ` +
        `Check its status before retrying — it may have succeeded.`
    );
    this.name = "BagworkEscrowUnconfirmedError";
    this.signature = signature;
    if (cause !== undefined) this.cause = cause;
  }
}

/* ── PDAs (mirror programs/bounty-escrow/src/constants.rs exactly) ─────── */

const CONFIG_SEED = Buffer.from("config");
const BOUNTY_SEED = Buffer.from("bounty");
const VAULT_SEED = Buffer.from("vault");
const CLAIM_SEED = Buffer.from("claim");

export function deriveEscrowConfig(): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync([CONFIG_SEED], BAGWORK_ESCROW_PROGRAM_ID);
  return pda;
}

/** The per-bounty escrow account (also the SOL vault — lamports ride on it). */
export function deriveBountyEscrow(bountyId: string): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [BOUNTY_SEED, Buffer.from(bountyId)],
    BAGWORK_ESCROW_PROGRAM_ID
  );
  return pda;
}

/** The SPL vault token account (authority = the bounty escrow PDA). */
export function deriveBountyVaultToken(bountyId: string): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [VAULT_SEED, deriveBountyEscrow(bountyId).toBuffer()],
    BAGWORK_ESCROW_PROGRAM_ID
  );
  return pda;
}

/** The on-chain approval ticket for (bounty, claimer). Its existence IS the
 *  approval; redeem pays only its recorded claimer and closes it. */
export function deriveClaimTicket(bountyId: string, claimer: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [CLAIM_SEED, deriveBountyEscrow(bountyId).toBuffer(), claimer.toBuffer()],
    BAGWORK_ESCROW_PROGRAM_ID
  );
  return pda;
}

/* ── Instruction encoders (REAL discriminators, from the built IDL) ────── */

const IX_DISC = {
  create_bounty: Buffer.from([122, 90, 14, 143, 8, 125, 200, 2]),
  approve_claim: Buffer.from([74, 228, 211, 63, 140, 255, 69, 210]),
  redeem: Buffer.from([184, 12, 86, 149, 70, 196, 97, 225]),
  refund: Buffer.from([2, 96, 183, 251, 63, 208, 46, 46]),
  close_bounty: Buffer.from([90, 33, 205, 110, 210, 22, 247, 49]),
} as const;

function u64le(v: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
}
function u16le(v: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v);
  return b;
}
function i64le(v: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(v);
  return b;
}
function borshString(s: string): Buffer {
  const bytes = Buffer.from(s, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(bytes.length);
  return Buffer.concat([len, bytes]);
}

type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
/** Anchor optional-account None: the program's own id, readonly. */
const NONE = (): Meta => ({
  pubkey: BAGWORK_ESCROW_PROGRAM_ID,
  isSigner: false,
  isWritable: false,
});
const ro = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: false });
const rw = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: true });
const sig = (pubkey: PublicKey, writable = true): Meta => ({ pubkey, isSigner: true, isWritable: writable });

export interface CreateBountyArgs {
  poster: PublicKey;
  bountyId: string;
  amountRaw: bigint;
  /** Winner slots (1–50) — each redeems floor(amount/winners). */
  winners: number;
  /** Unix seconds; REQUIRED by the program (> now, ≤ 1 year out). After it,
   *  refund turns permissionless and the authority may arbitrate. */
  refundAfter: number;
  /** null = native SOL; otherwise the reward token's mint (USDC or any SPL). */
  mint: PublicKey | null;
  posterToken?: PublicKey; // SPL only — poster's ATA for `mint`
}

/** create_bounty(bounty_id, amount, winners, refund_after) — poster funds the
 *  escrow atomically. IDL accounts: config, bounty, poster, mint?,
 *  poster_token?, vault_token?, token_program?, system_program. */
export function ixCreateBounty(a: CreateBountyArgs): TransactionInstruction {
  requireConfigured();
  const data = Buffer.concat([
    IX_DISC.create_bounty,
    borshString(a.bountyId),
    u64le(a.amountRaw),
    u16le(a.winners),
    i64le(BigInt(a.refundAfter)),
  ]);
  const keys: Meta[] = [
    ro(deriveEscrowConfig()),
    rw(deriveBountyEscrow(a.bountyId)),
    sig(a.poster),
    ...(a.mint
      ? [
          ro(a.mint),
          rw(a.posterToken ?? getAssociatedTokenAddressSync(a.mint, a.poster)),
          rw(deriveBountyVaultToken(a.bountyId)),
          ro(TOKEN_PROGRAM_ID),
        ]
      : [NONE(), NONE(), NONE(), NONE()]),
    ro(SystemProgram.programId),
  ];
  return new TransactionInstruction({ programId: BAGWORK_ESCROW_PROGRAM_ID, keys, data });
}

export interface ApproveClaimArgs {
  /** Poster (before the deadline) or the config authority (after it). */
  approver: PublicKey;
  bountyId: string;
  /** The winner's wallet — recorded on the ticket; the ONLY payable target. */
  claimer: PublicKey;
}

/** approve_claim() — consume a winner slot; mint the ClaimTicket that redeem
 *  pays against. IDL accounts: config, bounty, claimer, ticket, approver,
 *  system_program. */
export function ixApproveClaim(a: ApproveClaimArgs): TransactionInstruction {
  requireConfigured();
  const keys: Meta[] = [
    ro(deriveEscrowConfig()),
    rw(deriveBountyEscrow(a.bountyId)),
    ro(a.claimer),
    rw(deriveClaimTicket(a.bountyId, a.claimer)),
    sig(a.approver),
    ro(SystemProgram.programId),
  ];
  return new TransactionInstruction({
    programId: BAGWORK_ESCROW_PROGRAM_ID,
    keys,
    data: Buffer.from(IX_DISC.approve_claim),
  });
}

export interface RedeemArgs {
  bountyId: string;
  /** The ticket's recorded claimer — the only account the share can reach. */
  claimer: PublicKey;
  /** The bounty's poster (receives the closed ticket's rent). */
  poster: PublicKey;
  /** Whoever signs/cranks the tx (normally the claimer); pays the one-time
   *  ATA rent for first-time holders of an SPL reward. */
  payer: PublicKey;
  mint: PublicKey | null;
}

/** redeem() — PERMISSIONLESS settle of one approved ticket; pays the share to
 *  the ticket's claimer (SPL: into their ATA, created if missing). IDL
 *  accounts: bounty, ticket, poster, claimer, payer, mint?, vault_token?,
 *  claimer_token?, token_program?, associated_token_program?, system_program. */
export function ixRedeem(a: RedeemArgs): TransactionInstruction {
  requireConfigured();
  const keys: Meta[] = [
    rw(deriveBountyEscrow(a.bountyId)),
    rw(deriveClaimTicket(a.bountyId, a.claimer)),
    rw(a.poster),
    rw(a.claimer),
    sig(a.payer),
    ...(a.mint
      ? [
          ro(a.mint),
          rw(deriveBountyVaultToken(a.bountyId)),
          rw(getAssociatedTokenAddressSync(a.mint, a.claimer, true)),
          ro(TOKEN_PROGRAM_ID),
          ro(ASSOCIATED_TOKEN_PROGRAM_ID),
        ]
      : [NONE(), NONE(), NONE(), NONE(), NONE()]),
    ro(SystemProgram.programId),
  ];
  return new TransactionInstruction({
    programId: BAGWORK_ESCROW_PROGRAM_ID,
    keys,
    data: Buffer.from(IX_DISC.redeem),
  });
}

export interface RefundArgs {
  bountyId: string;
  /** Poster anytime; anyone once the deadline passed. */
  caller: PublicKey;
  /** The bounty's poster — the ONLY destination refunds can pay. */
  poster: PublicKey;
  mint: PublicKey | null;
  posterToken?: PublicKey;
}

/** refund() — return everything still in custody to the poster. IDL accounts:
 *  bounty, caller, poster, vault_token?, poster_token?, token_program?. */
export function ixRefund(a: RefundArgs): TransactionInstruction {
  requireConfigured();
  const keys: Meta[] = [
    rw(deriveBountyEscrow(a.bountyId)),
    sig(a.caller, false),
    rw(a.poster),
    ...(a.mint
      ? [
          rw(deriveBountyVaultToken(a.bountyId)),
          rw(a.posterToken ?? getAssociatedTokenAddressSync(a.mint, a.poster)),
          ro(TOKEN_PROGRAM_ID),
        ]
      : [NONE(), NONE(), NONE()]),
  ];
  return new TransactionInstruction({
    programId: BAGWORK_ESCROW_PROGRAM_ID,
    keys,
    data: Buffer.from(IX_DISC.refund),
  });
}

export interface CloseBountyArgs {
  bountyId: string;
  /** Poster, or the config authority as janitor. */
  caller: PublicKey;
  poster: PublicKey;
  mint: PublicKey | null;
  posterToken?: PublicKey;
}

/** close_bounty() — terminal-state cleanup: sweep SPL dust + close the vault
 *  (Released path) and close the Bounty account; rent + dust → poster. IDL
 *  accounts: config, bounty, caller, poster, vault_token?, poster_token?,
 *  token_program?. */
export function ixCloseBounty(a: CloseBountyArgs): TransactionInstruction {
  requireConfigured();
  const keys: Meta[] = [
    ro(deriveEscrowConfig()),
    rw(deriveBountyEscrow(a.bountyId)),
    sig(a.caller, false),
    rw(a.poster),
    ...(a.mint
      ? [
          rw(deriveBountyVaultToken(a.bountyId)),
          rw(a.posterToken ?? getAssociatedTokenAddressSync(a.mint, a.poster)),
          ro(TOKEN_PROGRAM_ID),
        ]
      : [NONE(), NONE(), NONE()]),
  ];
  return new TransactionInstruction({
    programId: BAGWORK_ESCROW_PROGRAM_ID,
    keys,
    data: Buffer.from(IX_DISC.close_bounty),
  });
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
  // The transaction is ALREADY BROADCAST at this point. If confirmation
  // throws, the old code let that error propagate and the signature was
  // lost — so a fund retry re-signed a brand-new deposit while the first
  // may have been settling, orphaning SOL in the escrow PDA. Surface the
  // signature instead so callers can check status rather than re-sign.
  let conf: Awaited<ReturnType<Connection["confirmTransaction"]>>;
  try {
    conf = await connection.confirmTransaction(
      { signature, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight },
      "confirmed"
    );
  } catch (e) {
    throw new BagworkEscrowUnconfirmedError(signature, e);
  }
  // A transaction can CONFIRM and still have FAILED on chain (e.g. a redeem
  // landing just after the poster's refund). confirmTransaction does not
  // throw for that — it reports it in value.err. Returning the signature
  // here used to let callers stash a dead signature as "money moved" and
  // resend it forever. Same check as useEscrow / useDiamondSettlement.
  if (conf.value.err) {
    throw new BagworkEscrowTxError({
      message: `Transaction failed on-chain: ${JSON.stringify(conf.value.err)}`,
      code: "TX_FAILED",
    });
  }
  return signature;
}

/* ── Server verify (mirrors escrow/verifyTx.verifyPlaceBetTx) ──────────── */

/** Locate this program's instruction in a confirmed tx and return its raw
 *  data + ordered account keys. Works on parsed txs: unknown programs come
 *  back as PartiallyDecodedInstruction { programId, accounts, data(base58) }.
 *  When `wantDisc` is given, returns the FIRST ix whose discriminator matches
 *  (so a batched multi-instruction tx can't slip a different call past us). */
function findProgramInstruction(
  tx: NonNullable<Awaited<ReturnType<Connection["getParsedTransaction"]>>>,
  wantDisc?: Buffer
): { data: Buffer; accounts: PublicKey[] } | null {
  const all = [
    ...tx.transaction.message.instructions,
    ...(tx.meta?.innerInstructions?.flatMap((i) => i.instructions) ?? []),
  ];
  for (const ix of all) {
    if (!("data" in ix)) continue; // parsed (known-program) ix — not ours
    if (ix.programId.toBase58() !== BAGWORK_ESCROW_PROGRAM_ID.toBase58()) continue;
    let data: Buffer;
    try {
      data = Buffer.from(bs58.decode(ix.data));
    } catch {
      continue;
    }
    if (wantDisc && !(data.length >= 8 && data.subarray(0, 8).equals(wantDisc))) continue;
    return { data, accounts: ix.accounts };
  }
  return null;
}

export type DepositVerify =
  | { ok: true; poster: string; signature: string; /** on-chain refund_after (unix s) */ refundAfter: number }
  | { ok: false; status: number; error: string; message: string };

/* ── On-chain Bounty account read (programs/bounty-escrow/src/state.rs) ──
 * Borsh layout after the 8-byte Anchor discriminator:
 *   poster Pubkey · mint Option<Pubkey> · amount u64 · share u64 ·
 *   winners u16 · approved u16 · paid u16 · state u8 (Funded|Released|Refunded) ·
 *   refund_after i64 · rent_reserve u64 · bump u8 · bounty_id String */

const BOUNTY_ACCOUNT_DISC = Buffer.from([237, 16, 105, 198, 19, 69, 242, 234]);
const BOUNTY_STATES = ["Funded", "Released", "Refunded"] as const;

export interface OnChainBounty {
  poster: string;
  /** null = native SOL */
  mint: string | null;
  amount: bigint;
  share: bigint;
  winners: number;
  approved: number;
  paid: number;
  state: (typeof BOUNTY_STATES)[number];
  /** unix seconds — after it, refund is permissionless */
  refundAfter: number;
}

export function decodeBountyAccount(data: Buffer): OnChainBounty | null {
  if (data.length < 8 + 32 + 1 || !data.subarray(0, 8).equals(BOUNTY_ACCOUNT_DISC)) return null;
  let off = 8;
  const poster = new PublicKey(data.subarray(off, off + 32)).toBase58();
  off += 32;
  const tag = data.readUInt8(off);
  off += 1;
  let mint: string | null = null;
  if (tag === 1) {
    mint = new PublicKey(data.subarray(off, off + 32)).toBase58();
    off += 32;
  } else if (tag !== 0) {
    return null;
  }
  if (data.length < off + 8 + 8 + 2 + 2 + 2 + 1 + 8) return null;
  const amount = data.readBigUInt64LE(off);
  off += 8;
  const share = data.readBigUInt64LE(off);
  off += 8;
  const winners = data.readUInt16LE(off);
  off += 2;
  const approved = data.readUInt16LE(off);
  off += 2;
  const paid = data.readUInt16LE(off);
  off += 2;
  const state = BOUNTY_STATES[data.readUInt8(off)];
  off += 1;
  if (!state) return null;
  const refundAfter = Number(data.readBigInt64LE(off));
  return { poster, mint, amount, share, winners, approved, paid, state, refundAfter };
}

/**
 * The bounty-escrow program is built on anchor_spl::token (the CLASSIC SPL
 * Token program) — every builder above passes TOKEN_PROGRAM_ID. A Token-2022
 * mint (every v3 split launch) fails the program's Mint/TokenAccount owner
 * checks, so a bounty funded in one can never be created on chain. Until the
 * program is ported to token_interface, callers use this to keep such mints
 * out of the reward picker and the create route. Returns the subset of
 * `mints` owned by the classic Token program. THROWS on an RPC failure.
 */
export async function classicSplMints(
  mints: string[],
  connection: Connection = getConnection()
): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < mints.length; i += 100) {
    const chunk = mints.slice(i, i + 100);
    const infos = await connection.getMultipleAccountsInfo(
      chunk.map((m) => new PublicKey(m)),
      "confirmed"
    );
    infos.forEach((info, j) => {
      if (info && info.owner.equals(TOKEN_PROGRAM_ID)) out.add(chunk[j]);
    });
  }
  return out;
}

/**
 * Read + decode the Bounty PDA. Returns null when the account does not exist
 * (never created, or closed) or is not this program's. THROWS on an RPC
 * failure — callers decide whether an outage fails open or closed.
 */
export async function readBountyOnChain(
  bountyId: string,
  connection: Connection = getConnection()
): Promise<OnChainBounty | null> {
  const info = await connection.getAccountInfo(deriveBountyEscrow(bountyId), "confirmed");
  if (!info || !info.owner.equals(BAGWORK_ESCROW_PROGRAM_ID)) return null;
  return decodeBountyAccount(Buffer.from(info.data));
}

/**
 * Verify a confirmed create_bounty signature server-side. Fully decoded
 * against the built IDL: the tx must have landed without error, carry a
 * create_bounty instruction of THIS program, whose decoded args match the
 * bounty id, the EXACT reward amount (base units) and winner count from the
 * DB row, whose mint account matches the stored reward mint (program-id
 * placeholder = native SOL), whose bounty PDA is this bounty's, and which
 * the poster's wallet signed. A poster can no longer under-fund or
 * mis-configure their own escrow and have the row marked FUNDED.
 */
export async function verifyBountyDeposit(
  signature: string,
  expected: {
    posterWallet: string;
    bountyId: string;
    amountRaw: bigint;
    winners: number;
    /** null = native SOL */
    mint: string | null;
  }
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
    // COMMITMENT IS "confirmed", NOT "finalized" — and so is the settle
    // verifier further down this file, getConnection()'s own default
    // (solanaConfig.ts) and the prediction-escrow verifier
    // (src/lib/escrow/verifyTx.ts). Known consequence: a create_bounty that
    // is confirmed and then orphaned would leave this row FUNDED over an
    // empty escrow PDA. Accepted deliberately — "finalized" would make every
    // poster wait past finalization after their wallet already reported
    // success, turning a common case into TX_NOT_FOUND to defend against a
    // reorg no caller can induce. Nothing reconciles the mirror if it happens.
    const tx = await connection.getParsedTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx) return { ok: false, status: 400, error: "TX_NOT_FOUND", message: "Deposit transaction not found." };
    if (tx.meta?.err) return { ok: false, status: 400, error: "TX_FAILED", message: "Deposit transaction failed on-chain." };

    const ix = findProgramInstruction(tx);
    if (!ix)
      return { ok: false, status: 400, error: "WRONG_PROGRAM", message: "Signature does not reference bounty-escrow." };

    // Discriminator + args: bounty_id (borsh string) · amount u64 · winners u16 · refund_after i64
    // ⚠️ refund_after is SKIPPED, not verified — it is only counted in the
    // length check below. The client picks the value (the server merely
    // SUGGESTS now + refundDays via GET /bounties/[id]/escrow), so the
    // on-chain deadline can be shorter than the refundDays the listing
    // advertises, and after it the program's refund turns permissionless
    // (lib.rs:396-402) while workers are still mid-task. Binding it needs
    // refundDays passed in from the route — escrow.ts is client-bundled and
    // cannot read the row itself. See src/app/audit/findings.ts ("does not
    // bind the on-chain refund_after") for the full spec and why the slack
    // window has to be generous.
    if (ix.data.length < 8 + 4 || !ix.data.subarray(0, 8).equals(IX_DISC.create_bounty))
      return { ok: false, status: 400, error: "WRONG_INSTRUCTION", message: "Signature is not a create_bounty transaction." };
    let off = 8;
    const idLen = ix.data.readUInt32LE(off);
    off += 4;
    if (idLen > 64 || ix.data.length < off + idLen + 8 + 2 + 8)
      return { ok: false, status: 400, error: "MALFORMED_IX", message: "Deposit instruction data is malformed." };
    const txBountyId = ix.data.subarray(off, off + idLen).toString("utf8");
    off += idLen;
    const txAmount = ix.data.readBigUInt64LE(off);
    off += 8;
    const txWinners = ix.data.readUInt16LE(off);

    if (txBountyId !== expected.bountyId)
      return { ok: false, status: 400, error: "WRONG_BOUNTY", message: "Signature funds a different bounty." };
    if (txAmount !== expected.amountRaw)
      return {
        ok: false,
        status: 400,
        error: "WRONG_AMOUNT",
        message: `Deposit amount ${txAmount} does not match the bounty's reward ${expected.amountRaw}.`,
      };
    if (txWinners !== expected.winners)
      return { ok: false, status: 400, error: "WRONG_WINNERS", message: "Deposit winner count does not match the bounty." };

    // Mint = instruction account #3 (config, bounty, poster, mint?…); the
    // program-id placeholder means None = native SOL.
    const mintKey = ix.accounts[3]?.toBase58() ?? null;
    const txMint = mintKey === BAGWORK_ESCROW_PROGRAM_ID.toBase58() ? null : mintKey;
    if (txMint !== expected.mint)
      return { ok: false, status: 400, error: "WRONG_MINT", message: "Deposit currency does not match the bounty's reward mint." };

    // Belt & braces: the bounty PDA account must be this bounty's.
    const escrowPda = deriveBountyEscrow(expected.bountyId).toBase58();
    if (ix.accounts[1]?.toBase58() !== escrowPda)
      return { ok: false, status: 400, error: "WRONG_BOUNTY", message: "Signature does not fund this bounty's escrow." };

    const signedByPoster = tx.transaction.message.accountKeys.some(
      (k) => k.signer && k.pubkey.toBase58() === expected.posterWallet
    );
    if (!signedByPoster)
      return { ok: false, status: 400, error: "WRONG_SIGNER", message: "Deposit was not signed by the poster wallet." };

    // A [create_bounty, refund] transaction lands, passes every check above,
    // and leaves an EMPTY escrow. The signature alone is not custody proof.
    if (findProgramInstruction(tx, IX_DISC.refund))
      return {
        ok: false,
        status: 400,
        error: "DEPOSIT_REFUNDED",
        message: "That transaction also refunded the escrow — nothing is in custody.",
      };

    // Chain truth: the Bounty account must exist NOW, still Funded, holding
    // exactly this reward. Catches a refund sent after the deposit (directly
    // through the program) before the row is ever marked FUNDED.
    const onChain = await readBountyOnChain(expected.bountyId, connection);
    if (!onChain)
      return {
        ok: false,
        status: 409,
        error: "ESCROW_NOT_FOUND",
        message: "The bounty's escrow account isn't on chain yet — try again in a moment.",
      };
    if (onChain.state !== "Funded")
      return {
        ok: false,
        status: 409,
        error: "DEPOSIT_REFUNDED",
        message: "The escrow is no longer funded on chain.",
      };
    if (
      onChain.amount !== expected.amountRaw ||
      onChain.winners !== expected.winners ||
      (onChain.mint ?? null) !== expected.mint ||
      onChain.poster !== expected.posterWallet
    )
      return {
        ok: false,
        status: 400,
        error: "ESCROW_MISMATCH",
        message: "The on-chain escrow does not match this bounty's reward.",
      };

    return { ok: true, poster: expected.posterWallet, signature, refundAfter: onChain.refundAfter };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: "VERIFY_FAILED",
      message: err instanceof Error ? err.message : "Verification error.",
    };
  }
}

export type TicketVerify =
  | { ok: true }
  | { ok: false; status: number; error: string; message: string };

/**
 * Server-side check that the ON-CHAIN approval ticket exists for
 * (bounty, claimer) — stronger than verifying a signature: it reads the
 * current chain state, so there is no replay surface and no schema change.
 * The approve route calls this before flipping a claim APPROVED on a
 * really-funded bounty, keeping the DB a strict mirror of custody truth.
 */
export async function verifyClaimTicketOnChain(
  bountyId: string,
  claimerWallet: string
): Promise<TicketVerify> {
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
    const ticket = deriveClaimTicket(bountyId, new PublicKey(claimerWallet));
    const info = await connection.getAccountInfo(ticket, "confirmed");
    if (!info || !info.owner.equals(BAGWORK_ESCROW_PROGRAM_ID)) {
      return {
        ok: false,
        status: 409,
        error: "TICKET_NOT_ONCHAIN",
        message: "The on-chain approval hasn't landed yet — sign the approval transaction first.",
      };
    }
    return { ok: true };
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
 * Confirmed-tx check for settle signatures, discriminator-aware: the tx must
 * have landed, carry an instruction of THIS program whose discriminator
 * matches the expected kind (redeem vs refund — so a refund signature can't
 * settle a share and vice versa), and references THIS bounty's escrow PDA in
 * the CANONICAL slot (account #0), not just anywhere.
 *
 * `bind` ties the (public) signature to the specific caller so a co-winner
 * can't replay someone else's confirmed redeem sig into their own settle:
 *   • redeem — `bind.claimerWallet` must equal the tx's ticket account (#1 =
 *     the ClaimTicket PDA for this bounty+claimer) AND its claimer account
 *     (#3). A stranger's redeem sig carries a different ticket → rejected.
 *   • refund — `bind.posterWallet` must equal the poster account (#2).
 */
export async function verifyBountyProgramTx(
  signature: string,
  bountyId: string,
  kind: "redeem" | "refund",
  bind?: { claimerWallet?: string; posterWallet?: string }
): Promise<ProgramTxVerify> {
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

    // Match the ix by discriminator (a refund sig can't pose as a redeem).
    const ix = findProgramInstruction(tx, IX_DISC[kind]);
    if (!ix)
      return {
        ok: false,
        status: 400,
        error: "WRONG_INSTRUCTION",
        message: `Signature does not carry a bounty-escrow ${kind} instruction.`,
      };

    // Bounty PDA is account #0 for BOTH redeem and refund — pin it there.
    const escrowPda = deriveBountyEscrow(bountyId).toBase58();
    if (ix.accounts[0]?.toBase58() !== escrowPda)
      return { ok: false, status: 400, error: "WRONG_BOUNTY", message: "Signature does not reference this bounty's escrow." };

    if (kind === "redeem" && bind?.claimerWallet) {
      // Ticket = account #1, claimer = account #3 (see ixRedeem).
      const ticket = deriveClaimTicket(bountyId, new PublicKey(bind.claimerWallet)).toBase58();
      if (ix.accounts[1]?.toBase58() !== ticket || ix.accounts[3]?.toBase58() !== bind.claimerWallet)
        return {
          ok: false,
          status: 400,
          error: "SIGNATURE_NOT_YOURS",
          message: "That payout signature settled a different winner's share.",
        };
    }
    if (kind === "refund" && bind?.posterWallet) {
      // Poster = account #2 (see ixRefund).
      if (ix.accounts[2]?.toBase58() !== bind.posterWallet)
        return {
          ok: false,
          status: 400,
          error: "SIGNATURE_NOT_YOURS",
          message: "That refund signature returned funds to a different poster.",
        };
    }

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
