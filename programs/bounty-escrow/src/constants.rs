//! Program constants — seeds + hard limits.

/// PDA seeds. MUST stay in lockstep with the app client
/// (`src/lib/bagwork/escrow.ts`: BOUNTY_SEED / VAULT_SEED) — the client
/// derives `["bounty", bountyId]` and `["vault", bountyPda]`.
pub const CONFIG_SEED: &[u8] = b"config";
pub const BOUNTY_SEED: &[u8] = b"bounty";
pub const VAULT_SEED: &[u8] = b"vault";
pub const CLAIM_SEED: &[u8] = b"claim";

/// The app's bounty ids are cuids (~25 chars). A PDA seed maxes at 32 bytes.
pub const MAX_BOUNTY_ID_LEN: usize = 32;

/// Mirrors the app's winner-count cap (PostBountyModal stepper 1–50).
pub const MAX_WINNERS: u16 = 50;

/// Every bounty MUST carry a real refund deadline (no "disabled" mode) so a
/// permissionless escape hatch always exists — capped at one year out.
pub const MAX_REFUND_DEADLINE_SECS: i64 = 365 * 24 * 60 * 60;

/// An approved ticket can only be revoked after this grace period, so a
/// legitimate winner always gets a full week to redeem before the poster
/// (or authority) can un-approve a stuck/mistaken ticket.
pub const REVOKE_GRACE_SECS: i64 = 7 * 24 * 60 * 60;
