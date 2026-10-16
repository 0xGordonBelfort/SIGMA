//! Snapshot merkle verification, ported byte-for-byte from
//! `sigma-marketing/src/merkle.rs`. The convention is shared with the EVM
//! twin and with `src/lib/marketing/merkle.ts`, which BUILDS the trees the
//! authority publishes — so a change here is a change on three sides, and
//! the port changes nothing: the server's existing tree code stays valid.
//!
//! Why not the launchpad's whitelist convention (`curve.rs::verify_merkle`)?
//! Its leaf is `SHA-256(pubkey)` with no domain tag, so a 32-byte inner node
//! is also a well-formed leaf. Harmless for a whitelist (membership only),
//! not for a payout tree where the leaf carries an amount: the 0x00 / 0x01
//! prefixes make a node unpresentable as a leaf and vice versa.
//!
//! Odd nodes are promoted unchanged rather than hashed with themselves, so a
//! single-participant snapshot has root == leaf and an empty proof — the same
//! rule `merkleWhitelist.ts` already uses off-chain.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::hash::hashv;

/// Merkle domain separators — leaf and node hashes can never collide. The
/// retired `sigma_marketing::constants::{LEAF_PREFIX, NODE_PREFIX}`, kept
/// here because they are this module's wire and nobody else's.
pub const LEAF_PREFIX: u8 = 0x00;
pub const NODE_PREFIX: u8 = 0x01;

/// `SHA-256(0x00 ‖ wallet ‖ points_le)`. Little-endian because that is how
/// borsh already puts `points` on the wire for `claim_marketing`; the EVM
/// twin uses the 20-byte address and big-endian, and the off-chain builder
/// emits each chain's form.
pub fn leaf(wallet: &Pubkey, points: u64) -> [u8; 32] {
    hashv(&[&[LEAF_PREFIX], wallet.as_ref(), &points.to_le_bytes()]).to_bytes()
}

/// `SHA-256(0x01 ‖ min(a,b) ‖ max(a,b))`. Sorting the pair means a proof
/// carries no left/right flags.
pub fn node(a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] {
    if a <= b {
        hashv(&[&[NODE_PREFIX], a, b]).to_bytes()
    } else {
        hashv(&[&[NODE_PREFIX], b, a]).to_bytes()
    }
}

/// Walk `proof` from `leaf` up and compare with `root`. An empty proof means
/// the leaf must BE the root (a one-participant snapshot).
pub fn verify(root: &[u8; 32], leaf: [u8; 32], proof: &[[u8; 32]]) -> bool {
    let mut computed = leaf;
    for sibling in proof {
        computed = node(&computed, sibling);
    }
    &computed == root
}

/* ── Unit tests ──────────────────────────────────────────────────────────────
 *
 * The 3-leaf fixture below is THE shared vector: `scripts/verify-marketing.ts`
 * asserts the same root hex from the TypeScript builder, and the Foundry
 * suite asserts its own (address-keyed) variant. Observed once (2026-09-30,
 * `cargo test -p sigma-marketing --lib -- --nocapture`) and pinned here:
 *
 *   da7b734a4f72d188356c8db0ee3ab07671f48fd2e901fc4599be9c9572fddb6e
 *
 * The port reproducing this string is the proof that the server's trees
 * still verify against the launchpad.
 */
#[cfg(test)]
mod tests {
    use super::*;

    /// Root of leaves ([1u8;32],100), ([2u8;32],200), ([3u8;32],300).
    const FIXTURE_ROOT_HEX: &str = "da7b734a4f72d188356c8db0ee3ab07671f48fd2e901fc4599be9c9572fddb6e";

    fn hex(bytes: &[u8; 32]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    /// Reference builder — bottom-up, sorted pairs, odd node promoted. Returns
    /// the root and one proof per leaf index. Deliberately independent of
    /// `verify`: it pairs by position, `verify` re-derives by comparison, and
    /// the two agreeing is the property under test.
    fn build(leaves: &[[u8; 32]]) -> ([u8; 32], Vec<Vec<[u8; 32]>>) {
        assert!(!leaves.is_empty());
        let mut proofs: Vec<Vec<[u8; 32]>> = vec![Vec::new(); leaves.len()];
        // Each level entry: (hash, indexes of the leaves beneath it).
        let mut level: Vec<([u8; 32], Vec<usize>)> =
            leaves.iter().enumerate().map(|(i, l)| (*l, vec![i])).collect();
        while level.len() > 1 {
            let mut next = Vec::with_capacity(level.len().div_ceil(2));
            for pair in level.chunks(2) {
                if pair.len() == 2 {
                    let (a, b) = (&pair[0], &pair[1]);
                    for &i in &a.1 {
                        proofs[i].push(b.0);
                    }
                    for &i in &b.1 {
                        proofs[i].push(a.0);
                    }
                    let mut under = a.1.clone();
                    under.extend_from_slice(&b.1);
                    next.push((node(&a.0, &b.0), under));
                } else {
                    // Odd one out: promoted, no sibling appended to its proofs.
                    next.push(pair[0].clone());
                }
            }
            level = next;
        }
        (level[0].0, proofs)
    }

    fn fixture_leaves() -> Vec<[u8; 32]> {
        vec![
            leaf(&Pubkey::new_from_array([1u8; 32]), 100),
            leaf(&Pubkey::new_from_array([2u8; 32]), 200),
            leaf(&Pubkey::new_from_array([3u8; 32]), 300),
        ]
    }

    #[test]
    fn leaf_is_domain_tagged_and_little_endian() {
        let w = Pubkey::new_from_array([7u8; 32]);
        let expected = hashv(&[&[0x00u8], &[7u8; 32], &[100, 0, 0, 0, 0, 0, 0, 0]]).to_bytes();
        assert_eq!(leaf(&w, 100), expected);
        assert_ne!(leaf(&w, 100), leaf(&w, 101), "points are part of the leaf");
        assert_ne!(leaf(&w, 100), hashv(&[&[7u8; 32], &100u64.to_le_bytes()]).to_bytes(), "the prefix matters");
    }

    #[test]
    fn node_sorts_its_pair() {
        let a = [1u8; 32];
        let b = [2u8; 32];
        assert_eq!(node(&a, &b), node(&b, &a));
        assert_eq!(node(&a, &b), hashv(&[&[0x01u8], &a, &b]).to_bytes());
        assert_ne!(node(&a, &b), hashv(&[&[0x00u8], &a, &b]).to_bytes(), "a node can never be mistaken for a leaf");
    }

    #[test]
    fn single_leaf_is_its_own_root() {
        let l = leaf(&Pubkey::new_from_array([9u8; 32]), 1);
        let (root, proofs) = build(&[l]);
        assert_eq!(root, l);
        assert!(proofs[0].is_empty());
        assert!(verify(&root, l, &[]));
        assert!(!verify(&root, leaf(&Pubkey::new_from_array([9u8; 32]), 2), &[]));
    }

    #[test]
    fn three_leaves_promote_the_odd_one() {
        let leaves = fixture_leaves();
        let (root, proofs) = build(&leaves);
        // Level 1: node(l0,l1), l2 promoted. Root = node(node(l0,l1), l2).
        // So l0 and l1 each see their pair-mate, then the promoted l2 as the
        // level-1 sibling; l2 sees only the level-1 node.
        let pair = node(&leaves[0], &leaves[1]);
        assert_eq!(root, node(&pair, &leaves[2]));
        assert_eq!(proofs[0], vec![leaves[1], leaves[2]]);
        assert_eq!(proofs[1], vec![leaves[0], leaves[2]]);
        assert_eq!(proofs[2], vec![pair], "the promoted leaf has a one-step proof");
        for (i, l) in leaves.iter().enumerate() {
            assert!(verify(&root, *l, &proofs[i]), "leaf {i}");
        }
    }

    #[test]
    fn fixture_root_matches_the_shared_vector() {
        let (root, _) = build(&fixture_leaves());
        let got = hex(&root);
        println!("sigma-launchpad marketing fixture root = {got}");
        assert_eq!(got, FIXTURE_ROOT_HEX);
    }

    #[test]
    fn tampered_proof_and_wrong_points_are_refused() {
        let leaves = fixture_leaves();
        let (root, proofs) = build(&leaves);
        let mut bad = proofs[0].clone();
        bad[0][0] ^= 0x01;
        assert!(!verify(&root, leaves[0], &bad), "one flipped bit in a sibling");
        let mut short = proofs[0].clone();
        short.pop();
        assert!(!verify(&root, leaves[0], &short), "a truncated proof");
        let wrong_points = leaf(&Pubkey::new_from_array([1u8; 32]), 101);
        assert!(!verify(&root, wrong_points, &proofs[0]), "the right wallet claiming the wrong points");
        assert!(!verify(&root, leaves[0], &proofs[1]), "the right leaf with a neighbour's proof");
        assert!(!verify(&root, leaves[0], &[]), "an empty proof only works for a one-leaf tree");
    }

    /// Even and larger odd counts, so the promotion rule is exercised at more
    /// than one level.
    #[test]
    fn every_leaf_verifies_for_sizes_one_to_nine() {
        for n in 1..=9usize {
            let leaves: Vec<[u8; 32]> = (0..n)
                .map(|i| leaf(&Pubkey::new_from_array([i as u8 + 1; 32]), (i as u64 + 1) * 100))
                .collect();
            let (root, proofs) = build(&leaves);
            for (i, l) in leaves.iter().enumerate() {
                assert!(verify(&root, *l, &proofs[i]), "n={n} leaf {i}");
                assert!(!verify(&root, leaf(&Pubkey::new_from_array([i as u8 + 1; 32]), 1), &proofs[i]));
            }
        }
    }
}
