// Off-chain builder for the launchpad's presale whitelist merkle tree.
//
// MIRRORS THE DEPLOYED PROGRAM EXACTLY. programs/sigma-launchpad/src/curve.rs:
//
//   leaf(wallet)  = SHA-256(wallet pubkey bytes)            (whitelist_leaf)
//   node(a, b)    = SHA-256(min(a,b) ++ max(a,b))           (verify_merkle,
//                   sorted-pair, byte-wise comparison)
//   root          = fold the proof from the leaf upward
//
// The Rust calls this "the standard the off-chain whitelist builder must
// mirror" — this file is that builder. If curve.rs changes, this changes with
// it in the same commit or every proof silently stops verifying.
//
// HASHING: Web Crypto (crypto.subtle), deliberately. It is present in browsers
// and in Node 18+, so one implementation serves the client that builds the
// root and any server code that needs to rebuild it. @noble/hashes is present
// in node_modules but only TRANSITIVELY — importing it directly would break on
// an unrelated dependency bump.

import { PublicKey } from "@solana/web3.js";

const cmp = (a: Uint8Array, b: Uint8Array): number => {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
};

async function sha256(...parts: Uint8Array[]): Promise<Uint8Array> {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const buf = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    buf.set(p, o);
    o += p.length;
  }
  const out = await crypto.subtle.digest("SHA-256", buf);
  return new Uint8Array(out);
}

/** SHA-256(wallet pubkey bytes) — `curve::whitelist_leaf`. */
export async function whitelistLeaf(wallet: string): Promise<Uint8Array> {
  return sha256(new PublicKey(wallet).toBytes());
}

/** One level up, sorted-pair — the `computed <= sibling` branch in verify_merkle. */
async function hashPair(a: Uint8Array, b: Uint8Array): Promise<Uint8Array> {
  return cmp(a, b) <= 0 ? sha256(a, b) : sha256(b, a);
}

/** Dedupe + sort the wallet set so the same membership always produces the
 *  same root regardless of the order the creator typed the handles in. */
function normalize(wallets: string[]): string[] {
  return Array.from(new Set(wallets.map((w) => w.trim()).filter(Boolean))).sort();
}

/**
 * Build the merkle root for a whitelist.
 *
 * An ODD node at any level is promoted unchanged rather than paired with
 * itself. Both conventions exist; this one is what verify_merkle implies,
 * because a self-paired node would need a proof entry equal to itself and the
 * program never emits one.
 *
 * Returns null for an EMPTY set. A zero root is what a non-whitelist launch
 * stores, so returning one here would make an empty whitelist indistinguishable
 * from no whitelist — and the program treats the zero root as "no wallet can
 * ever prove membership", which is a permanently unbuyable market.
 */
export async function buildWhitelistRoot(
  wallets: string[]
): Promise<Uint8Array | null> {
  const set = normalize(wallets);
  if (set.length === 0) return null;

  let level = await Promise.all(set.map((w) => whitelistLeaf(w)));
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(
        i + 1 < level.length ? await hashPair(level[i], level[i + 1]) : level[i]
      );
    }
    level = next;
  }
  return level[0];
}

/**
 * The proof a given wallet needs to pass `verify_merkle` against the root
 * built from the same set. Returns null when the wallet is not in the set.
 *
 * The buy path needs this; create only needs the root. It lives here so the
 * two can never be built from different tree conventions.
 */
export async function buildWhitelistProof(
  wallets: string[],
  wallet: string
): Promise<Uint8Array[] | null> {
  const set = normalize(wallets);
  const target = wallet.trim();
  const idx = set.indexOf(target);
  if (idx < 0) return null;

  let level = await Promise.all(set.map((w) => whitelistLeaf(w)));
  let pos = idx;
  const proof: Uint8Array[] = [];

  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : null;
      if (right === null) {
        // Promoted unchanged — contributes NO proof entry, matching build.
        next.push(left);
        if (pos === i) pos = next.length - 1;
      } else {
        next.push(await hashPair(left, right));
        if (pos === i) {
          proof.push(right);
          pos = next.length - 1;
        } else if (pos === i + 1) {
          proof.push(left);
          pos = next.length - 1;
        }
      }
    }
    level = next;
  }
  return proof;
}

/** Convenience for logging/storage. */
export const toHex = (b: Uint8Array): string =>
  Array.from(b)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
