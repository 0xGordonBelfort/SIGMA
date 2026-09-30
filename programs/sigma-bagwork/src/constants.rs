//! Seeds, the venue's program ids, and the spec's numbers.

use anchor_lang::prelude::*;

/// PDA ["bagwork", mint] — the per-launch config and accumulator index. Also
/// the mint's withdraw-withheld authority (spec §7, A10 (c)).
pub const BAGWORK_SEED: &[u8] = b"bagwork";
/// PDA ["holder", mint, wallet] — one constant-size row per enrolled wallet.
pub const HOLDER_SEED: &[u8] = b"holder";
/// The transfer-hook interface's validation account: ["extra-account-metas", mint].
pub const EXTRA_ACCOUNT_METAS_SEED: &[u8] = b"extra-account-metas";

// ── The venue's own accounts (A9), re-derived from the mint ────────────────
/// The launchpad's Market PDA ["market", mint]: the curve's virtual reserves
/// before graduation, and the only signer that may initialize a launch here.
pub const LAUNCHPAD_MARKET_SEED: &[u8] = b"market";
/// The curve's token vault authority ["vault", mint, "auth"] — counterparty #1.
pub const LAUNCHPAD_VAULT_SEED: &[u8] = b"vault";
pub const LAUNCHPAD_VAULT_AUTH_SUFFIX: &[u8] = b"auth";
/// The Big Red vault ["bigred", mint] — the venue's buyback engine. Taxed like
/// any wallet, never throttled, never earning (decision D-BR in
/// docs/bagwork-architecture.md).
pub const LAUNCHPAD_BIG_RED_SEED: &[u8] = b"bigred";
/// The accumulator's vault authority ["bagwork_vault", mint] — a LAUNCHPAD PDA,
/// because a hook program cannot itself transfer the mint it hooks (Solana
/// forbids A→Token-2022→A re-entry), so claims are paid by the launchpad's
/// `claim_reflections` after this program settles the amount.
pub const LAUNCHPAD_BAGWORK_VAULT_SEED: &[u8] = b"bagwork_vault";
/// The DEX pool PDA ["pool", mint] — counterparty #2 after graduation, and the
/// token's price source once it has graduated.
pub const DEX_POOL_SEED: &[u8] = b"pool";

/// ⚠️ MUST MATCH programs/sigma-launchpad's `declare_id!` and sigma-dex's
/// `LAUNCHPAD_PROGRAM_ID` — the same drift hazard the DEX documents on its own
/// copy, and scripts/verify-launchpad-id-parity.ts is the gate.
pub const LAUNCHPAD_PROGRAM_ID: Pubkey = pubkey!("G9EfRXpp8vioiwqPffEfYaiMggr4F2CAB2iAwrMUzc8c");
/// ⚠️ MUST MATCH programs/sigma-dex's `declare_id!`.
pub const DEX_PROGRAM_ID: Pubkey = pubkey!("3bEepHPctbuJzytTwpj9HMdzNKcLrxTLneQ9BWfH2aMg");

// ── The spec's numbers (BAGWORK_CONTRACT_SPEC.md §2, §4.1–§4.3, §4.6) ──────
pub const BPS: u64 = 10_000;
pub const MAX_TAX_BPS: u16 = 300;
pub const HARD_WALL_BPS: u64 = 2_000;
pub const SOFT_LINE_BPS: u64 = 500;
pub const WINDOW_SECONDS: i64 = 24 * 60 * 60;
/// $1,000.00 in micro-dollars, the repo's USD basis.
pub const FLOOR_USD_E6: u128 = 1_000_000_000;
/// Index scale: 2^64 keeps `balance × Δindex` inside u128 for any u64 balance.
pub const ACC_PRECISION: u128 = 1 << 64;
