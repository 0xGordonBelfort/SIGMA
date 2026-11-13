//! Seeds, the grant size, the launchpad pin, and the Market offsets this
//! program reads without a crate dependency (spec §8.1).

use anchor_lang::prelude::*;

/// The grant, in bps OF CURVE + GRANT (founder change 3): exactly three
/// percent of the curve's 1e9 plus the grant itself, so with no marketing
/// bucket it is exactly 3% of what exists after the create and the curve's
/// 1e9 is 97.000%. The launchpad hands `grant_amount` its `TOTAL_SUPPLY`
/// (1e15, the curve's), so the grant is `total × 300 / (10_000 − 300)` —
/// 30_927_835_051_546 base units, 30,927,835.05… tokens, floored because the
/// division is not exact. ONE constant, as the founder named it: a marketing
/// bucket dilutes the curve and the grant alike (at the slider's 2,000-bps end
/// the grant is 2.51% of the mint's supply) — the launchpad pins the share at
/// each slider position (`zerocap_grant_share_tests`). Not an argument:
/// nothing to tune, nothing to mis-send.
pub const GRANT_BPS: u16 = 300;
pub const BPS: u64 = 10_000;

/// Floor on `unlock_window_seconds`.
///
/// DEFAULT (every deployable build): 3_600 s — the doc's (§8 F2c) production
/// recommendation, now the floor rather than advice, so an authority typo or a
/// stale script cannot stamp grants with a seconds-long "sustained" hold that
/// a single block's price spike satisfies. FLAGGED FOR THE FOUNDER: 3_600 is
/// the engineering default (audit #10), not a decided business number.
///
/// `--features localnet` ONLY (scripts/test-localnet.sh builds zerocap with
/// it): 2 s, so the localnet suites can sleep through a window — there is no
/// clock warp on a real validator. Never deploy a `localnet` build.
///
/// ⚠️ `record_grant` re-checks the rule against the CONFIG, so a deployed
/// config carrying a window below this floor makes every Zero Capital create
/// fail `BadWindow` until `set_unlock` raises it. Raise the config's window
/// BEFORE upgrading to a default build.
pub const MIN_UNLOCK_WINDOW_SECONDS: i64 = if cfg!(feature = "localnet") { LOCALNET_MIN_UNLOCK_WINDOW_SECONDS } else { DEFAULT_MIN_UNLOCK_WINDOW_SECONDS };
/// The deployable floor (no `localnet` feature). Founder to confirm 3_600.
pub const DEFAULT_MIN_UNLOCK_WINDOW_SECONDS: i64 = 3_600;
/// The `--features localnet` floor — what tests/zerocap*.ts mirror.
pub const LOCALNET_MIN_UNLOCK_WINDOW_SECONDS: i64 = 2;
/// Ceiling on the window: an authority typo cannot lock a grant for years.
/// Graduation still unlocks regardless.
pub const MAX_UNLOCK_WINDOW_SECONDS: i64 = 30 * 24 * 60 * 60;
/// The challenge level is never below half the unlock, so a challenge is
/// always reachable: a band that put the level at zero would make the hold
/// unchallengeable and the window a plain timer.
pub const MAX_CHALLENGE_BAND_BPS: u16 = 5_000;

/// PDA ["zerocap_config"] — Sigma's authority-tuned unlock threshold.
pub const CONFIG_SEED: &[u8] = b"zerocap_config";
/// PDA ["zerocap", mint] — one grant row per Zero Capital launch.
pub const GRANT_SEED: &[u8] = b"zerocap";
/// PDA ["zerocap_vault", mint] — the Token-2022 account the launchpad mints
/// the grant into. Its authority is the grant PDA, so only `claim` — signed
/// by the grant's seeds, gated on the unlock — can move it. A Token-2022 mint
/// with no freeze authority has nothing else that can hold tokens still (F2).
pub const VAULT_SEED: &[u8] = b"zerocap_vault";

/// The Sigma launchpad program — the only venue that may record a grant.
/// `record_grant` is CPI-only: its `market` account must be the signing
/// PDA([LAUNCHPAD_MARKET_SEED, mint], LAUNCHPAD_PROGRAM_ID), which only the
/// launchpad's `create_launch_zerocap` can produce, so `creator` here is
/// exactly the creator the launchpad recorded. Hardcoded (not a config field)
/// for the reason sigma-gold, sigma-dex and sigma-marketing pin it: nothing
/// with a key may repoint the venue at a program that signs whatever it is
/// told to.
/// ⚠️ MUST match the launchpad's declare_id for the target cluster — a stale
/// id compiles fine and then every `create_launch_zerocap` fails its CPI with
/// a seeds violation. scripts/verify-launchpad-id-parity.ts asserts this
/// constant equals the launchpad's `declare_id!`, as it does for gold's.
pub const LAUNCHPAD_PROGRAM_ID: Pubkey =
    pubkey!("NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma");
/// Mirror of the launchpad's `MARKET_SEED` — keep in lockstep with
/// sigma-launchpad/src/constants.rs (`MARKET_SEED = b"market"`).
pub const LAUNCHPAD_MARKET_SEED: &[u8] = b"market";

// ── The launchpad's `Market`, read BY OFFSET ────────────────────────────────
// No crate dependency in this direction: the launchpad depends on THIS crate
// (for the CPI), so this crate cannot depend on the launchpad. The DEX reads
// launchpad accounts the same way, and src/lib/solana/marketDecode.ts pins the
// same three offsets for the app. Derived from the field order in
// programs/sigma-launchpad/src/state.rs — the unit tests re-derive them.
/// 8 (discriminator) + 32 (mint) + 32 (creator) + 1 (launch_mode).
pub const MARKET_VIRTUAL_SOL_OFFSET: usize = 73;
/// virtual_sol is a u64.
pub const MARKET_VIRTUAL_TOKEN_OFFSET: usize = 81;
/// After virtual_token: real_sol_reserves, real_token_reserves,
/// lp_reserved_tokens, fixed_raise_target, total_contributed (5 × u64 = 40)
/// and whitelist_root ([u8; 32]): 89 + 40 + 32.
pub const MARKET_STATUS_OFFSET: usize = 161;
/// The shortest `Market` that holds every byte `claim`, `arm` and
/// `challenge` read.
pub const MARKET_MIN_LEN: usize = 162;
/// `MarketStatus::Active` — borsh encodes the enum's first variant as 0;
/// `Graduated` is 1. Anything other than Active means the curve has closed
/// and the grant is liquid regardless of FDV.
pub const MARKET_STATUS_ACTIVE: u8 = 0;
