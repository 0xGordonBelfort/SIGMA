// The marketing bolt-on's wire format, on the LAUNCHPAD — instruction data,
// account-meta lists and account decoders (docs/fee-split-pivot-2026-10-11.md
// §6.2; Stream M §2–§3).
//
// RETARGETED BY THE PIVOT. sigma_marketing is retired; `claim_marketing`,
// `settle_marketing`, `pay_paper_hands_tax`, `publish_marketing_snapshot` and
// `set_marketing_authority` are launchpad instructions, their accounts
// launchpad PDAs, and the claimant's row a sigma-gold account. The canonical
// builders and decoders live in src/lib/solana/programs.ts beside the
// launchpad's other instructions (verify-client-ordinals pins them against
// target/idl/sigma_launchpad.json slot by slot); this module keeps the names
// the claim button, the sell path and the poll already call — `ixClaim`,
// `ixPayPaperHandsTax`, `ixPublishSnapshot`, `decodeAllocation`,
// `decodeClaim`, `decodePaperHandsRow` — as thin adapters, so the three
// callers change what they SEND and nothing about how they call. `sweep` is
// gone: both end-of-window paths BURN now (`ixSettle`, O11).
//
// THE CLAIM IS v2 (founder's pre-launch marketing directive, 2026-10-17;
// docs/pre-launch-marketing-2026-10-17.md §3.3–§3.4): `encodeClaim` / `ixClaim`
// emit `claim_marketing_v2`, which carries the allocation's gate and the
// claimant's member account so the founder's whitelist and removals are
// enforced on chain. v1 is retired (the program refuses it, 6097) — this
// module never builds it. Three founder-signed appends sit beside it:
// `ixSetMarketingMode`, `ixSetMarketingMember`, `ixPublishCuratedSnapshot`.
//
// HOOKED TRANSFERS. `claim_marketing` ends in a vault → claimant transfer and
// `pay_paper_hands_tax` in up to two payer → team / payer → founder transfers,
// each invoking the composite Gold hook, whose FIVE extras are derived
// LOCALLY (src/lib/gold/hookAccounts.ts) from the mint and the two owners —
// no RPC, so a claimant's ATA may be created in the same transaction. The
// builders here emit the named list only; the client layer appends the
// extras (claim.ts, paperHands.ts).
//
// ISOMORPHIC: the claim button, the sell path and the poll's publish all
// build from here.

import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import {
  MARKETING_ALLOCATION_ACCOUNT_SIZE,
  MARKETING_ALLOCATION_OFFSETS,
  MARKETING_AUTHORITY_ACCOUNT_SIZE,
  MARKETING_CLAIM_ACCOUNT_SIZE,
  MARKETING_GATE_ACCOUNT_SIZE,
  MARKETING_GATE_OFFSETS,
  MARKETING_MEMBER_ACCOUNT_SIZE,
  MARKETING_MEMBER_OFFSETS,
  buildClaimMarketingV2Instruction,
  buildPayPaperHandsTaxInstruction,
  buildPublishCuratedSnapshotInstruction,
  buildPublishMarketingSnapshotInstruction,
  buildSetMarketingAuthorityInstruction,
  buildSetMarketingMemberInstruction,
  buildSetMarketingModeInstruction,
  buildSettleMarketingInstruction,
  decodeMarketingAllocationAccount,
  decodeMarketingAuthorityAccount,
  decodeMarketingClaimAccount,
  decodeMarketingGateAccount,
  decodeMarketingMemberAccount,
} from "@/lib/solana/programs";
import {
  PAPERHANDS_ROW_ACCOUNT_LEN as GOLD_PAPERHANDS_ROW_ACCOUNT_LEN,
  PAPERHANDS_ROW_OFFSETS as GOLD_PAPERHANDS_ROW_OFFSETS,
  decodePaperHandsRow as decodeGoldPaperHandsRow,
} from "@/lib/gold/encode";
import { TAX_PERIOD_SECS } from "@/lib/marketing/constants";
import { U64_MAX } from "@/lib/marketing/scoring";
import type {
  AllocationAccount,
  ClaimAccount,
  MarketingAuthorityAccount,
  MarketingGateAccount,
  MarketingGateMode,
  MarketingMemberAccount,
  MarketingMemberStatus,
  PaperHandsRowAccount,
} from "@/lib/marketing/types";

/* ── Range guards ────────────────────────────────────────────────────── */

function assertU64(name: string, v: bigint): void {
  if (typeof v !== "bigint" || v < 0n || v > U64_MAX) {
    throw new Error(`${name} must be a u64 bigint, got ${String(v)}`);
  }
}

/* ── Instruction data encoders ───────────────────────────────────────── */
//
// Exported so the server can DECODE-and-compare a confirmed transaction's data
// against a re-encoding and so scripts/verify-marketing.ts can pin the byte
// lengths. Each is the data of the canonical builder, built with throwaway
// accounts — one encoder, not two copies of the borsh.

const THROWAWAY = PublicKey.default;

export interface PublishSnapshotArgs {
  /** 32 bytes, non-zero — the zero root is the program's "no snapshot". */
  root: Uint8Array;
  totalPoints: bigint;
  participantCount: number;
}

/** publish_marketing_snapshot(root: [u8;32], total_points: u64,
 *  participant_count: u32) — 8 + 32 + 8 + 4 = 52 bytes. */
export function encodePublishSnapshot(a: PublishSnapshotArgs): Buffer {
  assertU64("totalPoints", a.totalPoints);
  return buildPublishMarketingSnapshotInstruction({
    authority: THROWAWAY,
    mint: THROWAWAY,
    root: a.root,
    totalPoints: a.totalPoints,
    participantCount: a.participantCount,
  }).data;
}

export interface ClaimArgs {
  /** Millipoints from the snapshot leaf. */
  points: bigint;
  /** Sibling hashes bottom-up; empty for a single-participant snapshot. */
  proof: readonly Uint8Array[];
}

/** claim_marketing_v2(points: u64, proof: Vec<[u8;32]>) — 8 + 8 + 4 + 32·n
 *  bytes (the same args as the retired v1; only the discriminator and the two
 *  trailing accounts differ). */
export function encodeClaim(a: ClaimArgs): Buffer {
  assertU64("points", a.points);
  return buildClaimMarketingV2Instruction({
    mint: THROWAWAY,
    claimant: THROWAWAY,
    points: a.points,
    proof: [...a.proof],
    tokenProgram: TOKEN_2022_PROGRAM_ID,
  }).data;
}

/** settle_marketing() — the bare 8-byte discriminator. */
export function encodeSettle(): Buffer {
  return buildSettleMarketingInstruction({ mint: THROWAWAY }).data;
}

/** pay_paper_hands_tax(excess: u64) — 8 + 8 = 16 bytes. `excess` is the amount
 *  ABOVE the free allowance being bought, not the tax; the program derives the
 *  tax (ceil 33%) and moves that, three ways by the launch's split. */
export function encodePayPaperHandsTax(excess: bigint): Buffer {
  assertU64("excess", excess);
  if (excess === 0n) throw new Error("excess must be > 0 (the program refuses MarketingNothingDue)");
  return buildPayPaperHandsTaxInstruction({
    mint: THROWAWAY,
    payer: THROWAWAY,
    founder: THROWAWAY,
    teamWallet: null,
    excess,
  }).data;
}

/** set_marketing_authority(new_authority: Pubkey) — 40 bytes. */
export function encodeSetMarketingAuthority(newAuthority: PublicKey): Buffer {
  return buildSetMarketingAuthorityInstruction({ authority: THROWAWAY, newAuthority }).data;
}

/** set_marketing_mode(expected_version: u32, mode: u8) — 8 + 4 + 1 = 13 bytes. */
export function encodeSetMarketingMode(expectedVersion: number, mode: MarketingGateMode): Buffer {
  return buildSetMarketingModeInstruction({ founder: THROWAWAY, mint: THROWAWAY, expectedVersion, mode }).data;
}

/** set_marketing_member(wallet: Pubkey, status: u8) — 8 + 32 + 1 = 41 bytes. */
export function encodeSetMarketingMember(wallet: PublicKey, status: MarketingMemberStatus): Buffer {
  // The founder slot only has to differ from the wallet for the builder's
  // founder refusal; the data does not carry it.
  const founder = wallet.equals(THROWAWAY) ? new PublicKey(new Uint8Array(32).fill(1)) : THROWAWAY;
  return buildSetMarketingMemberInstruction({ founder, mint: THROWAWAY, wallet, status }).data;
}

/** publish_curated_snapshot(root: [u8;32], participant_count: u32,
 *  expected_total_claimed: u64) — 8 + 32 + 4 + 8 = 52 bytes. The last field is
 *  the compare-and-swap on the allocation's total_claimed (6102). */
export function encodePublishCuratedSnapshot(root: Uint8Array, participantCount: number, expectedTotalClaimed: bigint): Buffer {
  return buildPublishCuratedSnapshotInstruction({ founder: THROWAWAY, mint: THROWAWAY, root, participantCount, expectedTotalClaimed }).data;
}

/* ── Instruction builders (the old names, the launchpad's instructions) ── */

export type AccountKey = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };

export function ixPublishSnapshot(
  a: { authority: PublicKey; mint: PublicKey } & PublishSnapshotArgs
): TransactionInstruction {
  return buildPublishMarketingSnapshotInstruction(a);
}

export interface ClaimAccounts {
  mint: PublicKey;
  claimant: PublicKey;
  /** Token-2022 unless a test says otherwise: every split mint carries the
   *  composite hook, and only Token-2022 mints can. */
  tokenProgram?: PublicKey;
}

/** claim_marketing_v2 — named accounts only (v1's twelve, then the gate and
 *  the member); append the composite hook's extras for the vault → claimant
 *  transfer (source owner = the MARKET PDA) before sending. */
export function ixClaim(a: ClaimAccounts & ClaimArgs): TransactionInstruction {
  return buildClaimMarketingV2Instruction({ ...a, proof: [...a.proof] });
}

/** settle_marketing — permissionless, no remaining accounts (a burn is not a
 *  transfer, so the hook never runs). */
export function ixSettle(a: { mint: PublicKey; tokenProgram?: PublicKey }): TransactionInstruction {
  return buildSettleMarketingInstruction(a);
}

export interface PayPaperHandsTaxAccounts {
  mint: PublicKey;
  /** The claimant paying the tax — signs; its ["mclaim", allocation, payer]
   *  must exist (MarketingNotAClaimant otherwise). */
  payer: PublicKey;
  /** Defaults to the payer's ATA; pass the account the sell will move from
   *  when it is not the ATA, so the tax leaves the same account. */
  payerToken?: PublicKey;
  /** allocation.founder — read from the decoded allocation, never from input. */
  founder: PublicKey;
  /** split.team_wallet when split.team_bps > 0, else null (Anchor None). */
  teamWallet: PublicKey | null;
  tokenProgram?: PublicKey;
}

/** Named accounts only — append the composite extras for payer → founder and
 *  (when the launch has a team share) payer → team wallet before sending. */
export function ixPayPaperHandsTax(a: PayPaperHandsTaxAccounts & { excess: bigint }): TransactionInstruction {
  return buildPayPaperHandsTaxInstruction(a);
}

export function ixSetMarketingAuthority(a: { authority: PublicKey; newAuthority: PublicKey }): TransactionInstruction {
  return buildSetMarketingAuthorityInstruction(a);
}

/** The founder's Open ↔ Whitelist flip — compare-and-swap on the gate's version. */
export function ixSetMarketingMode(a: {
  founder: PublicKey;
  mint: PublicKey;
  expectedVersion: number;
  mode: MarketingGateMode;
}): TransactionInstruction {
  return buildSetMarketingModeInstruction(a);
}

/** One wallet's standing on the founder's list. */
export function ixSetMarketingMember(a: {
  founder: PublicKey;
  mint: PublicKey;
  wallet: PublicKey;
  status: MarketingMemberStatus;
}): TransactionInstruction {
  return buildSetMarketingMemberInstruction(a);
}

/** The founder's own curated publish — `expectedTotalClaimed` is the
 *  total_claimed the plan read beside the claims (the compare-and-swap). */
export function ixPublishCuratedSnapshot(a: {
  founder: PublicKey;
  mint: PublicKey;
  root: Uint8Array;
  participantCount: number;
  expectedTotalClaimed: bigint;
}): TransactionInstruction {
  return buildPublishCuratedSnapshotInstruction(a);
}

/* ── Account decoders (the old names, the new layouts) ───────────────── */

/** Field offsets INCLUDING the 8-byte discriminator — Stream M §2's. */
export const ALLOCATION_OFFSETS = MARKETING_ALLOCATION_OFFSETS;
/** 8 + 170. */
export const ALLOCATION_ACCOUNT_LEN = MARKETING_ALLOCATION_ACCOUNT_SIZE;
/** 8 + 32 + 32 + 8 + 1. */
export const CLAIM_ACCOUNT_LEN = MARKETING_CLAIM_ACCOUNT_SIZE;
/** 8 + 32 + 1. */
export const MARKETING_AUTHORITY_ACCOUNT_LEN = MARKETING_AUTHORITY_ACCOUNT_SIZE;
/** MarketingGate: 8 + 50; MarketingMember: 8 + 74 (2026-10-17). */
export const GATE_OFFSETS = MARKETING_GATE_OFFSETS;
export const GATE_ACCOUNT_LEN = MARKETING_GATE_ACCOUNT_SIZE;
export const MEMBER_OFFSETS = MARKETING_MEMBER_OFFSETS;
export const MEMBER_ACCOUNT_LEN = MARKETING_MEMBER_ACCOUNT_SIZE;
/** sigma-gold's PaperHandsRow: 8 + 105 (Stream G). */
export const PAPERHANDS_ROW_OFFSETS = GOLD_PAPERHANDS_ROW_OFFSETS;
export const PAPERHANDS_ROW_ACCOUNT_LEN = GOLD_PAPERHANDS_ROW_ACCOUNT_LEN;

/** A MarketingAllocation as the retired program's readers spell it: `swept`
 *  aliases `settled`, and `taxEnd` is the LEGACY allocation-wide figure
 *  (launch_at + 7 d) — the hook anchors the period per wallet now (O11), so
 *  nothing on the sell path quotes from it. */
export function decodeAllocation(data: Buffer | Uint8Array): AllocationAccount | null {
  const d = decodeMarketingAllocationAccount(data);
  if (!d) return null;
  return { ...d, swept: d.settled, taxEnd: d.launchAt + BigInt(TAX_PERIOD_SECS) };
}

export function decodeClaim(data: Buffer | Uint8Array): ClaimAccount | null {
  return decodeMarketingClaimAccount(data);
}

export function decodeMarketingAuthority(data: Buffer | Uint8Array): MarketingAuthorityAccount | null {
  return decodeMarketingAuthorityAccount(data);
}

/** A MarketingGate, or null for bytes that are not one. ABSENCE (no account)
 *  is the caller's "open, version 0". */
export function decodeGate(data: Buffer | Uint8Array): MarketingGateAccount | null {
  return decodeMarketingGateAccount(data);
}

/** A MarketingMember, or null for bytes that are not one. ABSENCE is "cleared". */
export function decodeMember(data: Buffer | Uint8Array): MarketingMemberAccount | null {
  return decodeMarketingMemberAccount(data);
}

/** A paper-hands row, or null for a wrong-length / wrong-type buffer. The
 *  ABSENCE of the account (getAccountInfo → null) is the "never claimed"
 *  signal and is the caller's to handle; this only decodes bytes. */
export function decodePaperHandsRow(data: Buffer | Uint8Array): PaperHandsRowAccount | null {
  const r = decodeGoldPaperHandsRow(data);
  if (!r) return null;
  return {
    mint: r.mint.toBase58(),
    wallet: r.wallet.toBase58(),
    claimed: r.claimed,
    firstClaimAt: r.firstClaimAt,
    lastOutflowAt: r.lastOutflowAt,
    windowOutflow: r.windowOutflow,
    prepaidExcess: r.prepaidExcess,
    bump: r.bump,
  };
}
