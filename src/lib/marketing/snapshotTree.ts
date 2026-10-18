// The snapshot merkle tree, ISOMORPHIC — the browser's half of the
// pre-launch marketing publish (founder, 2026-10-17;
// docs/pre-launch-marketing-2026-10-17.md §3.3–§3.4).
//
// WHY A SECOND BUILDER. src/lib/marketing/merkle.ts builds the farmed
// snapshot on the server with node:crypto (synchronous, thousands of leaves)
// and is `import "server-only"`. A founder-curated allocation is published by
// the FOUNDER's own signature (`publish_curated_snapshot`), and the trust
// argument for that is that the root the founder signs is built in the
// founder's browser from the slices on the founder's screen — a compromised
// or buggy server cannot slip a payee in. So the tree has to be buildable
// where node:crypto is not: this module uses Web Crypto (crypto.subtle),
// present in every browser and in Node 18+, the same choice
// src/lib/launchpad/merkleWhitelist.ts made for the presale whitelist.
//
// BYTE-IDENTICAL TO merkle.rs AND merkle.ts. The convention is the program's
// (programs/sigma-launchpad/src/marketing/merkle.rs):
//   leaf(wallet, points) = SHA-256(0x00 ‖ pubkey[32] ‖ points as u64 LE)
//   node(a, b)           = SHA-256(0x01 ‖ min(a,b) ‖ max(a,b))  byte-wise
//   odd node             = promoted unchanged (no self-pairing)
//   leaves               = SORTED by wallet bytes first, duplicates refused —
//                          merkle.ts's rule, so the same set always yields the
//                          same root whatever order the slices were typed in
// A fixed vector (wallets [1;32], [2;32], [3;32]; points 100 / 200 / 300 →
// da7b734a…) is pinned in the Rust host tests and asserted against THIS file
// and merkle.ts by scripts/verify-marketing.ts §6.
//
// ⚠️ NOT THE PRESALE WHITELIST'S TREE. merkleWhitelist.ts exports
// `whitelistLeaf` = SHA-256(wallet) with NO domain tag and no amount — a
// different leaf for a different program check. Nothing here is named
// `whitelistLeaf`, so an auto-import cannot mix the two.

import { PublicKey } from "@solana/web3.js";
import { MERKLE_LEAF_PREFIX, MERKLE_NODE_PREFIX } from "@/lib/marketing/constants";

const U64_MAX = (1n << 64n) - 1n;

async function sha256(...parts: Uint8Array[]): Promise<Uint8Array> {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const buf = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    buf.set(p, o);
    o += p.length;
  }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
}

/** Byte-wise lexicographic compare; shorter-is-less on a common prefix. */
function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

function u64le(v: bigint): Uint8Array {
  if (typeof v !== "bigint" || v < 0n || v > U64_MAX) {
    throw new Error(`snapshot leaf points must be a u64 bigint, got ${String(v)}`);
  }
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
}

/** SHA-256(0x00 ‖ wallet ‖ points LE) — `merkle::leaf` on chain. */
export async function snapshotLeaf(wallet: string | PublicKey, points: bigint): Promise<Uint8Array> {
  const bytes = (typeof wallet === "string" ? new PublicKey(wallet) : wallet).toBytes();
  return sha256(Uint8Array.of(MERKLE_LEAF_PREFIX), bytes, u64le(points));
}

/** SHA-256(0x01 ‖ min ‖ max) — `merkle::node`. */
export async function snapshotNode(a: Uint8Array, b: Uint8Array): Promise<Uint8Array> {
  return compareBytes(a, b) <= 0
    ? sha256(Uint8Array.of(MERKLE_NODE_PREFIX), a, b)
    : sha256(Uint8Array.of(MERKLE_NODE_PREFIX), b, a);
}

export interface SnapshotTreeInput {
  /** Base58 Solana wallet. */
  wallet: string;
  /** The leaf's points — bps of supply for a curated slice. */
  points: bigint;
}

export interface SnapshotTree {
  root: Uint8Array;
  /** Levels above the leaves: the longest proof (0 for a one-leaf tree). */
  depth: number;
  /** The leaves in SORTED order, as hashed. */
  leaves: readonly { wallet: string; points: bigint; hash: Uint8Array }[];
  /** Sibling hashes bottom-up for `wallet`'s leaf, or null when it has none. */
  proofFor(wallet: string): Uint8Array[] | null;
}

/**
 * Build the tree. Throws on an empty set (the zero root is the program's "no
 * snapshot" and both publishes refuse it) and on a duplicate wallet (two
 * leaves for one wallet would let it claim against either).
 */
export async function buildSnapshotTree(input: readonly SnapshotTreeInput[]): Promise<SnapshotTree> {
  if (input.length === 0) throw new Error("buildSnapshotTree: at least one leaf is required");
  const withBytes = input.map((l) => ({ wallet: l.wallet, points: l.points, bytes: new PublicKey(l.wallet).toBytes() }));
  withBytes.sort((a, b) => compareBytes(a.bytes, b.bytes));
  for (let i = 1; i < withBytes.length; i++) {
    if (compareBytes(withBytes[i - 1]!.bytes, withBytes[i]!.bytes) === 0) {
      throw new Error(`buildSnapshotTree: duplicate wallet ${withBytes[i]!.wallet}`);
    }
  }
  const hashes = await Promise.all(withBytes.map((l) => snapshotLeaf(l.wallet, l.points)));
  const leaves = withBytes.map((l, i) => ({ wallet: l.wallet, points: l.points, hash: hashes[i]! }));

  // Every level kept, so a proof is a lookup.
  const levels: Uint8Array[][] = [hashes];
  while (levels[levels.length - 1]!.length > 1) {
    const cur = levels[levels.length - 1]!;
    const next: Uint8Array[] = [];
    for (let i = 0; i < cur.length; i += 2) {
      next.push(i + 1 < cur.length ? await snapshotNode(cur[i]!, cur[i + 1]!) : cur[i]!);
    }
    levels.push(next);
  }

  const proofFor = (wallet: string): Uint8Array[] | null => {
    const index = leaves.findIndex((l) => l.wallet === wallet);
    if (index < 0) return null;
    const proof: Uint8Array[] = [];
    let pos = index;
    for (let lvl = 0; lvl < levels.length - 1; lvl++) {
      const cur = levels[lvl]!;
      const sibling = pos % 2 === 0 ? pos + 1 : pos - 1;
      // A promoted odd node contributes no entry, matching the build.
      if (sibling < cur.length) proof.push(cur[sibling]!);
      pos = Math.floor(pos / 2);
    }
    return proof;
  };

  return { root: levels[levels.length - 1]![0]!, depth: levels.length - 1, leaves, proofFor };
}

/** Fold `proof` up from `leaf` and compare with `root` — `merkle::verify`. */
export async function verifySnapshotProof(leaf: Uint8Array, proof: readonly Uint8Array[], root: Uint8Array): Promise<boolean> {
  let node = leaf;
  for (const sibling of proof) {
    if (sibling.length !== 32) return false;
    node = await snapshotNode(node, sibling);
  }
  return compareBytes(node, root) === 0;
}

/** Lowercase hex, no 0x — the form the allocation decoder and the routes use. */
export function snapshotHex(b: Uint8Array): string {
  return Array.from(b)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
