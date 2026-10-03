//! Seeds, the marketing program's id, the tax's numbers, and the byte
//! positions this program reads out of the marketing program's `Allocation`.

use anchor_lang::prelude::*;

/// The transfer-hook interface's validation account: ["extra-account-metas", mint].
pub const EXTRA_ACCOUNT_METAS_SEED: &[u8] = b"extra-account-metas";
/// PDA ["ph", mint, wallet] — one constant-size row per wallet that has claimed.
pub const ROW_SEED: &[u8] = b"ph";
/// The marketing program's Allocation PDA ["allocation", mint]: the only
/// signer that may initialize, enroll or grant here, and the account the
/// hook reads `launch_at` from.
pub const MARKETING_ALLOCATION_SEED: &[u8] = b"allocation";

/// ⚠️ MUST MATCH programs/sigma-marketing's `declare_id!`. A stale pin
/// compiles fine and then refuses every CPI from the real marketing program
/// as a bad signer; scripts/verify-marketing.ts's id-parity section is the
/// gate.
pub const MARKETING_PROGRAM_ID: Pubkey = pubkey!("Aj6URzsSQHM5HtYfQBSBphPHs1SD4UphTgJzKdFEa7mQ");

// ── The numbers (spec §1, §2.1) ────────────────────────────────────────────
/// Measured from `Allocation.launch_at`; the same constant lives in the
/// marketing crate as `tax_end = launch_at + TAX_PERIOD_SECONDS`, and a gate
/// compares the two.
pub const TAX_PERIOD_SECONDS: i64 = 7 * 86_400;
/// Rolling, re-anchored by every outflow (the Bagwork A8 reading).
pub const WINDOW_SECONDS: i64 = 86_400;
/// The free 20% of the wallet's claimed amount per window.
pub const FREE_BPS: u64 = 2_000;
/// 33% of the excess, rounded up so a one-unit excess still pays.
pub const TAX_BPS: u64 = 3_300;
pub const BPS: u64 = 10_000;

// ── sigma-marketing's `Allocation`, read by offset ─────────────────────────
// No crate dependency, deliberately: the marketing program depends on this
// one for its CPIs, and a cycle is not expressible. The layout is spec
// §2.2.2 and the client decodes it by the same offsets.
/// sha256("account:Allocation")[..8] — Anchor's discriminator for that struct.
pub const ALLOCATION_DISCRIMINATOR: [u8; 8] = [147, 154, 3, 177, 155, 25, 131, 176];
/// 8-byte discriminator + 174 payload bytes.
pub const ALLOCATION_LEN: usize = 8 + 174;
/// `mint: Pubkey` is the first field.
pub const ALLOCATION_MINT_OFFSET: usize = 8;
/// `launch_at: i64` follows mint (32), founder (32), allocation_bps (2), reserved (8).
pub const ALLOCATION_LAUNCH_AT_OFFSET: usize = 8 + 32 + 32 + 2 + 8;
