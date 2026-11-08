// sigma-zerocap program id, PDA derivation and the grant row's layout
// (docs/zero-capital-launch-2026-11-06.md §8.1; programs/sigma-zerocap/src).
//
// ISOMORPHIC (`@solana/web3.js` only): the create builder, the dashboard's
// claim button, the indexer and the badge reader all derive the same three
// addresses, so this is the one place the seeds are spelled. Mirrors
// src/lib/gold/pda.ts's program-id pattern exactly — resolve via pickProgramId
// (no devnet→mainnet fallback, src/lib/solana/programIds.ts), fall back to
// PublicKey.default as the "unconfigured" sentinel so the module always
// evaluates, and gate every builder behind isZerocapProgramConfigured().
//
// Seeds mirror programs/sigma-zerocap/src/constants.rs exactly.

import { PublicKey } from "@solana/web3.js";
import {
  ZEROCAP_NOT_CONFIGURED_CODE,
  ZEROCAP_NOT_CONFIGURED_MESSAGE,
  zerocapProgramIdRaw,
} from "./constants";

/** Parse without throwing: `new PublicKey("")` throws synchronously at module
 *  load, which would take down every page importing a Zero Capital surface
 *  on a deployment that has not configured the program yet. */
function parseOrSentinel(raw: string | null): PublicKey {
  if (!raw) return PublicKey.default;
  try {
    const pk = new PublicKey(raw);
    return pk.toBytes().length === 32 ? pk : PublicKey.default;
  } catch {
    return PublicKey.default;
  }
}

/** The program that owns the grant row, its vault and the unlock config. */
export const SIGMA_ZEROCAP_PROGRAM_ID = parseOrSentinel(zerocapProgramIdRaw());

/** The Zero Capital program id, or PublicKey.default when unset. */
export function zerocapProgramId(): PublicKey {
  return SIGMA_ZEROCAP_PROGRAM_ID;
}

/** True once a real program id is configured for this cluster. The create
 *  names the program as an account and derives three PDAs under it, so
 *  nothing below is buildable without it. */
export function isZerocapProgramConfigured(): boolean {
  return !SIGMA_ZEROCAP_PROGRAM_ID.equals(PublicKey.default);
}

export class ZerocapProgramNotConfiguredError extends Error {
  code = ZEROCAP_NOT_CONFIGURED_CODE;
  constructor(msg = ZEROCAP_NOT_CONFIGURED_MESSAGE) {
    super(msg);
    this.name = "ZerocapProgramNotConfiguredError";
  }
}

/* ── Seeds (programs/sigma-zerocap/src/constants.rs) ─────────────────── */

export const ZEROCAP_CONFIG_SEED = Buffer.from("zerocap_config");
export const ZEROCAP_GRANT_SEED = Buffer.from("zerocap");
export const ZEROCAP_VAULT_SEED = Buffer.from("zerocap_vault");

/* ── PDAs ────────────────────────────────────────────────────────────── */

/** ["zerocap_config"] — the singleton: Sigma's authority and the unlock
 *  threshold in lamports of FDV that `record_grant` stamps into each grant. */
export function zerocapConfigPdaWithBump(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([ZEROCAP_CONFIG_SEED], SIGMA_ZEROCAP_PROGRAM_ID);
}
export function zerocapConfigPda(): PublicKey {
  return zerocapConfigPdaWithBump()[0];
}

/** ["zerocap", mint] — the grant row. Its existence says "this coin launched
 *  as Zero Capital"; it is also the vault's authority, so the claim's
 *  transfer is signed by its seeds. */
export function zerocapGrantPdaWithBump(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([ZEROCAP_GRANT_SEED, mint.toBuffer()], SIGMA_ZEROCAP_PROGRAM_ID);
}
export function zerocapGrantPda(mint: PublicKey): PublicKey {
  return zerocapGrantPdaWithBump(mint)[0];
}

/** ["zerocap_vault", mint] — the Token-2022 account the launchpad mints the
 *  grant into; authority = the grant PDA. */
export function zerocapVaultPdaWithBump(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([ZEROCAP_VAULT_SEED, mint.toBuffer()], SIGMA_ZEROCAP_PROGRAM_ID);
}
export function zerocapVaultPda(mint: PublicKey): PublicKey {
  return zerocapVaultPdaWithBump(mint)[0];
}

/* ── Layouts (programs/sigma-zerocap/src/state.rs; pinned by its unit tests) ──
 *
 * The sustained-FDV rule (founder change 2, 2026-11-06) APPENDED four fields
 * to the grant and two to the config, after the bumps, so every offset that
 * existed before still reads the same byte. Both accounts are undeployed, so
 * the sizes moved (49 → 59, 106 → 132) rather than a v2 row being added. */

/** `account:ZeroCapConfig` — sha256("account:ZeroCapConfig")[..8]. */
export const ZEROCAP_CONFIG_ACCOUNT_DISCRIMINATOR = Uint8Array.from([114, 13, 242, 146, 187, 68, 163, 17]);
/** ZeroCapConfig: 8 disc + 32 authority + 8 unlock_fdv_lamports + 1 bump +
 *  8 unlock_window_seconds + 2 challenge_band_bps. */
export const ZEROCAP_CONFIG_ACCOUNT_SIZE = 59;
export const ZEROCAP_CONFIG_OFFSETS = {
  authority: 8,
  unlockFdvLamports: 40,
  bump: 48,
  unlockWindowSeconds: 49,
  challengeBandBps: 57,
} as const;

/** `account:ZeroCapGrant` — sha256("account:ZeroCapGrant")[..8]. */
export const ZEROCAP_GRANT_ACCOUNT_DISCRIMINATOR = Uint8Array.from([187, 216, 221, 56, 97, 3, 61, 162]);
/** ZeroCapGrant: 8 disc + 32 mint + 32 creator + 8 amount + 8 unlock + 8
 *  granted_at + 8 claimed_at + 1 bump + 1 vault_bump, then the appended rule
 *  and hold: 8 unlock_window_seconds + 2 challenge_band_bps + 8 armed_at +
 *  8 armed_fdv_lamports. FIELD ORDER IS THE WIRE. */
export const ZEROCAP_GRANT_ACCOUNT_SIZE = 132;
export const ZEROCAP_GRANT_OFFSETS = {
  mint: 8,
  creator: 40,
  amount: 72,
  unlockFdvLamports: 80,
  grantedAt: 88,
  claimedAt: 96,
  bump: 104,
  vaultBump: 105,
  unlockWindowSeconds: 106,
  challengeBandBps: 114,
  armedAt: 116,
  armedFdvLamports: 124,
} as const;

/** A decoded grant row. `claimedAt` 0 = unclaimed; `armedAt` 0 = not armed
 *  (and then `armedFdvLamports` is 0 too). The window and band are the
 *  grant's own, stamped at create — a later retune never moves them. */
export interface ZeroCapGrantSnapshot {
  mint: PublicKey;
  creator: PublicKey;
  amount: bigint;
  unlockFdvLamports: bigint;
  grantedAt: bigint;
  claimedAt: bigint;
  bump: number;
  vaultBump: number;
  unlockWindowSeconds: bigint;
  challengeBandBps: number;
  armedAt: bigint;
  armedFdvLamports: bigint;
}

/** Null when the bytes are not a grant row (wrong length, wrong
 *  discriminator) — never "no grant": the caller decides what an absent
 *  account means. */
export function decodeZeroCapGrantAccount(data: Uint8Array): ZeroCapGrantSnapshot | null {
  if (data.length !== ZEROCAP_GRANT_ACCOUNT_SIZE) return null;
  for (let i = 0; i < 8; i++) if (data[i] !== ZEROCAP_GRANT_ACCOUNT_DISCRIMINATOR[i]) return null;
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const o = ZEROCAP_GRANT_OFFSETS;
  return {
    mint: new PublicKey(buf.subarray(o.mint, o.mint + 32)),
    creator: new PublicKey(buf.subarray(o.creator, o.creator + 32)),
    amount: buf.readBigUInt64LE(o.amount),
    unlockFdvLamports: buf.readBigUInt64LE(o.unlockFdvLamports),
    grantedAt: buf.readBigInt64LE(o.grantedAt),
    claimedAt: buf.readBigInt64LE(o.claimedAt),
    bump: buf[o.bump],
    vaultBump: buf[o.vaultBump],
    unlockWindowSeconds: buf.readBigInt64LE(o.unlockWindowSeconds),
    challengeBandBps: buf.readUInt16LE(o.challengeBandBps),
    armedAt: buf.readBigInt64LE(o.armedAt),
    armedFdvLamports: buf.readBigUInt64LE(o.armedFdvLamports),
  };
}

/** A decoded config row — the rule NEW grants will be stamped with. */
export interface ZeroCapConfigSnapshot {
  authority: PublicKey;
  unlockFdvLamports: bigint;
  bump: number;
  unlockWindowSeconds: bigint;
  challengeBandBps: number;
}

export function decodeZeroCapConfigAccount(data: Uint8Array): ZeroCapConfigSnapshot | null {
  if (data.length !== ZEROCAP_CONFIG_ACCOUNT_SIZE) return null;
  for (let i = 0; i < 8; i++) if (data[i] !== ZEROCAP_CONFIG_ACCOUNT_DISCRIMINATOR[i]) return null;
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const o = ZEROCAP_CONFIG_OFFSETS;
  return {
    authority: new PublicKey(buf.subarray(o.authority, o.authority + 32)),
    unlockFdvLamports: buf.readBigUInt64LE(o.unlockFdvLamports),
    bump: buf[o.bump],
    unlockWindowSeconds: buf.readBigInt64LE(o.unlockWindowSeconds),
    challengeBandBps: buf.readUInt16LE(o.challengeBandBps),
  };
}

/* ── The rule, mirrored (programs/sigma-zerocap/src/math.rs) ─────────────
 * Pure and `now`-as-an-argument, exactly as math.rs is, so the card and the
 * crank compute what the chain will answer before they send — and so the
 * card's `now` can be the Clock sysvar's, never Date.now(). */

/** The curve's FDV in lamports exactly as the program computes it:
 *  floor(supply × virtual_sol / virtual_token). For the shipped constants at
 *  launch (supply 1_030_927_835_051_546, 30 SOL / 1.073e15) this is
 *  28_823_704_614. */
export function zerocapFdvLamports(supply: bigint, virtualSol: bigint, virtualToken: bigint): bigint | null {
  if (virtualToken === 0n) return null;
  return (supply * virtualSol) / virtualToken;
}

/** math::challenge_level — the unlock less the band, floored; band 0 is the
 *  unlock itself. Below this an armed hold can be challenged. */
export function zerocapChallengeLevel(unlockFdvLamports: bigint, challengeBandBps: number): bigint {
  return (unlockFdvLamports * BigInt(10_000 - challengeBandBps)) / 10_000n;
}

/** math::window_elapsed — `armedAt` 0 is "never armed". */
export function zerocapWindowElapsed(armedAt: bigint, now: bigint, unlockWindowSeconds: bigint): boolean {
  return armedAt !== 0n && now - armedAt >= unlockWindowSeconds;
}

/** math::UnlockState, as the card names it. */
export type ZerocapUnlockState = "unlocked" | "locked" | "not_armed" | "window_not_elapsed";

/** math::unlock_state, in the program's order: a market that has left Active
 *  (status != 0) is liquid regardless; then the FDV must be at or above the
 *  unlock NOW; then an arm must exist; then its window must have elapsed.
 *  The band plays no part here — the level at claim is the full unlock. */
export function zerocapUnlockState(
  fdvLamports: bigint,
  unlockFdvLamports: bigint,
  marketStatus: number,
  armedAt: bigint,
  now: bigint,
  unlockWindowSeconds: bigint
): ZerocapUnlockState {
  if (marketStatus !== 0) return "unlocked";
  if (fdvLamports < unlockFdvLamports) return "locked";
  if (armedAt === 0n) return "not_armed";
  if (!zerocapWindowElapsed(armedAt, now, unlockWindowSeconds)) return "window_not_elapsed";
  return "unlocked";
}
