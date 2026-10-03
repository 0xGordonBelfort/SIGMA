// sigma-marketing wire format — instruction data, account-meta lists and
// account decoders for programs/sigma-marketing (and the PaperHandsRow decoder
// for programs/sigma-paperhands, which the sell path reads).
//
// Mirrors src/lib/solana/programs.ts: hand-rolled borsh + raw
// TransactionInstruction, no @coral-xyz/anchor on the client. Discriminators
// come from the shared SHA-256("global:<name>")[..8] helper rather than a
// pasted table so they cannot drift from the program.
//
// Argument order and account order below are the WIRE CONTRACT of
// docs/MARKETING_ALLOCATION_SPEC.md §2.2.3 (v2). Anchor matches accounts
// positionally, so a slot out of place does not fail as "missing account" — it
// binds the next pubkey onto the wrong constraint and fails with an unrelated
// error (see the program_data note in src/lib/escrow/programs.ts). Every
// builder here is therefore written against the spec's numbered list, in
// order, with the list quoted next to it.
//
// HOOKED TRANSFERS. Every instruction that moves the launch mint — claim,
// sweep, pay_paper_hands_tax — ends in a Token-2022 transfer that invokes the
// paper-hands hook, and the hook's accounts travel as REMAINING accounts after
// the named list. The builders here emit the named list only; the client
// appends the rest with `addExtraAccountMetasForExecute` (spec §7.2,
// src/lib/marketing/client/hookAccounts.ts) because resolving them reads the
// validation account over RPC, and building an instruction never touches an
// RPC here. A hooked instruction sent WITHOUT them fails in Token-2022, not in
// this program.
//
// ISOMORPHIC: the claim button, the sell path and the poll's publishSnapshot
// all build from here.

import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { accountDiscriminator, instructionDiscriminator } from "@/lib/solana/programs";
import { U64_MAX } from "@/lib/marketing/scoring";
import {
  MarketingProgramNotConfiguredError,
  PaperhandsProgramNotConfiguredError,
  SIGMA_MARKETING_PROGRAM_ID,
  SIGMA_PAPERHANDS_PROGRAM_ID,
  allocationPda,
  claimPda,
  configPda,
  isMarketingProgramConfigured,
  isPaperhandsProgramConfigured,
  paperHandsRowPda,
  programDataPda,
  vaultPda,
} from "@/lib/marketing/pda";
import type {
  AllocationAccount,
  ClaimAccount,
  MarketingConfigAccount,
  PaperHandsRowAccount,
} from "@/lib/marketing/types";

/* ── Borsh primitives (little-endian, Anchor wire format) ────────────── */

function u32le(v: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v, 0);
  return b;
}
function u64le(v: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v, 0);
  return b;
}
function boolByte(v: boolean): Buffer {
  return Buffer.from([v ? 1 : 0]);
}
function pubkeyBytes(p: PublicKey): Buffer {
  return Buffer.from(p.toBytes());
}
function disc(name: string): Buffer {
  return Buffer.from(instructionDiscriminator(name));
}

/* ── Range guards ────────────────────────────────────────────────────── */
//
// Each mirrors a program check. Refusing here means nobody signs a
// transaction the chain is certain to reject, and the error names the field
// instead of surfacing as an Anchor error code from a simulation log.

function assertIntRange(name: string, v: number, min: number, max: number): void {
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new Error(`${name} must be an integer in ${min}..${max}, got ${v}`);
  }
}

function assertU64(name: string, v: bigint): void {
  if (typeof v !== "bigint" || v < 0n || v > U64_MAX) {
    throw new Error(`${name} must be a u64 bigint, got ${String(v)}`);
  }
}

function assert32(name: string, b: Uint8Array): void {
  if (b.length !== 32) throw new Error(`${name} must be 32 bytes, got ${b.length}`);
}

function requireConfigured(): void {
  if (!isMarketingProgramConfigured()) throw new MarketingProgramNotConfiguredError();
}

/** The hooked instructions name the paper-hands program as an account, so a
 *  sentinel there would hand Anchor the System Program as `Program<SigmaPaperhands>`. */
function requireHookConfigured(): void {
  requireConfigured();
  if (!isPaperhandsProgramConfigured()) throw new PaperhandsProgramNotConfiguredError();
}

/* ── Instruction data encoders ───────────────────────────────────────── */
//
// Exported separately from the builders so the server can DECODE-and-compare
// a confirmed transaction's data against a re-encoding (the bagwork verify
// pattern) and so scripts/verify-marketing.ts can pin the byte lengths.
// `init_allocation` has no encoder: it is CPI-only from the launchpad
// (spec §2.2.3.2), so no client ever builds it.

/** initialize_config(authority: Pubkey) — 8 + 32 = 40 bytes. */
export function encodeInitializeConfig(authority: PublicKey): Buffer {
  return Buffer.concat([disc("initialize_config"), pubkeyBytes(authority)]);
}

/** set_authority(new_authority: Pubkey) — 40 bytes. */
export function encodeSetAuthority(newAuthority: PublicKey): Buffer {
  return Buffer.concat([disc("set_authority"), pubkeyBytes(newAuthority)]);
}

/** set_paused(paused: bool) — 9 bytes. */
export function encodeSetPaused(paused: boolean): Buffer {
  return Buffer.concat([disc("set_paused"), boolByte(paused)]);
}

export interface PublishSnapshotArgs {
  /** 32 bytes, non-zero — the zero root is the program's "no snapshot". */
  root: Uint8Array;
  totalPoints: bigint;
  participantCount: number;
}

/** publish_snapshot(root: [u8;32], total_points: u64, participant_count: u32)
 *  — 8 + 32 + 8 + 4 = 52 bytes. */
export function encodePublishSnapshot(a: PublishSnapshotArgs): Buffer {
  assert32("root", a.root);
  if (a.root.every((b) => b === 0)) throw new Error("root must not be all zeros");
  assertU64("totalPoints", a.totalPoints);
  if (a.totalPoints === 0n) throw new Error("totalPoints must be > 0");
  assertIntRange("participantCount", a.participantCount, 1, 0xffff_ffff);
  return Buffer.concat([
    disc("publish_snapshot"),
    Buffer.from(a.root),
    u64le(a.totalPoints),
    u32le(a.participantCount),
  ]);
}

export interface ClaimArgs {
  /** Millipoints from the snapshot leaf. */
  points: bigint;
  /** Sibling hashes bottom-up; empty for a single-participant snapshot. */
  proof: readonly Uint8Array[];
}

/** claim(points: u64, proof: Vec<[u8;32]>) — 8 + 8 + 4 + 32·n bytes. */
export function encodeClaim(a: ClaimArgs): Buffer {
  assertU64("points", a.points);
  if (a.points === 0n) throw new Error("points must be > 0");
  a.proof.forEach((node, i) => assert32(`proof[${i}]`, node));
  return Buffer.concat([
    disc("claim"),
    u64le(a.points),
    u32le(a.proof.length),
    ...a.proof.map((n) => Buffer.from(n)),
  ]);
}

/** sweep() — the bare 8-byte discriminator. */
export function encodeSweep(): Buffer {
  return disc("sweep");
}

/** pay_paper_hands_tax(excess: u64) — 8 + 8 = 16 bytes. `excess` is the
 *  amount ABOVE the free allowance being bought, not the tax; the program
 *  derives the tax (ceil 33%) and moves that. */
export function encodePayPaperHandsTax(excess: bigint): Buffer {
  assertU64("excess", excess);
  if (excess === 0n) throw new Error("excess must be > 0 (the program refuses NothingDue)");
  return Buffer.concat([disc("pay_paper_hands_tax"), u64le(excess)]);
}

/* ── Account metas ───────────────────────────────────────────────────── */

export type AccountKey = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const ro = (p: PublicKey): AccountKey => ({ pubkey: p, isSigner: false, isWritable: false });
const mut = (p: PublicKey): AccountKey => ({ pubkey: p, isSigner: false, isWritable: true });
const signer = (p: PublicKey): AccountKey => ({ pubkey: p, isSigner: true, isWritable: false });
const signerMut = (p: PublicKey): AccountKey => ({ pubkey: p, isSigner: true, isWritable: true });

/** The ATA of `owner` for `mint` under the given token program. Off-curve
 *  owners are allowed: the program's associated_token constraint is what
 *  validates the address, and a PDA-owned founder wallet must not make the
 *  client throw before the chain gets to say so. */
function ata(mint: PublicKey, owner: PublicKey, tokenProgram: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, true, tokenProgram);
}

/** §2.2.3.1 — config · payer · program · program_data · system_program. */
export function initializeConfigKeys(payer: PublicKey): AccountKey[] {
  return [
    mut(configPda()),
    signerMut(payer),
    ro(SIGMA_MARKETING_PROGRAM_ID),
    ro(programDataPda()),
    ro(SystemProgram.programId),
  ];
}

/** §2.2.3.1 AdminConfig — config (mut) · authority (signer). */
export function adminConfigKeys(authority: PublicKey): AccountKey[] {
  return [mut(configPda()), signer(authority)];
}

/** §2.2.3.3 — config · authority (signer) · allocation (mut). */
export function publishSnapshotKeys(authority: PublicKey, mint: PublicKey): AccountKey[] {
  return [ro(configPda()), signer(authority), mut(allocationPda(mint))];
}

export interface ClaimAccounts {
  mint: PublicKey;
  claimant: PublicKey;
  /** Token-2022 unless a test says otherwise: every marketing mint carries
   *  the paper-hands hook, and only Token-2022 mints can (init_allocation
   *  refuses any other token program). */
  tokenProgram?: PublicKey;
}

/** §2.2.3.4 — allocation · claim · mint · vault · claimant · claimant_token ·
 *  row · paperhands_program · token_program · associated_token_program ·
 *  system_program, PLUS the hook's accounts as remaining accounts (see header).
 *
 *  `row` (slot 6, writable) is the CLAIMANT's ["ph", mint, claimant] under the
 *  paper-hands program: the program CPIs `enroll(claim.claimed)` into it so
 *  the wallet is measured from this claim on. It is created on the first claim
 *  (init_if_needed inside the CPI, rent from the claimant), hence writable
 *  even when it does not exist yet. */
export function claimKeys(a: ClaimAccounts): AccountKey[] {
  const tokenProgram = a.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  const allocation = allocationPda(a.mint);
  return [
    mut(allocation),
    mut(claimPda(allocation, a.claimant)),
    ro(a.mint),
    mut(vaultPda(a.mint)),
    signerMut(a.claimant),
    mut(ata(a.mint, a.claimant, tokenProgram)),
    mut(paperHandsRowPda(a.mint, a.claimant)),
    ro(SIGMA_PAPERHANDS_PROGRAM_ID),
    ro(tokenProgram),
    ro(ASSOCIATED_TOKEN_PROGRAM_ID),
    ro(SystemProgram.programId),
  ];
}

export interface SweepAccounts {
  mint: PublicKey;
  /** allocation.founder — the ONLY account sweep can pay; read it from the
   *  decoded Allocation, never from user input. */
  founder: PublicKey;
  /** Whoever pays the founder-ATA rent if it does not exist yet. */
  caller: PublicKey;
  tokenProgram?: PublicKey;
}

/** §2.2.3.5 (as v1) — allocation · mint · vault · founder · founder_token ·
 *  caller · token_program · associated_token_program · system_program, PLUS
 *  the hook's remaining accounts (the vault → founder transfer is hooked; the
 *  source owner is the allocation PDA, which has no row, so the hook passes).
 *
 *  `founder` (slot 3, read-only) is the wallet itself, not just its ATA: the
 *  program's `init_if_needed` on founder_token CPIs into the ATA program with
 *  the wallet's AccountInfo, so it has to be an instruction account. Dropping
 *  it shifts every later slot one place — the ATA lands on
 *  `address = allocation.founder` and the sweep fails Unauthorized. */
export function sweepKeys(a: SweepAccounts): AccountKey[] {
  const tokenProgram = a.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  return [
    mut(allocationPda(a.mint)),
    ro(a.mint),
    mut(vaultPda(a.mint)),
    ro(a.founder),
    mut(ata(a.mint, a.founder, tokenProgram)),
    signerMut(a.caller),
    ro(tokenProgram),
    ro(ASSOCIATED_TOKEN_PROGRAM_ID),
    ro(SystemProgram.programId),
  ];
}

export interface PayPaperHandsTaxAccounts {
  mint: PublicKey;
  /** The claimant paying the tax — signs, and its ["claim", allocation, payer]
   *  must exist (NotAClaimant otherwise: a wallet that never claimed is never
   *  measured, so it has nothing to prepay). */
  payer: PublicKey;
  /** Defaults to the payer's ATA; pass the account the sell will move from
   *  when it is not the ATA, so the tax leaves the same account. */
  payerToken?: PublicKey;
  /** allocation.founder — read from the decoded Allocation, never from input. */
  founder: PublicKey;
  tokenProgram?: PublicKey;
}

/** §2.2.3.6 — allocation · mint · claim · payer · payer_token · founder ·
 *  founder_token · row · paperhands_program · token_program ·
 *  associated_token_program · system_program, PLUS the hook's remaining
 *  accounts for the payer_token → founder_token transfer (source owner =
 *  payer, whose row the grant just credited).
 *
 *  `allocation` and `claim` are read-only: the program signs the grant CPI
 *  with the allocation's seeds (no write) and only checks the claim exists.
 *  `row` (slot 7) is the PAYER's row, writable because grant_excess writes
 *  the allowance into it. */
export function payPaperHandsTaxKeys(a: PayPaperHandsTaxAccounts): AccountKey[] {
  const tokenProgram = a.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  const allocation = allocationPda(a.mint);
  return [
    ro(allocation),
    ro(a.mint),
    ro(claimPda(allocation, a.payer)),
    signerMut(a.payer),
    mut(a.payerToken ?? ata(a.mint, a.payer, tokenProgram)),
    ro(a.founder),
    mut(ata(a.mint, a.founder, tokenProgram)),
    mut(paperHandsRowPda(a.mint, a.payer)),
    ro(SIGMA_PAPERHANDS_PROGRAM_ID),
    ro(tokenProgram),
    ro(ASSOCIATED_TOKEN_PROGRAM_ID),
    ro(SystemProgram.programId),
  ];
}

/* ── Instruction builders ────────────────────────────────────────────── */
//
// Each throws MarketingProgramNotConfiguredError (and, for the hooked ones,
// PaperhandsProgramNotConfiguredError) when a program id is the sentinel, so
// no half-formed instruction addressed at the System Program can ever reach
// a wallet prompt.

export function ixInitializeConfig(a: { payer: PublicKey; authority: PublicKey }): TransactionInstruction {
  requireConfigured();
  return new TransactionInstruction({
    programId: SIGMA_MARKETING_PROGRAM_ID,
    keys: initializeConfigKeys(a.payer),
    data: encodeInitializeConfig(a.authority),
  });
}

export function ixSetAuthority(a: { authority: PublicKey; newAuthority: PublicKey }): TransactionInstruction {
  requireConfigured();
  return new TransactionInstruction({
    programId: SIGMA_MARKETING_PROGRAM_ID,
    keys: adminConfigKeys(a.authority),
    data: encodeSetAuthority(a.newAuthority),
  });
}

export function ixSetPaused(a: { authority: PublicKey; paused: boolean }): TransactionInstruction {
  requireConfigured();
  return new TransactionInstruction({
    programId: SIGMA_MARKETING_PROGRAM_ID,
    keys: adminConfigKeys(a.authority),
    data: encodeSetPaused(a.paused),
  });
}

export function ixPublishSnapshot(
  a: { authority: PublicKey; mint: PublicKey } & PublishSnapshotArgs
): TransactionInstruction {
  requireConfigured();
  return new TransactionInstruction({
    programId: SIGMA_MARKETING_PROGRAM_ID,
    keys: publishSnapshotKeys(a.authority, a.mint),
    data: encodePublishSnapshot(a),
  });
}

/** Named accounts only — append the hook's accounts before sending (header). */
export function ixClaim(a: ClaimAccounts & ClaimArgs): TransactionInstruction {
  requireHookConfigured();
  return new TransactionInstruction({
    programId: SIGMA_MARKETING_PROGRAM_ID,
    keys: claimKeys(a),
    data: encodeClaim(a),
  });
}

/** Named accounts only — append the hook's accounts before sending (header). */
export function ixSweep(a: SweepAccounts): TransactionInstruction {
  requireHookConfigured();
  return new TransactionInstruction({
    programId: SIGMA_MARKETING_PROGRAM_ID,
    keys: sweepKeys(a),
    data: encodeSweep(),
  });
}

/** Named accounts only — append the hook's accounts before sending (header). */
export function ixPayPaperHandsTax(a: PayPaperHandsTaxAccounts & { excess: bigint }): TransactionInstruction {
  requireHookConfigured();
  return new TransactionInstruction({
    programId: SIGMA_MARKETING_PROGRAM_ID,
    keys: payPaperHandsTaxKeys(a),
    data: encodePayPaperHandsTax(a.excess),
  });
}

/* ── Account decoders (state.rs field order, fixed offsets) ──────────── */
//
// Anchor allocates exactly 8 + INIT_SPACE and borsh has no padding, so every
// field sits at a fixed offset. Exact-length + discriminator checks make a
// layout drift or a wrong-account buffer decode to null instead of to stale
// trailing bytes (same stance as src/lib/solana/dexPoolDecode.ts).
//
// NOTE: "Config" and "Claim" discriminators collide with the same-named
// accounts of the launchpad/DEX/bounty programs — disambiguation is by owner.
// Callers fetching by address get the right program's account by construction
// (the PDA is derived under the right program id), but a getProgramAccounts
// scan must filter by owner.

const ALLOCATION_DISCRIMINATOR = accountDiscriminator("Allocation");
const CLAIM_DISCRIMINATOR = accountDiscriminator("Claim");
const CONFIG_DISCRIMINATOR = accountDiscriminator("Config");
const PAPERHANDS_ROW_DISCRIMINATOR = accountDiscriminator("PaperHandsRow");

/** Field offsets INCLUDING the 8-byte discriminator — the numbers a debugger
 *  shows on a raw account dump. Spec §2.2.2 order. Exported so the verify gate
 *  can assert the layout sums to ALLOCATION_ACCOUNT_LEN and matches the IDL. */
export const ALLOCATION_OFFSETS = {
  mint: 8, //              [32]
  founder: 40, //          [32]
  allocationBps: 72, //    u16
  reserved: 74, //         u64
  launchAt: 82, //         i64
  claimEnd: 90, //         i64
  taxEnd: 98, //           i64
  walletCapBps: 106, //    u16
  thresholdWallets: 108, //u16
  thresholdMet: 110, //    bool
  snapshotRoot: 111, //    [32]
  totalPoints: 143, //     u64
  participantCount: 151, //u32
  snapshotVersion: 155, // u32
  snapshotAt: 159, //      i64
  totalClaimed: 167, //    u64
  claimantCount: 175, //   u32
  swept: 179, //           bool
  vaultBump: 180, //       u8
  bump: 181, //            u8
} as const;
/** 8 + 174. */
export const ALLOCATION_ACCOUNT_LEN = 182;
/** 8 + 32 + 32 + 8 + 1. */
export const CLAIM_ACCOUNT_LEN = 81;
/** 8 + 32 + 1 + 1. */
export const CONFIG_ACCOUNT_LEN = 42;

/** Spec §2.1 order: mint · wallet · claimed · last_outflow_at ·
 *  window_outflow · prepaid_excess · bump. */
export const PAPERHANDS_ROW_OFFSETS = {
  mint: 8, //           [32]
  wallet: 40, //        [32]
  claimed: 72, //       u64
  lastOutflowAt: 80, // i64
  windowOutflow: 88, // u64
  prepaidExcess: 96, // u64
  bump: 104, //         u8
} as const;
/** 8 + 97. */
export const PAPERHANDS_ROW_ACCOUNT_LEN = 105;

function hasDiscriminator(bytes: Buffer, d: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) if (bytes[i] !== d[i]) return false;
  return true;
}

function toBuffer(data: Buffer | Uint8Array): Buffer {
  return Buffer.isBuffer(data) ? data : Buffer.from(data);
}

function pubkeyAt(b: Buffer, off: number): string {
  return new PublicKey(b.subarray(off, off + 32)).toBase58();
}

export function decodeAllocation(data: Buffer | Uint8Array): AllocationAccount | null {
  const b = toBuffer(data);
  if (b.length !== ALLOCATION_ACCOUNT_LEN) return null;
  if (!hasDiscriminator(b, ALLOCATION_DISCRIMINATOR)) return null;
  const o = ALLOCATION_OFFSETS;
  return {
    mint: pubkeyAt(b, o.mint),
    founder: pubkeyAt(b, o.founder),
    allocationBps: b.readUInt16LE(o.allocationBps),
    reserved: b.readBigUInt64LE(o.reserved),
    launchAt: b.readBigInt64LE(o.launchAt),
    claimEnd: b.readBigInt64LE(o.claimEnd),
    taxEnd: b.readBigInt64LE(o.taxEnd),
    walletCapBps: b.readUInt16LE(o.walletCapBps),
    thresholdWallets: b.readUInt16LE(o.thresholdWallets),
    thresholdMet: b[o.thresholdMet] === 1,
    snapshotRoot: b.subarray(o.snapshotRoot, o.snapshotRoot + 32).toString("hex"),
    totalPoints: b.readBigUInt64LE(o.totalPoints),
    participantCount: b.readUInt32LE(o.participantCount),
    snapshotVersion: b.readUInt32LE(o.snapshotVersion),
    snapshotAt: b.readBigInt64LE(o.snapshotAt),
    totalClaimed: b.readBigUInt64LE(o.totalClaimed),
    claimantCount: b.readUInt32LE(o.claimantCount),
    swept: b[o.swept] === 1,
    vaultBump: b[o.vaultBump]!,
    bump: b[o.bump]!,
  };
}

export function decodeClaim(data: Buffer | Uint8Array): ClaimAccount | null {
  const b = toBuffer(data);
  if (b.length !== CLAIM_ACCOUNT_LEN) return null;
  if (!hasDiscriminator(b, CLAIM_DISCRIMINATOR)) return null;
  return {
    allocation: pubkeyAt(b, 8),
    claimant: pubkeyAt(b, 40),
    claimed: b.readBigUInt64LE(72),
    bump: b[80]!,
  };
}

export function decodeMarketingConfig(data: Buffer | Uint8Array): MarketingConfigAccount | null {
  const b = toBuffer(data);
  if (b.length !== CONFIG_ACCOUNT_LEN) return null;
  if (!hasDiscriminator(b, CONFIG_DISCRIMINATOR)) return null;
  return { authority: pubkeyAt(b, 8), paused: b[40] === 1, bump: b[41]! };
}

/** A paper-hands row, or null for a wrong-length / wrong-type buffer. The
 *  ABSENCE of the account (getAccountInfo → null) is the "never claimed"
 *  signal and is the caller's to handle; this only decodes bytes. */
export function decodePaperHandsRow(data: Buffer | Uint8Array): PaperHandsRowAccount | null {
  const b = toBuffer(data);
  if (b.length !== PAPERHANDS_ROW_ACCOUNT_LEN) return null;
  if (!hasDiscriminator(b, PAPERHANDS_ROW_DISCRIMINATOR)) return null;
  const o = PAPERHANDS_ROW_OFFSETS;
  return {
    mint: pubkeyAt(b, o.mint),
    wallet: pubkeyAt(b, o.wallet),
    claimed: b.readBigUInt64LE(o.claimed),
    lastOutflowAt: b.readBigInt64LE(o.lastOutflowAt),
    windowOutflow: b.readBigUInt64LE(o.windowOutflow),
    prepaidExcess: b.readBigUInt64LE(o.prepaidExcess),
    bump: b[o.bump]!,
  };
}
