// sigma-gold wire format — instruction data, account-meta lists, account
// decoders and the accumulator arithmetic the UI quotes with
// (docs/TOKEN_CONTRACTS_SPEC.md §3).
//
// Mirrors src/lib/marketing/onchain/encode.ts: hand-rolled borsh + raw
// TransactionInstruction, no @coral-xyz/anchor on the client. Discriminators
// come from the shared SHA-256 helpers so they cannot drift from the program.
// Account order below is the IDL's (target/idl/sigma_gold.json), pinned by
// scripts/verify-gold.ts slot by slot — Anchor matches positionally, so a slot
// out of place binds the next pubkey onto the wrong constraint.
//
// `initialize` has no encoder: it is CPI-only from the launchpad's
// `create_launch_gold` (src/lib/gold/launch.ts builds THAT).
//
// ISOMORPHIC: the token page, the dashboard and the gate all build from here.

import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { accountDiscriminator, deriveCreatorHandoff, instructionDiscriminator } from "@/lib/solana/programs";
import {
  GoldProgramNotConfiguredError,
  SIGMA_GOLD_PROGRAM_ID,
  goldConfigPda,
  goldVaultPda,
  holderStatePda,
  isGoldProgramConfigured,
} from "@/lib/gold/pda";

/* ── The numbers (programs/sigma-gold/src/constants.rs) ──────────────── */

/** `acc_per_share` is lamports-per-base-unit × 2^64. */
export const ACC_PRECISION = 1n << 64n;
export const SECONDS_PER_HOUR = 3_600;
export const SECONDS_PER_DAY = 86_400;
export const MAX_HOUR_UTC = 23;

/* ── Pure arithmetic, transcribed from math.rs ───────────────────────── */

/** `[hour:00:00, hour+1:00:00)` UTC by wall clock. Pinned to the Rust
 *  function on the same vectors by scripts/verify-gold.ts. */
export function isGoldHour(nowSecs: number | bigint, hourUtc: number): boolean {
  if (!hasGoldHour(hourUtc)) return false;
  const now = BigInt(nowSecs);
  const day = BigInt(SECONDS_PER_DAY);
  const secsToday = ((now % day) + day) % day; // rem_euclid
  return Number(secsToday / BigInt(SECONDS_PER_HOUR)) === hourUtc;
}

/** Is `hourUtc` a real hour (0–23)? Anything else — 255 on chain — is "no
 *  hour": never printed as a time, never counted down to, never a waiver. */
export function hasGoldHour(hourUtc: number): boolean {
  return Number.isInteger(hourUtc) && hourUtc >= 0 && hourUtc <= MAX_HOUR_UTC;
}

/** Seconds until the NEXT start of `hourUtc`, or 0 while inside it.
 *  Only meaningful for a real hour: check `hasGoldHour` first — for "no
 *  hour" (255) the figure is not a countdown to anything. */
export function secondsUntilGoldHour(nowSecs: number, hourUtc: number): number {
  if (isGoldHour(nowSecs, hourUtc)) return 0;
  const secsToday = ((nowSecs % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY;
  const start = hourUtc * SECONDS_PER_HOUR;
  return start > secsToday ? start - secsToday : SECONDS_PER_DAY - secsToday + start;
}

/* ── Account layouts (state.rs field order; the DEX reads the same offsets) ── */

export const GOLD_CONFIG_ACCOUNT_LEN = 151;
export const GOLD_CONFIG_OFFSETS = {
  mint: 8,
  creator: 40,
  hourUtc: 72,
  quoteMint: 73, // Pubkey; the zero key means lamports (fixed-width on purpose — see state.rs)
  accPerShare: 105, // u128
  eligibleSupply: 121,
  totalReflected: 129,
  accounted: 137,
  holders: 145, // u32
  bump: 149,
  vaultBump: 150,
} as const;

export const HOLDER_STATE_ACCOUNT_LEN = 73;
export const HOLDER_STATE_OFFSETS = {
  wallet: 8,
  trackedBalance: 40,
  accPaid: 48, // u128
  pending: 64,
  bump: 72,
} as const;

/* ── PaperHandsRow — the composite hook's claimant row (pivot §6.3, Stream G) ──
 * 8 + 32 + 32 + 8 + 8 + 8 + 8 + 8 + 1 = 113 bytes, state.rs field order:
 * mint · wallet · claimed · first_claim_at · last_outflow_at · window_outflow ·
 * prepaid_excess · bump. `first_claim_at` is the 7-day tax period's anchor
 * (O11: from the wallet's FIRST claim, set once by enroll_allocation). */
export const PAPERHANDS_ROW_ACCOUNT_LEN = 113;
export const PAPERHANDS_ROW_OFFSETS = {
  mint: 8,
  wallet: 40,
  claimed: 72,
  firstClaimAt: 80, // i64
  lastOutflowAt: 88, // i64
  windowOutflow: 96,
  prepaidExcess: 104,
  bump: 112,
} as const;
/** sha256("account:PaperHandsRow")[..8] — the IDL's and Stream G's figure. */
export const PAPERHANDS_ROW_DISCRIMINATOR = Uint8Array.from([140, 56, 121, 173, 249, 65, 151, 235]);

export interface PaperHandsRowAccount {
  mint: PublicKey;
  wallet: PublicKey;
  /** Cumulative allocation claimed — the 20% free amount's base. */
  claimed: bigint;
  /** Unix seconds of the first claim; the tax period runs 7 d from here. */
  firstClaimAt: bigint;
  /** 0 = no window yet. */
  lastOutflowAt: bigint;
  windowOutflow: bigint;
  prepaidExcess: bigint;
  bump: number;
}

export interface GoldConfigAccount {
  mint: PublicKey;
  creator: PublicKey;
  hourUtc: number;
  /** null = lamports (every market in this release). */
  quoteMint: PublicKey | null;
  accPerShare: bigint;
  eligibleSupply: bigint;
  totalReflected: bigint;
  accounted: bigint;
  holders: number;
  bump: number;
  vaultBump: number;
}

export interface HolderStateAccount {
  wallet: PublicKey;
  trackedBalance: bigint;
  accPaid: bigint;
  pending: bigint;
  bump: number;
}

const GOLD_CONFIG_DISC = Buffer.from(accountDiscriminator("GoldConfig"));
const HOLDER_STATE_DISC = Buffer.from(accountDiscriminator("HolderState"));

function u128le(b: Buffer, off: number): bigint {
  return b.readBigUInt64LE(off) + (b.readBigUInt64LE(off + 8) << 64n);
}

/** Decode a GoldConfig; null on a length or discriminator mismatch (a
 *  wrong-account buffer must not decode as a config). */
export function decodeGoldConfig(data: Buffer | Uint8Array): GoldConfigAccount | null {
  const b = Buffer.from(data);
  if (b.length !== GOLD_CONFIG_ACCOUNT_LEN || !b.subarray(0, 8).equals(GOLD_CONFIG_DISC)) return null;
  const o = GOLD_CONFIG_OFFSETS;
  const quote = new PublicKey(b.subarray(o.quoteMint, o.quoteMint + 32));
  return {
    mint: new PublicKey(b.subarray(o.mint, o.mint + 32)),
    creator: new PublicKey(b.subarray(o.creator, o.creator + 32)),
    hourUtc: b[o.hourUtc]!,
    quoteMint: quote.equals(PublicKey.default) ? null : quote,
    accPerShare: u128le(b, o.accPerShare),
    eligibleSupply: b.readBigUInt64LE(o.eligibleSupply),
    totalReflected: b.readBigUInt64LE(o.totalReflected),
    accounted: b.readBigUInt64LE(o.accounted),
    holders: b.readUInt32LE(o.holders),
    bump: b[o.bump]!,
    vaultBump: b[o.vaultBump]!,
  };
}

/** A paper-hands row, or null for a wrong-length / wrong-type buffer. The
 *  ABSENCE of the account is the "never claimed" signal and is the caller's. */
export function decodePaperHandsRow(data: Buffer | Uint8Array): PaperHandsRowAccount | null {
  const b = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (b.length !== PAPERHANDS_ROW_ACCOUNT_LEN) return null;
  for (let i = 0; i < 8; i++) if (b[i] !== PAPERHANDS_ROW_DISCRIMINATOR[i]) return null;
  const o = PAPERHANDS_ROW_OFFSETS;
  return {
    mint: new PublicKey(b.subarray(o.mint, o.mint + 32)),
    wallet: new PublicKey(b.subarray(o.wallet, o.wallet + 32)),
    claimed: b.readBigUInt64LE(o.claimed),
    firstClaimAt: b.readBigInt64LE(o.firstClaimAt),
    lastOutflowAt: b.readBigInt64LE(o.lastOutflowAt),
    windowOutflow: b.readBigUInt64LE(o.windowOutflow),
    prepaidExcess: b.readBigUInt64LE(o.prepaidExcess),
    bump: b[o.bump]!,
  };
}

export function decodeHolderState(data: Buffer | Uint8Array): HolderStateAccount | null {
  const b = Buffer.from(data);
  if (b.length !== HOLDER_STATE_ACCOUNT_LEN || !b.subarray(0, 8).equals(HOLDER_STATE_DISC)) return null;
  const o = HOLDER_STATE_OFFSETS;
  return {
    wallet: new PublicKey(b.subarray(o.wallet, o.wallet + 32)),
    trackedBalance: b.readBigUInt64LE(o.trackedBalance),
    accPaid: u128le(b, o.accPaid),
    pending: b.readBigUInt64LE(o.pending),
    bump: b[o.bump]!,
  };
}

/** What `sync` would fold right now: the vault's lamports above its rent
 *  floor that the config has not accounted for. Zero when nobody is enrolled
 *  (the income WAITS, it is not lost). */
export function unsyncedIncome(config: GoldConfigAccount, vaultLamports: bigint, rentFloor: bigint): bigint {
  const available = vaultLamports > rentFloor ? vaultLamports - rentFloor : 0n;
  return available > config.accounted ? available - config.accounted : 0n;
}

/** The index after a `sync` at this vault balance. */
export function projectedAccPerShare(config: GoldConfigAccount, vaultLamports: bigint, rentFloor: bigint): bigint {
  if (config.eligibleSupply === 0n) return config.accPerShare;
  const delta = unsyncedIncome(config, vaultLamports, rentFloor);
  return config.accPerShare + (delta * ACC_PRECISION) / config.eligibleSupply;
}

/** What `claim` would pay this holder right now, to the lamport: pending +
 *  tracked × (projected index − paid index) / 2^64, floored exactly as the
 *  program floors — the same arithmetic as math.rs `sync` + `checkpoint`. */
export function claimableLamports(
  config: GoldConfigAccount,
  holder: HolderStateAccount,
  vaultLamports: bigint,
  rentFloor: bigint
): bigint {
  const acc = projectedAccPerShare(config, vaultLamports, rentFloor);
  const earned = acc > holder.accPaid ? (holder.trackedBalance * (acc - holder.accPaid)) / ACC_PRECISION : 0n;
  return holder.pending + earned;
}

/** The unsynced part that NO current holder is eligible for. With
 *  `eligible_supply == 0` the program's `sync` folds nothing (math.rs: the
 *  delta WAITS), so these lamports sit in the vault until an enrolled wallet
 *  holds a balance again — and then fold, in full, to that wallet alone on
 *  the next touch (spec §3; tests/gold.ts "the first takes the waiting
 *  income"). Zero whenever someone is eligible: the delta is then already
 *  theirs, and `claimableLamports` quotes it. */
export function waitingIncome(config: GoldConfigAccount, vaultLamports: bigint, rentFloor: bigint): bigint {
  return config.eligibleSupply === 0n ? unsyncedIncome(config, vaultLamports, rentFloor) : 0n;
}

/** "Reflected to holders so far" as the UI prints it: what the index has
 *  folded plus the unsynced part the next touch WILL fold to the holders
 *  eligible now (their claimable already counts it, so the two figures
 *  agree). Excludes `waitingIncome` — nobody has been paid that yet, and
 *  "reflected to holders" beside "Holders enrolled: 0" would be a lie. */
export function reflectedToHolders(config: GoldConfigAccount, vaultLamports: bigint, rentFloor: bigint): bigint {
  const unsynced = unsyncedIncome(config, vaultLamports, rentFloor);
  return config.totalReflected + unsynced - waitingIncome(config, vaultLamports, rentFloor);
}

/** The vault's whole creator-fee history: folded plus unsynced, whether or
 *  not anyone is eligible for the unsynced part — identically
 *  `reflectedToHolders + waitingIncome`. Not a "reflected" figure on its own
 *  when `eligible_supply == 0`; the surfaces print the two halves. */
export function totalReflectedIncludingUnsynced(
  config: GoldConfigAccount,
  vaultLamports: bigint,
  rentFloor: bigint
): bigint {
  return config.totalReflected + unsyncedIncome(config, vaultLamports, rentFloor);
}

/* ── Instruction data ────────────────────────────────────────────────── */

function disc(name: string): Buffer {
  return Buffer.from(instructionDiscriminator(name));
}

export function encodeEnroll(): Buffer {
  return disc("enroll");
}
export function encodeClaim(): Buffer {
  return disc("claim");
}
export function encodeSync(): Buffer {
  return disc("sync");
}
/** set_gold_hour(hour_utc: u8) — 9 bytes. Refused here outside 0..=23 so
 *  nobody signs for the program's BadHour. */
export function encodeSetGoldHour(hourUtc: number): Buffer {
  if (!Number.isInteger(hourUtc) || hourUtc < 0 || hourUtc > MAX_HOUR_UTC) {
    throw new Error(`hourUtc must be an integer in 0..${MAX_HOUR_UTC}, got ${hourUtc}`);
  }
  return Buffer.concat([disc("set_gold_hour"), Buffer.from([hourUtc])]);
}

/* ── Account metas (IDL order) ───────────────────────────────────────── */

type Key = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const ro = (p: PublicKey): Key => ({ pubkey: p, isSigner: false, isWritable: false });
const mut = (p: PublicKey): Key => ({ pubkey: p, isSigner: false, isWritable: true });
const signerMut = (p: PublicKey): Key => ({ pubkey: p, isSigner: true, isWritable: true });
const signerRo = (p: PublicKey): Key => ({ pubkey: p, isSigner: true, isWritable: false });

function requireConfigured(): void {
  if (!isGoldProgramConfigured()) throw new GoldProgramNotConfiguredError();
}

/** enroll — 9 accounts: config* · vault · mint · wallet*! · holder_token?
 *  · holder* · token_program · associated_token_program · system_program.
 *  `holderToken` is the wallet's ATA of the mint, or null when it has none
 *  yet (enrolls at a zero balance); Anchor encodes an absent optional as the
 *  program id itself. */
export function buildEnrollInstruction(a: {
  mint: PublicKey;
  wallet: PublicKey;
  holderToken: PublicKey | null;
  /** The mint's owner — every Gold mint is Token-2022. */
  tokenProgram?: PublicKey;
}): TransactionInstruction {
  requireConfigured();
  return new TransactionInstruction({
    programId: SIGMA_GOLD_PROGRAM_ID,
    keys: [
      mut(goldConfigPda(a.mint)),
      ro(goldVaultPda(a.mint)),
      ro(a.mint),
      signerMut(a.wallet),
      ro(a.holderToken ?? SIGMA_GOLD_PROGRAM_ID),
      mut(holderStatePda(a.mint, a.wallet)),
      ro(a.tokenProgram ?? TOKEN_2022_PROGRAM_ID),
      ro(ASSOCIATED_TOKEN_PROGRAM_ID),
      ro(SystemProgram.programId),
    ],
    data: encodeEnroll(),
  });
}

/** claim — 5 accounts: config* · vault* · wallet*! · holder* · system_program. */
export function buildClaimInstruction(a: { mint: PublicKey; wallet: PublicKey }): TransactionInstruction {
  requireConfigured();
  return new TransactionInstruction({
    programId: SIGMA_GOLD_PROGRAM_ID,
    keys: [
      mut(goldConfigPda(a.mint)),
      mut(goldVaultPda(a.mint)),
      signerMut(a.wallet),
      mut(holderStatePda(a.mint, a.wallet)),
      ro(SystemProgram.programId),
    ],
    data: encodeClaim(),
  });
}

/** set_gold_hour — 3 accounts: config* · creator! · creator_handoff.
 *
 *  The third is the LAUNCHPAD's ["creator_handoff", mint], read-only, appended
 *  2026-11-16 (founder decision D4): the program pins it by seeds and refuses
 *  the call (HourFrozenAtHandover, 6010) once that record exists — the hour is
 *  frozen when the creator fees are handed to a fee sharing list. It is
 *  required on every call, handed over or not; before a handover the address
 *  is simply empty and the instruction behaves as it always did. */
export function buildSetGoldHourInstruction(a: {
  mint: PublicKey;
  creator: PublicKey;
  hourUtc: number;
}): TransactionInstruction {
  requireConfigured();
  return new TransactionInstruction({
    programId: SIGMA_GOLD_PROGRAM_ID,
    keys: [mut(goldConfigPda(a.mint)), signerRo(a.creator), ro(deriveCreatorHandoff(a.mint)[0])],
    data: encodeSetGoldHour(a.hourUtc),
  });
}

/** sync — 2 accounts: config* · vault. Permissionless. */
export function buildSyncInstruction(a: { mint: PublicKey }): TransactionInstruction {
  requireConfigured();
  return new TransactionInstruction({
    programId: SIGMA_GOLD_PROGRAM_ID,
    keys: [mut(goldConfigPda(a.mint)), ro(goldVaultPda(a.mint))],
    data: encodeSync(),
  });
}
