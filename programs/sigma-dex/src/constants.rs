//! Sigma DEX constants — PDA seeds + AMM defaults.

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
/// ⚠️ THIS DRIFTED ONCE, SILENTLY, AND NOTHING CAUGHT IT.
/// The launchpad's `declare_id!` moved to the v2 address for the Phase I devnet
/// deploy and this constant stayed on v1. Nothing failed at build time: it is a
/// different crate, `cargo check` is happy, and `verify:all` does not compare
/// them. The only symptom would have been a v2 market reaching graduation and
/// `migrate` being rejected by `seeds::program` — months later, on the one code
/// path that cannot be retried, with the market already finalized.
/// scripts/verify-launchpad-id-parity.ts now asserts the two agree.
pub const LAUNCHPAD_PROGRAM_ID: Pubkey =
    pubkey!("G9EfRXpp8vioiwqPffEfYaiMggr4F2CAB2iAwrMUzc8c");
/// Mirror of the launchpad's `MARKET_SEED` — used to re-derive its market PDA
/// when authenticating the `seed_pool` caller. Keep in lockstep with
/// sigma-launchpad/src/constants.rs (`MARKET_SEED = b"market"`).
pub const LAUNCHPAD_MARKET_SEED: &[u8] = b"market";

pub const BPS_DENOMINATOR: u64 = 10_000;

/// The Bagwork transfer-hook program — the ONE transfer hook, and the ONE
/// transfer-fee config, a pool's mint may carry (BAGWORK_CONTRACT_SPEC.md §7;
/// founder, 2026-09-30: "allow Sigma's own hook on Sigma's own launches").
/// `reject_hazardous_mint_extensions` admits exactly the extension set a
/// Bagwork launch mint carries — hook program == this id with its authority
/// burned, fee config with its authority burned and its withdraw authority
/// the Bagwork config PDA — and keeps refusing everything else.
/// ⚠️ MUST MATCH programs/sigma-bagwork's `declare_id!`, the same way
/// LAUNCHPAD_PROGRAM_ID above must match the launchpad's.
pub const BAGWORK_PROGRAM_ID: Pubkey = pubkey!("6ujwEeTEEXZndMzsQiahcoDm35Gv7CXyAtEs8YuRANTm");
/// Mirror of sigma-bagwork's BAGWORK_SEED: the config PDA ["bagwork", mint]
/// that is also the mint's withdraw-withheld authority.
pub const BAGWORK_CONFIG_SEED: &[u8] = b"bagwork";

/// DEX (post-graduation) fees. MIRRORS the master revenue model in
/// `src/lib/launchpad/fees.ts` — keep the two in lockstep. The fee tier
/// depends on the token's market cap; the boundary is $15M.
///
/// STANDARD tier — $69K–$15M market cap — total 1.30% (130 bps):
///   ├─ Creator   0.50% ( 50 bps)
///   ├─ Referral  0.10% ( 10 bps)
///   ├─ House     0.50% ( 50 bps)
///   └─ Liquidity 0.20% ( 20 bps)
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
/// its docblock in state.rs), so the TIER FLAGS are the single source of
/// truth: `graduated` picks Tier 1 vs Tier 2, and `large_cap` picks STANDARD
/// vs LARGE inside Tier 1.
pub const DEFAULT_FEE_BPS: u16 = 130; // Tier 1 standard-tier total (1.30%)
pub const MAX_FEE_BPS: u16 = 500;

/// Market cap (USD) at/above which a pool uses the large-cap tier.
pub const DEX_LARGE_TIER_MARKET_CAP_USD: u64 = 15_000_000;

/// TIER 1, STANDARD ($69K–$15M) split (bps), sums to DEFAULT_FEE_BPS.
///
/// The referral is an ON-CHAIN leg: `swap` routes it to the referrer account
/// inside the same transaction, so the referrer sees the payment on chain.
/// ⚠️ IT IS CARVED OUT OF THE CREATOR'S LEG, NOT SIGMA'S — AND THIS BLOCK USED
/// TO SAY THE OPPOSITE. It read "carved out of Sigma's share (referral 10 +
/// house 50 = the 60 bps Sigma leg)", which was the previous model. Under
/// creator-pays the direction is inverted: Sigma's leg is whole at 60 bps and
/// the creator funds referrals out of theirs (50 - 10 = 40). The trader's
/// total never moved, and the four legs still sum to it.
///
/// Do not fold the referral into `house` at the constant level; that would
/// make the payout a treasury-side promise instead of a trustless transfer.
/// Folding at RUNTIME is a different thing and is deliberate — see the
/// `Referrer` enum in lib.rs for where each unpayable case lands.
pub const STD_CREATOR_FEE_BPS: u16 = 40;
pub const STD_REFERRAL_FEE_BPS: u16 = 10;
pub const STD_HOUSE_FEE_BPS: u16 = 60;
pub const STD_LP_FEE_BPS: u16 = 20;

/// TIER 1, LARGE ($15M+) split (bps), sums to LARGE_FEE_BPS.
pub const LARGE_FEE_BPS: u16 = 30;
pub const LARGE_CREATOR_FEE_BPS: u16 = 5;
pub const LARGE_REFERRAL_FEE_BPS: u16 = 0;
pub const LARGE_HOUSE_FEE_BPS: u16 = 5;
pub const LARGE_LP_FEE_BPS: u16 = 20;

/// TIER 2 (0.70%) — a pair Sigma did NOT launch, trading on the Sigma DEX.
/// No creator leg (there is no launchpad creator to pay) and no LP leg (Sigma
/// is routing someone else's pair, not running the venue). Reached only when
/// `Pool.graduated == false`, which is precisely "not seeded by our launchpad"
/// — `seed_pool` is the only writer that sets it true, and only the launchpad
/// `migrate` CPI can call it.
pub const TIER2_FEE_BPS: u16 = 70;
pub const TIER2_CREATOR_FEE_BPS: u16 = 0;
pub const TIER2_REFERRAL_FEE_BPS: u16 = 20;
pub const TIER2_HOUSE_FEE_BPS: u16 = 50;
pub const TIER2_LP_FEE_BPS: u16 = 0;

/// Compile-time proof that EVERY tier's four legs sum to its own total.
///
/// ⚠️ THIS CRATE HAD NO SUM ASSERT AT ALL until this change, unlike
/// sigma-launchpad — so a split that did not add up compiled and shipped, and
/// the only thing standing between a typo and mis-split real money was review.
/// One assert per tier, because a single STANDARD assert would leave LARGE and
/// TIER 2 exactly as unguarded as everything was before.
const _: () = assert!(
    STD_CREATOR_FEE_BPS + STD_REFERRAL_FEE_BPS + STD_HOUSE_FEE_BPS + STD_LP_FEE_BPS
        == DEFAULT_FEE_BPS,
    "TIER 1 STANDARD legs must sum to DEFAULT_FEE_BPS"
);
const _: () = assert!(
    LARGE_CREATOR_FEE_BPS + LARGE_REFERRAL_FEE_BPS + LARGE_HOUSE_FEE_BPS + LARGE_LP_FEE_BPS
        == LARGE_FEE_BPS,
    "TIER 1 LARGE legs must sum to LARGE_FEE_BPS"
);
const _: () = assert!(
    TIER2_CREATOR_FEE_BPS + TIER2_REFERRAL_FEE_BPS + TIER2_HOUSE_FEE_BPS + TIER2_LP_FEE_BPS
        == TIER2_FEE_BPS,
    "TIER 2 legs must sum to TIER2_FEE_BPS"
);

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

/// Pick the tier split from the pool's two flags.
///
/// GRADUATED FIRST, LARGE-CAP INSIDE: `graduated ? (large_cap ? LARGE : STD)
/// : TIER2`. An external pool never reaches the large-cap arm, so Tier 2's
/// 0.70% is real on chain rather than a display-layer claim — and a Tier 2
/// pool cannot be re-priced by flipping `large_cap` (see `set_pool_tier`,
/// which now refuses that outright).
pub const fn fee_split(large_cap: bool, graduated: bool) -> FeeSplit {
    if !graduated {
        FeeSplit {
            total: TIER2_FEE_BPS,
            creator: TIER2_CREATOR_FEE_BPS,
            referral: TIER2_REFERRAL_FEE_BPS,
            house: TIER2_HOUSE_FEE_BPS,
            lp: TIER2_LP_FEE_BPS,
        }
    } else if large_cap {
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

// ──────────────────────────────────────────────────────────────────────────
// Phase I — quote-denominated pools. See docs/quote-vault-phase-i.md.
// ──────────────────────────────────────────────────────────────────────────

/// PDA seed for `PoolQuote` — the SIBLING that names a pool's quote asset.
/// ["pool_quote", token_mint]. ABSENT MEANS SOL.
///
/// ⚠️ A SIBLING, NOT A FIELD ON `Pool`, AND THAT IS FORCED.
/// src/lib/solana/dexPoolDecode.ts pins POOL_ACCOUNT_LEN = 8 + 126 and rejects
/// any other length outright — deliberately, "so a layout drift or a
/// wrong-account buffer fails loudly instead of decoding stale trailing bytes".
/// Adding a field to `Pool` would break the decode of every pool already on
/// chain, in that client and in the launchpad's own `read_pool`. The repo
/// answered this twice before with a sibling (BigRedState and QuoteConfig, both
/// beside Market); this is the third.
pub const POOL_QUOTE_SEED: &[u8] = b"pool_quote";

/// PDA seed for the pool's quote token account — ["pool_quote_vault", mint].
/// This is what `sol_reserves` cannot be: that field mirrors LAMPORTS on the
/// Pool PDA and cannot hold an SPL token.
pub const POOL_QUOTE_VAULT_SEED: &[u8] = b"pool_quote_vault";
