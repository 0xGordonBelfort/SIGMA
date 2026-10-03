// Snapshot merkle tree — the off-chain half of programs/sigma-marketing/src/
// merkle.rs and SigmaMarketingAllocation.sol's _verify.
//
// SERVER-ONLY. The poll builds the tree with node:crypto (synchronous SHA-256,
// thousands of leaves, no Promise per hash); the client only ever receives a
// finished proof from /api/marketing/proof. `import "server-only"` makes a
// client import fail at build time instead of at runtime in a browser with no
// `node:crypto`.
//
// THE CONVENTION (§2.5) — identical on both chains, so one tree serves both:
//   leaf(wallet, points) = SHA-256(0x00 ‖ wallet_bytes ‖ points_bytes)
//       Solana: 32-byte pubkey, u64 LITTLE-endian (what borsh hands the program)
//       EVM:    20-byte address, uint64 BIG-endian (what abi.encodePacked emits)
//   node(a, b)           = SHA-256(0x01 ‖ min(a,b) ‖ max(a,b))   byte-wise compare
//   odd node             = promoted unchanged — no self-pairing, exactly as
//                          src/lib/launchpad/merkleWhitelist.ts, because a
//                          self-paired node would need a proof entry equal to
//                          itself and neither verifier ever emits one
//   empty proof          = the leaf IS the root (a one-participant snapshot)
// The 0x00/0x01 prefixes are the difference from the whitelist tree: a 40- or
// 52-byte leaf preimage could otherwise be forged as a 64-byte node preimage.
//
// The Rust unit test and scripts/verify-marketing.ts share a fixture (wallets
// [1u8;32], [2u8;32], [3u8;32]; points 100, 200, 300) and both assert the
// same root hex. If this file and merkle.rs ever disagree, that gate is what
// catches it — keep the fixture when editing either.

import "server-only";
import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { MERKLE_LEAF_PREFIX, MERKLE_NODE_PREFIX } from "@/lib/marketing/constants";
import { U64_MAX } from "@/lib/marketing/scoring";
import type { MerkleLeaf, MerkleTree } from "@/lib/marketing/types";

/* ── bytes ───────────────────────────────────────────────────────────── */

function sha256(...parts: Uint8Array[]): Uint8Array {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return Uint8Array.from(h.digest());
}

/** Byte-wise lexicographic compare; shorter-is-less on a common prefix. */
export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && compareBytes(a, b) === 0;
}

/** Lowercase hex, no 0x — the form MarketingSnapshot.root and the proof
 *  route store and return. */
export const toHex = (b: Uint8Array): string =>
  Array.from(b)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");

/** Inverse of toHex. Accepts an optional 0x prefix; throws on odd length or a
 *  non-hex character so a corrupt stored root fails loudly, not as a
 *  truncated byte array that verifies nothing. */
export function fromHex(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new Error(`fromHex: not a hex string (${hex.length} chars)`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function assertU64(points: bigint): void {
  if (typeof points !== "bigint" || points < 0n || points > U64_MAX) {
    throw new Error(`merkle leaf points must be a u64 bigint, got ${String(points)}`);
  }
}

function u64le(v: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
}

function u64be(v: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, false);
  return b;
}

const LEAF_PREFIX = Uint8Array.of(MERKLE_LEAF_PREFIX);
const NODE_PREFIX = Uint8Array.of(MERKLE_NODE_PREFIX);

/* ── leaves ──────────────────────────────────────────────────────────── */

/** Leaf for a Solana wallet: SHA-256(0x00 ‖ pubkey[32] ‖ points as u64 LE). */
export function leafSolana(walletBase58: string, points: bigint): MerkleLeaf {
  assertU64(points);
  const wallet = new PublicKey(walletBase58).toBytes();
  return { wallet, points, hash: sha256(LEAF_PREFIX, wallet, u64le(points)) };
}

/** Leaf for an EVM wallet: SHA-256(0x00 ‖ address[20] ‖ points as uint64 BE),
 *  byte-identical to `sha256(abi.encodePacked(uint8(0), addr, uint64(points)))`.
 *  Address case is irrelevant (bytes are hashed, not the string). */
export function leafEvm(address: string, points: bigint): MerkleLeaf {
  assertU64(points);
  const wallet = fromHex(address);
  if (wallet.length !== 20) {
    throw new Error(`leafEvm: address must be 20 bytes, got ${wallet.length}`);
  }
  return { wallet, points, hash: sha256(LEAF_PREFIX, wallet, u64be(points)) };
}

/* ── tree ────────────────────────────────────────────────────────────── */

/** One level up, sorted pair — the same branch both verifiers take. */
export function hashPair(a: Uint8Array, b: Uint8Array): Uint8Array {
  return compareBytes(a, b) <= 0 ? sha256(NODE_PREFIX, a, b) : sha256(NODE_PREFIX, b, a);
}

/**
 * Build the tree over `leaves`.
 *
 * Leaves are SORTED by wallet bytes first so the same participant set always
 * yields the same root whatever order the aggregation query returned rows in
 * — the poll re-publishes daily and an order-dependent root would look like a
 * changed snapshot when nothing moved. Duplicate wallets throw: two leaves for
 * one wallet would let it claim twice against the same root, and the schema
 * (MarketingSnapshotLeaf @@unique([snapshotId, wallet])) would reject the rows
 * anyway — better to fail before anything is written.
 *
 * Throws on an empty set: the zero root means "no snapshot" to the program and
 * publish_snapshot refuses it, so there is no honest tree to return.
 */
export function buildTree(leaves: readonly MerkleLeaf[]): MerkleTree {
  if (leaves.length === 0) throw new Error("buildTree: at least one leaf is required");
  const sorted = [...leaves].sort((a, b) => compareBytes(a.wallet, b.wallet));
  for (let i = 1; i < sorted.length; i++) {
    if (bytesEqual(sorted[i - 1]!.wallet, sorted[i]!.wallet)) {
      throw new Error(`buildTree: duplicate wallet ${toHex(sorted[i]!.wallet)}`);
    }
  }

  // Every level is kept so proofs are a lookup, not a rebuild per participant.
  const levels: Uint8Array[][] = [sorted.map((l) => l.hash)];
  while (levels[levels.length - 1]!.length > 1) {
    const cur = levels[levels.length - 1]!;
    const next: Uint8Array[] = [];
    for (let i = 0; i < cur.length; i += 2) {
      next.push(i + 1 < cur.length ? hashPair(cur[i]!, cur[i + 1]!) : cur[i]!);
    }
    levels.push(next);
  }

  const root = levels[levels.length - 1]![0]!;

  const proofFor = (index: number): Uint8Array[] => {
    if (!Number.isInteger(index) || index < 0 || index >= sorted.length) {
      throw new Error(`proofFor: index ${index} out of range 0..${sorted.length - 1}`);
    }
    const proof: Uint8Array[] = [];
    let pos = index;
    for (let lvl = 0; lvl < levels.length - 1; lvl++) {
      const cur = levels[lvl]!;
      const sibling = pos % 2 === 0 ? pos + 1 : pos - 1;
      // A promoted odd node has no sibling and contributes no entry — the
      // verifier folds nothing for it, matching the build above.
      if (sibling < cur.length) proof.push(cur[sibling]!);
      pos = Math.floor(pos / 2);
    }
    return proof;
  };

  const indexOf = (wallet: Uint8Array): number =>
    sorted.findIndex((l) => bytesEqual(l.wallet, wallet));

  return { root, leaves: sorted, proofFor, indexOf };
}

/**
 * Fold `proof` from `leaf` upward and compare to `root` — the verifier both
 * programs run, reproduced so the poll can check every proof it stores and
 * the gate can prove a tampered node fails.
 */
export function verifyProof(leaf: Uint8Array, proof: readonly Uint8Array[], root: Uint8Array): boolean {
  let node = leaf;
  for (const sibling of proof) {
    if (sibling.length !== 32) return false;
    node = hashPair(node, sibling);
  }
  return bytesEqual(node, root);
}
