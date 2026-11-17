//! Seeds, the launchpad pin, the accumulator's scale, and the paper-hands
//! rule's numbers (ported from sigma-paperhands, fee-split pivot §6.3).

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
/// Mirror of the launchpad's `HANDOFF_SEED` — keep in lockstep with
/// sigma-launchpad/src/constants.rs (`HANDOFF_SEED = b"creator_handoff"`).
/// PDA ["creator_handoff", mint] under the LAUNCHPAD: the record
/// `hand_over_creator_fees` creates once (`init`, no setter, no close) when a
/// creator hands the whole creator leg to a locked share list. Its existence
/// is what freezes the Gold hour — see `set_gold_hour` and `math::is_handed_over`.
/// A drifted seed would derive an address nothing ever creates, and the freeze
/// would silently never fire: scripts/verify-gold.ts and
/// scripts/verify-launchpad-id-parity.ts pin the two byte strings equal.
pub const LAUNCHPAD_HANDOFF_SEED: &[u8] = b"creator_handoff";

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
/// "No hour": the value `initialize` records for a launch whose split gives
/// holders nothing (`holders_bps == 0`, pivot O4) — the hook still runs on
/// every transfer of the mint, but there is no hour to waive because there is
/// no holders share to waive. `is_gold_hour` never fires for it. Only
/// `initialize` accepts it; `set_gold_hour` keeps 0..=23.
pub const NO_HOUR_UTC: u8 = 255;

// ── The paper-hands rule (pivot §6.3, ported from sigma-paperhands) ─────────
/// PDA ["ph", mint, wallet] — one constant-size row per wallet that has
/// CLAIMED from the launch's marketing allocation. Absent ⇒ never claimed ⇒
/// never measured: the hook passes every outflow from a wallet with no row,
/// which is how regular curve and AMM buyers stay untouched with no venue
/// check. Extra 9 of the validation list.
pub const PH_SEED: &[u8] = b"ph";
/// Measured from the row's `first_claim_at` (O11: 7 d from the wallet's
/// FIRST claim, not from launch).
pub const TAX_PERIOD_SECONDS: i64 = 7 * 86_400;
/// Rolling, re-anchored by every outflow and every grant (the Bagwork A8 reading).
pub const WINDOW_SECONDS: i64 = 86_400;
/// The free 20% of the wallet's claimed amount per window.
pub const FREE_BPS: u64 = 2_000;
/// 33% of the excess, rounded up so a one-unit excess still pays.
pub const TAX_BPS: u64 = 3_300;
pub const BPS: u64 = 10_000;
