//! Sigma DEX constants — PDA seeds + AMM defaults.
//!
//! ⚠️ TEST-ONLY DUPLICATE. The ONLY difference from the audited sigma-dex is
//! `LAUNCHPAD_PROGRAM_ID` below, repointed at the sigma-launchpad-bigred fork so
//! its `migrate → seed_pool` CPI is accepted on a local test validator. The real
//! sigma-dex is left 100% untouched. Do NOT deploy this crate anywhere but a
//! throwaway local validator.

use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const POOL_SEED: &[u8] = b"pool";
pub const POOL_AUTH_SEED: &[u8] = b"pool_auth";
pub const LP_MINT_SEED: &[u8] = b"lp_mint";

/// The Sigma launchpad program — the ONLY authorized caller of `seed_pool`
/// (graduation seeding). `seed_pool` requires its `authority` to be the
/// launchpad's market PDA — PDA([LAUNCHPAD_MARKET_SEED, token_mint],
/// LAUNCHPAD_PROGRAM_ID) — which only the launchpad's `migrate` CPI can sign
/// for. Hardcoded (not a Config field) so a compromised Config.authority cannot
/// repoint it. MUST match the launchpad's declare_id for the target cluster
/// (devnet id below — update for mainnet, exactly like `declare_id`).
// TEST-ONLY: repointed from the original launchpad (3oh7iNom…) to the
// sigma-launchpad-bigred fork so its market PDA can authorize `seed_pool` here.
pub const LAUNCHPAD_PROGRAM_ID: Pubkey =
    pubkey!("61YCj5j4wqKVjCxDxtLoDBm6odBjLxawSe12N5iATUzW");
/// Mirror of the launchpad's `MARKET_SEED` — used to re-derive its market PDA
/// when authenticating the `seed_pool` caller. Keep in lockstep with
/// sigma-launchpad/src/constants.rs (`MARKET_SEED = b"market"`).
pub const LAUNCHPAD_MARKET_SEED: &[u8] = b"market";

pub const BPS_DENOMINATOR: u64 = 10_000;

/// DEX (post-graduation) fees. MIRRORS the master revenue model in
/// `src/lib/launchpad/fees.ts` — keep the two in lockstep. The fee tier
/// depends on the token's market cap; the boundary is $15M.
///
/// STANDARD tier — $69K–$15M market cap — total 1.25% (125 bps):
///   ├─ Creator   0.35% ( 35 bps)
///   ├─ Referral  0.15% ( 15 bps)
///   ├─ House     0.50% ( 50 bps)
///   └─ Liquidity 0.25% ( 25 bps)
/// LARGE tier — $15M+ market cap — total 0.30% (30 bps):
///   ├─ Creator   0.05% (  5 bps)
///   ├─ Referral  0.00% (  0 bps)
///   ├─ House     0.05% (  5 bps)
///   └─ Liquidity 0.20% ( 20 bps)
/// On an unreferred trade the referral share stays with the House. Market cap
/// is a USD value the chain can't read directly; tier selection is driven by
/// the client today (see resolveDexTier in fees.ts). The per-recipient split
/// IS implemented, not future work: `swap` calls `fee_split(pool.large_cap)`
/// then `compute_fees`, and makes SEPARATE creator / referral / house
/// transfers on both legs; only the `lp` share stays in the pool. The fee math
/// never reads `pool.fee_bps` — that field is a display mirror of `total` (see
/// its docblock in state.rs), so `large_cap` is the single source of truth.
pub const DEFAULT_FEE_BPS: u16 = 125; // standard-tier total (1.25%)
pub const MAX_FEE_BPS: u16 = 500;

/// Market cap (USD) at/above which a pool uses the large-cap tier.
pub const DEX_LARGE_TIER_MARKET_CAP_USD: u64 = 15_000_000;

/// STANDARD tier ($69K–$15M) split (bps), sums to DEFAULT_FEE_BPS.
pub const STD_CREATOR_FEE_BPS: u16 = 35;
pub const STD_REFERRAL_FEE_BPS: u16 = 15;
pub const STD_HOUSE_FEE_BPS: u16 = 50;
pub const STD_LP_FEE_BPS: u16 = 25;

/// LARGE tier ($15M+) split (bps), sums to LARGE_FEE_BPS.
pub const LARGE_FEE_BPS: u16 = 30;
pub const LARGE_CREATOR_FEE_BPS: u16 = 5;
pub const LARGE_REFERRAL_FEE_BPS: u16 = 0;
pub const LARGE_HOUSE_FEE_BPS: u16 = 5;
pub const LARGE_LP_FEE_BPS: u16 = 20;

/// Minimum liquidity locked forever on first deposit (prevents the classic
/// first-LP share-inflation / division-by-zero edge).
pub const MIN_LIQUIDITY_LOCK: u64 = 1_000;

pub const LP_DECIMALS: u8 = 9;

/// Resolved per-recipient fee split (bps of the SOL leg) for a tier. `total`
/// equals `creator + referral + house + lp`; `swap` derives every fee from
/// here so `large_cap` is the SINGLE source of truth (no `fee_bps`/`large_cap`
/// drift). This reads the tier constants above — it does not introduce new
/// numbers.
pub struct FeeSplit {
    pub total: u16,
    pub creator: u16,
    pub referral: u16,
    pub house: u16,
    pub lp: u16,
}

/// Pick the STANDARD or LARGE split from the pool's tier flag.
pub const fn fee_split(large_cap: bool) -> FeeSplit {
    if large_cap {
        FeeSplit {
            total: LARGE_FEE_BPS,
            creator: LARGE_CREATOR_FEE_BPS,
            referral: LARGE_REFERRAL_FEE_BPS,
            house: LARGE_HOUSE_FEE_BPS,
            lp: LARGE_LP_FEE_BPS,
        }
    } else {
        FeeSplit {
            total: DEFAULT_FEE_BPS,
            creator: STD_CREATOR_FEE_BPS,
            referral: STD_REFERRAL_FEE_BPS,
            house: STD_HOUSE_FEE_BPS,
            lp: STD_LP_FEE_BPS,
        }
    }
}
