//! Program constants — seeds, clocks, defaults and the launchpad pin.

use anchor_lang::prelude::*;

/// PDA seeds. MUST stay in lockstep with the app client
/// (`src/lib/marketing/pda.ts`): it derives `["allocation", mint]`,
/// `["marketing_vault", mint]` and `["claim", allocation, claimant]`.
pub const CONFIG_SEED: &[u8] = b"config";
pub const ALLOCATION_SEED: &[u8] = b"allocation";
/// Not plain "vault": the launchpad already owns `["vault", mint]` for the
/// curve, and although PDAs are per-program the distinct name keeps the two
/// unmistakable in explorers and in the client's seed tables.
pub const VAULT_SEED: &[u8] = b"marketing_vault";
pub const CLAIM_SEED: &[u8] = b"claim";

pub const BPS_DENOMINATOR: u64 = 10_000;
/// The founder's slider stops here: at most 20% of the curve supply.
pub const MAX_ALLOCATION_BPS: u16 = 2_000;

// ── Clocks, all measured from `Allocation.launch_at` ─────────────────────────
/// The participation threshold must be met before this closes; a snapshot
/// cannot be published after it.
pub const CLAIM_WINDOW_SECONDS: i64 = 7 * 86_400;
/// With the threshold met, claims stay payable this long after the window
/// before the remainder returns to the founder.
pub const CLAIM_GRACE_SECONDS: i64 = 7 * 86_400;
/// The paper-hands tax period. Mirrors `sigma_paperhands::constants::TAX_PERIOD_SECONDS`
/// — the hook decides with its own copy and this crate only records
/// `tax_end` for readers, so scripts/verify-marketing.ts asserts the two are
/// equal rather than one crate importing the other's number.
pub const TAX_PERIOD_SECONDS: i64 = 7 * 86_400;

// ── Campaign defaults, fixed at `init_allocation` ─────────────────────────────
/// No single wallet takes more than 5% of the bucket.
pub const DEFAULT_WALLET_CAP_BPS: u16 = 500;
/// Unique wallets with points > 0 the snapshot must count before claims open.
pub const DEFAULT_THRESHOLD_WALLETS: u16 = 100;

/// Merkle domain separators — leaf and node hashes can never collide.
pub const LEAF_PREFIX: u8 = 0x00;
pub const NODE_PREFIX: u8 = 0x01;

/// The Sigma launchpad program — the only venue that may open an allocation.
/// `init_allocation` is CPI-only: its `market` account must be the signing
/// PDA([LAUNCHPAD_MARKET_SEED, mint], LAUNCHPAD_PROGRAM_ID), which only the
/// launchpad's `create_launch_marketing` can produce, so the founder recorded
/// here is exactly the creator the launchpad recorded. Hardcoded (not a Config
/// field) for the same reason sigma-dex pins it: a compromised Config.authority
/// must not be able to repoint the venue at a program that signs whatever it
/// is told to. MUST match the launchpad's declare_id for the target cluster
/// (devnet id below — update for mainnet, exactly like `declare_id`).
/// ⚠️ THE SAME CROSS-PIN DRIFTED ONCE IN sigma-dex, SILENTLY. A different
/// crate compiles fine against a stale id; the symptom here would be every
/// `create_launch_marketing` failing its CPI with a seeds violation.
/// scripts/verify-launchpad-id-parity.ts asserts this constant equals the
/// launchpad's `declare_id!`, as it does for sigma-dex.
pub const LAUNCHPAD_PROGRAM_ID: Pubkey =
    pubkey!("NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma");
/// Mirror of the launchpad's `MARKET_SEED` — keep in lockstep with
/// sigma-launchpad/src/constants.rs (`MARKET_SEED = b"market"`).
pub const LAUNCHPAD_MARKET_SEED: &[u8] = b"market";
/// Anchor's account discriminator for the launchpad's `Market`:
/// sha256("account:Market")[..8], as `target/idl/sigma_launchpad.json` lists it.
/// Kept for readers that pin the launchpad's record by bytes (the client's
/// market decoder and the id-parity gate); the program itself trusts the
/// Market's signature, not its contents.
pub const LAUNCHPAD_MARKET_DISCRIMINATOR: [u8; 8] = [219, 190, 213, 55, 0, 227, 198, 154];
