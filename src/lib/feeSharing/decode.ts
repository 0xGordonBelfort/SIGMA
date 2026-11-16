// The SharingConfig account, decoded (programs/sigma-fee-sharing/src/state.rs;
// the crate's `the_fixed_fields_sit_where_the_readers_expect` test pins every
// offset below, and `discriminators_are_pinned` the eight leading bytes).
//
// ISOMORPHIC (`@solana/web3.js` only) — the hook, a read route and the
// localnet suite all decode through this one function.

import { PublicKey } from "@solana/web3.js";
import { MAX_SHAREHOLDERS, SHARING_CONFIG_SPACE } from "./constants";

/** `account:SharingConfig` — sha256("account:SharingConfig")[..8]. */
export const SHARING_CONFIG_ACCOUNT_DISCRIMINATOR = Uint8Array.from([216, 74, 9, 0, 56, 140, 93, 75]);

/** SharingConfig: 8 disc + 1 bump + 1 version + 1 status + 32 mint + 32 admin
 *  + 1 admin_revoked, then two Borsh vectors — the shareholders (4-byte
 *  count, 34 bytes each: address + share) and their earmarks (4-byte count,
 *  8 bytes each). FIELD ORDER IS THE WIRE: the DEX reads the mint at 11. */
export const SHARING_CONFIG_OFFSETS = {
  bump: 8,
  version: 9,
  status: 10,
  mint: 11,
  admin: 43,
  adminRevoked: 75,
  shareholders: 76,
} as const;

const SHAREHOLDER_BYTES = 34;

/** One entry of the share list. */
export interface Shareholder {
  address: PublicKey;
  /** This shareholder's part of every distribution, out of SHARE_BPS_TOTAL. */
  shareBps: number;
}

/** A decoded config. */
export interface SharingConfigSnapshot {
  bump: number;
  version: number;
  /** 0 = Active — the only value any instruction writes. */
  status: number;
  mint: PublicKey;
  /** The creator who made the config, and the only signer the lock accepts. */
  admin: PublicKey;
  /** True once the share list has been written. That write is the lock:
   *  nothing can change the list, the admin or this flag afterwards. Until
   *  then the list is the admin alone, at the whole. */
  adminRevoked: boolean;
  shareholders: Shareholder[];
  /** Lamports earmarked per shareholder, same length and order as
   *  `shareholders`: a cut a distribution could not pay yet (an empty or
   *  program-owned wallet). It stays in the config and is paid the first time
   *  that shareholder is payable; nobody else can take it. */
  owed: bigint[];
}

/** Null when the bytes are not a config (wrong allocation, wrong
 *  discriminator, or vectors that do not fit or disagree) — never "no
 *  config": the caller decides what an absent account means. */
export function decodeSharingConfigAccount(data: Uint8Array): SharingConfigSnapshot | null {
  if (data.length !== SHARING_CONFIG_SPACE) return null;
  for (let i = 0; i < 8; i++) if (data[i] !== SHARING_CONFIG_ACCOUNT_DISCRIMINATOR[i]) return null;
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const o = SHARING_CONFIG_OFFSETS;

  const count = buf.readUInt32LE(o.shareholders);
  if (count < 1 || count > MAX_SHAREHOLDERS) return null;
  let at = o.shareholders + 4;
  const shareholders: Shareholder[] = [];
  for (let i = 0; i < count; i++) {
    shareholders.push({
      address: new PublicKey(buf.subarray(at, at + 32)),
      shareBps: buf.readUInt16LE(at + 32),
    });
    at += SHAREHOLDER_BYTES;
  }
  // The earmarks ride in the list's order, one each. A different count means
  // these are not the bytes this layout describes.
  if (buf.readUInt32LE(at) !== count) return null;
  at += 4;
  const owed: bigint[] = [];
  for (let i = 0; i < count; i++) {
    owed.push(buf.readBigUInt64LE(at));
    at += 8;
  }

  return {
    bump: buf[o.bump]!,
    version: buf[o.version]!,
    status: buf[o.status]!,
    mint: new PublicKey(buf.subarray(o.mint, o.mint + 32)),
    admin: new PublicKey(buf.subarray(o.admin, o.admin + 32)),
    adminRevoked: buf[o.adminRevoked] === 1,
    shareholders,
    owed,
  };
}
