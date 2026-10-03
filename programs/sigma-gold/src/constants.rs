//! Seeds, the launchpad pin, and the accumulator's scale.

use anchor_lang::prelude::*;

/// The transfer-hook interface's validation account: ["extra-account-metas", mint].
pub const EXTRA_ACCOUNT_METAS_SEED: &[u8] = b"extra-account-metas";
/// PDA ["gold", mint] — the market's GoldConfig: hour, accumulator, totals.
pub const CONFIG_SEED: &[u8] = b"gold";
/// PDA ["gold_vault", mint] — a SYSTEM-OWNED, dataless PDA holding the
/// reflected lamports. System-owned on purpose: the launchpad credits it with
/// `system_program::transfer(from = buyer)` on a buy and a direct lamport
/// credit on a sell, and this program pays claims out of it with a
/// vault-signed system transfer — the same custody shape as Big Red's
/// ["bigred", mint] vault, which the launchpad already knows how to feed.
pub const VAULT_SEED: &[u8] = b"gold_vault";
/// PDA ["holder", mint, wallet] — one row per ENROLLED wallet. Absent ⇒ the
/// wallet never enrolled ⇒ untracked, earns nothing, never refused.
pub const HOLDER_SEED: &[u8] = b"holder";

/// The Sigma launchpad program — the only venue that may open a Gold market.
/// `initialize` is CPI-only: its `market` account must be the signing
/// PDA([LAUNCHPAD_MARKET_SEED, mint], LAUNCHPAD_PROGRAM_ID), which only the
/// launchpad's `create_launch_gold` can produce, so `creator` here is exactly
/// the creator the launchpad recorded. Hardcoded (not a config field) for the
/// same reason sigma-dex and sigma-marketing pin it: nothing with a key may
/// repoint the venue at a program that signs whatever it is told to.
/// ⚠️ MUST match the launchpad's declare_id for the target cluster. The same
/// cross-pin drifted once in sigma-dex, silently — a stale id compiles fine and
/// then every `create_launch_gold` fails its CPI with a seeds violation.
/// scripts/verify-launchpad-id-parity.ts asserts this constant equals the
/// launchpad's `declare_id!`, as it does for the DEX and marketing pins.
pub const LAUNCHPAD_PROGRAM_ID: Pubkey =
    pubkey!("NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma");
/// Mirror of the launchpad's `MARKET_SEED` — keep in lockstep with
/// sigma-launchpad/src/constants.rs (`MARKET_SEED = b"market"`).
pub const LAUNCHPAD_MARKET_SEED: &[u8] = b"market";

/// The accumulator's fixed-point scale: `acc_per_share` is lamports-per-base-
/// unit × 2^64, the house precedent (the Bagwork hook). At this scale one
/// lamport spread over the whole 1e15 base-unit supply is still 1.8e4 units
/// of index, so a checkpoint is exact to the lamport for every realistic
/// eligible supply.
pub const ACC_PRECISION: u128 = 1u128 << 64;

/// The hour window is wall-clock UTC: `[hour:00:00, hour+1:00:00)`.
pub const SECONDS_PER_HOUR: i64 = 3_600;
pub const SECONDS_PER_DAY: i64 = 86_400;
/// `hour_utc` is 0..=23.
pub const MAX_HOUR_UTC: u8 = 23;
