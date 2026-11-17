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
    pubkey!("NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma");
/// Mirror of the launchpad's `MARKET_SEED` — used to re-derive its market PDA
/// when authenticating the `seed_pool` caller. Keep in lockstep with
/// sigma-launchpad/src/constants.rs (`MARKET_SEED = b"market"`).
pub const LAUNCHPAD_MARKET_SEED: &[u8] = b"market";

/// The Sigma paper-hands program — the ONE transfer hook a pool's mint may
/// carry (docs/MARKETING_ALLOCATION_SPEC.md §2.4). `reject_hazardous_mint_extensions`
/// admits a `TransferHook` extension only when its program is exactly this id
/// and its authority is None; any other hook is the arbitrary-code hazard the
/// guard exists for. Pinned as a constant rather than a crate dependency for
/// the same reason the launchpad id is: the DEX must not depend on the crate
/// it guards, and a compromised Config.authority must not be able to repoint it.
/// MUST match programs/sigma-paperhands's `declare_id!` for the target cluster.
/// ⚠️ THE LAUNCHPAD PIN ABOVE DRIFTED ONCE, SILENTLY. A stale id here compiles
/// fine and then refuses every marketing coin's graduation with
/// MintHasTransferHook — on `seed_pool`, a one-shot path, with the market
/// already finalized. scripts/verify-marketing.ts's id-parity section asserts
/// this constant equals the hook's `declare_id!`.
pub const PAPERHANDS_PROGRAM_ID: Pubkey =
    pubkey!("NJYbRMyadkjMGdns2kpKqub7eUdkT3xw3Jc74uT7Fi2");

pub const BPS_DENOMINATOR: u64 = 10_000;

/// DEX (post-graduation) fees. MIRRORS the master revenue model in
/// `src/lib/launchpad/fees.ts` — keep the two in lockstep. The fee tier
/// depends on the token's market cap; the boundary is $15M.
///
/// STANDARD tier — $69K–$15M market cap — total 1.30% (130 bps). The 1.30% is
/// the TOTAL the trader pays; nothing is charged "on top" of it:
///   ├─ Creator   0.50% ( 50 bps)  ── of which up to 0.10% (10 bps) may be
///   │                                delegated to the creator's TEAM WALLET,
///   │                                leaving them 0.40%. Unset → they keep 50.
///   ├─ House     0.60% ( 60 bps)  ── Sigma's leg, NEVER touched by delegation
///   └─ Liquidity 0.20% ( 20 bps)
/// ⚠️ THIS LISTING READ 50/10/50/20 — creator 50, referral 10, HOUSE 50 — which
/// is the pre-creator-pays model and does not match the constants below (40 +
/// 10 + 60 + 20). Sigma's leg is 60 and the referral comes out of the
/// creator's, not Sigma's.
/// LARGE tier — $15M+ market cap — total 0.30% (30 bps):
///   ├─ Creator   0.05% (  5 bps)
///   ├─ Referral  0.00% (  0 bps)
///   ├─ House     0.05% (  5 bps)
///   └─ Liquidity 0.20% ( 20 bps)
/// ⚠️ THIS BLOCK SAID "on an unreferred trade the referral share stays with the
/// House" AND THE CODE DID THAT. Both were wrong. The 10 bps is carved out of
/// the CREATOR's 50, so with no team wallet set it returns to the creator and
/// Sigma takes exactly its own 60 — never 70. House keeps a folded share only
/// on a Tier 2 pool, which has no creator to return it to.
///
/// ── THE TIER IS COMPUTED PER SWAP FROM THE POOL'S OWN RESERVES (founder,
/// 2026-11-15) ── It used to be a stored flag (`Pool.large_cap`) that an
/// authority/keeper was to flip off an off-chain USD market cap, and no keeper
/// was ever built, so every pool was STANDARD forever. Now `swap` asks
/// `swap_tier_is_large` below on every trade: no oracle, no keeper, no
/// authority signature, and the stored flag prices nothing. The per-recipient
/// split is unchanged: `swap` calls `fee_split(<computed>, pool.graduated)`
/// then `compute_fees`, and makes SEPARATE creator / referral / house
/// transfers on both legs; only the `lp` share stays in the pool. The fee math
/// never reads `pool.fee_bps` or `pool.large_cap` — both are inert display
/// leftovers (see their docblocks in state.rs): `graduated` picks Tier 1 vs
/// Tier 2, and the PRE-TRADE reserves pick STANDARD vs LARGE inside Tier 1.
pub const DEFAULT_FEE_BPS: u16 = 130; // Tier 1 standard-tier total (1.30%)
pub const MAX_FEE_BPS: u16 = 500;

/// The dollar figure the LARGE tier is MEANT to start at. ⚠️ NOTHING ON CHAIN
/// READS THIS — the chain has no SOL/USD rate. It is kept as the documented
/// intent behind `LARGE_TIER_MARKET_CAP_LAMPORTS`, which is the number the
/// program actually compares against.
pub const DEX_LARGE_TIER_MARKET_CAP_USD: u64 = 15_000_000;

/// THE LARGE-TIER THRESHOLD: a pool's market cap IN LAMPORTS at or above which
/// a swap is charged the LARGE split (0.30%) instead of STANDARD (1.30%).
///
/// 170,455 SOL. A compiled native constant — NOT a dollar peg, not an
/// argument, not an account, not a feed. It corresponds to roughly $15M at
/// about $88/SOL at the time of writing (November 2026 — the same rate the
/// Zero Capital unlock was tuned at: 340.909 SOL ≈ $30K), and it drifts from
/// that dollar figure the moment SOL moves. That drift is accepted until the
/// Pyth integration lands; REVISIT THIS CONSTANT THEN. Until then the only
/// way it moves is a redeploy of this program AND of sigma-launchpad, which
/// links this crate and computes the same tier for Big Red.
pub const LARGE_TIER_MARKET_CAP_LAMPORTS: u64 = 170_455_000_000_000;

/// Is the pool's market cap at or above the LARGE-tier threshold?
///
/// `market cap in lamports = supply × sol_reserves ÷ token_reserves` — the
/// mint's LIVE supply priced at the pool's spot. Compared by CROSS-
/// MULTIPLICATION, so there is no division, no rounding rule to choose and no
/// divide-by-zero:
///
/// ```text
/// supply × sol_reserves  >=  LARGE_TIER_MARKET_CAP_LAMPORTS × token_reserves
/// ```
///
/// NO OVERFLOW, PROVEN: the left side is u64 × u64 ≤ (2^64 − 1)^2 < 2^128;
/// the right side is 170_455_000_000_000 (< 2^48) × u64 < 2^112. Both fit a
/// u128 for EVERY input, so plain `*` cannot wrap (pinned by
/// `is_large_cap_cannot_overflow`).
///
/// FALSE WHEN EITHER RESERVE IS ZERO — an empty pool has no price and
/// therefore no cap (`swap` refuses it with `EmptyPool` before this is ever
/// asked; the launchpad's Big Red reads a pool it did not create, so the
/// helper answers for itself). A zero supply is simply a zero cap: false.
///
/// EXACTLY at the threshold is LARGE (`>=`). Supply is the mint's live
/// supply, so a burn LOWERS the cap — toward the higher fee, never the lower.
pub const fn is_large_cap(supply: u64, sol_reserves: u64, token_reserves: u64) -> bool {
    if sol_reserves == 0 || token_reserves == 0 {
        return false;
    }
    (supply as u128) * (sol_reserves as u128)
        >= (LARGE_TIER_MARKET_CAP_LAMPORTS as u128) * (token_reserves as u128)
}

/// THE ONE TIER DECISION, shared by `swap` and by the launchpad's Big Red
/// (which must price its own buys exactly as the swap it is about to make):
/// the `large_cap` argument `fee_split` takes.
///
///   * `graduated` FIRST — only a pool the launchpad seeded (`seed_pool` under
///     the `migrate` CPI is the sole writer of `Pool.graduated = true`) is a
///     "launched on Sigma" pool. For every other pool this returns false
///     WITHOUT looking at a reserve: the tier maths never runs for a token
///     Sigma did not launch, and `fee_split(_, false)` is Tier 2 whatever
///     this says.
///   * `is_quote` — a pair pool's `sol_reserves` counts QUOTE BASE UNITS, not
///     lamports, and there is no quote→SOL price on chain, so a lamport
///     threshold means nothing there. PINNED TO STANDARD, always.
///   * otherwise `is_large_cap` of the reserves the caller passes — which
///     MUST be the PRE-TRADE reserves: a swap is charged the tier it starts
///     in for its whole size, and the tier snaps back the moment the cap is
///     below the line again. Nothing is stored; there is no hysteresis.
pub const fn swap_tier_is_large(
    graduated: bool,
    is_quote: bool,
    supply: u64,
    sol_reserves: u64,
    token_reserves: u64,
) -> bool {
    graduated && !is_quote && is_large_cap(supply, sol_reserves, token_reserves)
}

/// The TOTAL fee a swap charges on its SOL leg.
///
/// Sigma-launched pools (`graduated`): ROUNDED UP —
/// `ceil(sol_leg × total_bps / 10_000)` — the direction the launchpad's curve
/// and the EVM pool already round (founder, 2026-11-15). The recipient legs
/// stay floored and `lp = total − the other legs`, so the extra lamport (at
/// most one) lands in the pool. Never more than `sol_leg`: `total_bps ≤
/// 10_000`, so `ceil(x × bps / 10_000) ≤ x`.
///
/// Every other pool (the Tier 2 arm): FLOORED, exactly as it always was — the
/// schedule for a token Sigma did not launch is not touched by this change,
/// rounding included.
///
/// `None` only if the result does not fit a u64, which cannot happen for
/// `total_bps ≤ 10_000`; callers map it to their own overflow error.
pub const fn trade_fee_total(sol_leg: u64, total_bps: u16, graduated: bool) -> Option<u64> {
    let num = (sol_leg as u128) * (total_bps as u128);
    let den = BPS_DENOMINATOR as u128;
    let v = if graduated { (num + den - 1) / den } else { num / den };
    if v > u64::MAX as u128 {
        None
    } else {
        Some(v as u64)
    }
}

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
/// here, and the `large_cap` it is selected with is COMPUTED per swap
/// (`swap_tier_is_large`), never read from the pool's stored flag. This reads
/// the tier constants above — it does not introduce new numbers.
pub struct FeeSplit {
    pub total: u16,
    pub creator: u16,
    pub referral: u16,
    pub house: u16,
    pub lp: u16,
}

/// Pick the tier split. `graduated` is the pool's own stored fact;
/// `large_cap` is what `swap_tier_is_large` computed from the pre-trade
/// reserves (NOT `Pool.large_cap`, which prices nothing any more).
///
/// GRADUATED FIRST, LARGE-CAP INSIDE: `graduated ? (large_cap ? LARGE : STD)
/// : TIER2`. An external pool never reaches the large-cap arm, so Tier 2's
/// 0.70% is real on chain rather than a display-layer claim — and a Tier 2
/// pool cannot be re-priced by any market cap (`swap_tier_is_large` is false
/// for it before a reserve is read, and this arm ignores the flag anyway).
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

// ──────────────────────────────────────────────────────────────────────────
// Gold — docs/TOKEN_CONTRACTS_SPEC.md §3. APPENDED.
// ──────────────────────────────────────────────────────────────────────────

/// The Sigma Gold program — the SECOND transfer hook a pool's mint may carry
/// (after paper-hands). `reject_hazardous_mint_extensions` admits a
/// `TransferHook` whose program is exactly this id with its authority None;
/// `swap` routes a Gold pool's creator leg into the program's vault, or waives
/// it inside the creator's hour. Pinned as a constant for the same reason the
/// paper-hands and launchpad ids are: the DEX must not depend on the crate it
/// guards. MUST match programs/sigma-gold's `declare_id!` for the target
/// cluster; scripts/verify-launchpad-id-parity.ts asserts it.
pub const GOLD_PROGRAM_ID: Pubkey = pubkey!("9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz");
/// Mirrors of sigma-gold's seeds (programs/sigma-gold/src/constants.rs).
pub const GOLD_CONFIG_SEED: &[u8] = b"gold";
pub const GOLD_VAULT_SEED: &[u8] = b"gold_vault";

// ── sigma-gold's `GoldConfig`, read by offset ──────────────────────────────
// No crate dependency, deliberately (see above); the layout is spec §3's field
// order with every field FIXED-WIDTH (quote_mint is a Pubkey with the zero key
// for "lamports", not an Option — borsh's Option is variable-length and would
// move every later field), and scripts/verify-gold.ts pins every offset
// against the IDL the struct builds to. `mint` at 8, `creator` at 40,
// `hour_utc` at 72, `quote_mint` at 73, `acc_per_share: u128` at 105,
// `eligible_supply` 121, `total_reflected` 129, `accounted` 137, `holders:
// u32` 145, `bump` 149, `vault_bump` 150 → 151 bytes with the discriminator.
/// sha256("account:GoldConfig")[..8] — Anchor's discriminator for that struct.
pub const GOLD_CONFIG_DISCRIMINATOR: [u8; 8] = [133, 168, 47, 77, 130, 154, 152, 41];
pub const GOLD_CONFIG_LEN: usize = 151;
pub const GOLD_CONFIG_MINT_OFFSET: usize = 8;
pub const GOLD_CONFIG_HOUR_OFFSET: usize = 8 + 32 + 32;
pub const GOLD_CONFIG_BUMP_OFFSET: usize = 149;
pub const GOLD_CONFIG_VAULT_BUMP_OFFSET: usize = 150;

/// The hour window is wall-clock UTC — the same two numbers as
/// sigma-gold/src/constants.rs, pinned equal by scripts/verify-gold.ts.
pub const SECONDS_PER_HOUR: i64 = 3_600;
pub const SECONDS_PER_DAY: i64 = 86_400;

// ──────────────────────────────────────────────────────────────────────────
// The LAUNCH TEAM WALLET on the AMM — docs/TOKEN_CONTRACTS_SPEC.md §1.6 D8.
// APPENDED.
// ──────────────────────────────────────────────────────────────────────────
//
// ⚠️ THE RESIDUAL THIS CLOSES. The 10 bps team-wallet slice is carved out of
// the CREATOR's leg, and on the bonding curve the launchpad pays it to the one
// wallet the creator recorded at creation (`LaunchReferral`, one-shot, no
// setter, no close). The AMM did not read that account at all: it honoured a
// referrer supplied by whoever SENT the swap. So a team wallet did not survive
// graduation — the moment a market migrated, any trader's referrer word won,
// and 10 bps of the creator's leg could be pointed at an arbitrary wallet with
// no badge check anywhere on the path. `swap` now derives the referrer from
// this PDA on every market that HAS a creator, and does not read the caller's
// nominee there at all.
//
// WHY THESE ARE READ BY OFFSET AND NOT THROUGH THE LAUNCHPAD CRATE.
// sigma-launchpad depends on sigma-dex (graduation CPIs `seed_pool`), so a
// dependency the other way is a cycle cargo will not build. It is also the
// same rule the Gold block above states: the DEX must not depend on the crate
// it reads, and a compromised `Config.authority` must not be able to repoint
// what it trusts. The layout below is sigma-launchpad/src/state.rs's
// `LaunchReferral` field order, every field fixed-width.

/// Mirror of the launchpad's `REFERRAL_SEED` — ["referral", mint], its own PDA.
/// Keep in lockstep with sigma-launchpad/src/constants.rs
/// (`REFERRAL_SEED = b"referral"`), exactly like `LAUNCHPAD_MARKET_SEED` above.
pub const LAUNCHPAD_REFERRAL_SEED: &[u8] = b"referral";

/// sha256("account:LaunchReferral")[..8] — Anchor's discriminator for that
/// struct. Pinned by `launch_referral_discriminator_is_anchors` in the unit
/// tests, the same way the Gold one is.
pub const LAUNCH_REFERRAL_DISCRIMINATOR: [u8; 8] = [121, 190, 190, 159, 32, 172, 203, 153];
/// 8 (discriminator) + 32 (`mint`) + 32 (`wallet`) + 1 (`bump`).
pub const LAUNCH_REFERRAL_LEN: usize = 73;
pub const LAUNCH_REFERRAL_MINT_OFFSET: usize = 8;
pub const LAUNCH_REFERRAL_WALLET_OFFSET: usize = 8 + 32;
pub const LAUNCH_REFERRAL_BUMP_OFFSET: usize = 8 + 32 + 32;

// ──────────────────────────────────────────────────────────────────────────
// Bagwork — BAGWORK_CONTRACT_SPEC.md §7. APPENDED.
// ──────────────────────────────────────────────────────────────────────────

/// The Sigma Bagwork program — the THIRD transfer hook a pool's mint may carry
/// (after paper-hands and Gold), and the ONLY program whose mint may carry a
/// transfer-fee config at all. Pinned as a constant for the same reason the
/// other three ids are: the DEX must not depend on the crate it guards, and a
/// compromised `Config.authority` must not be able to repoint what it trusts.
/// ⚠️ MUST MATCH programs/sigma-bagwork's `declare_id!` and Anchor.toml's
/// `sigma_bagwork`; scripts/verify-launchpad-id-parity.ts asserts all three.
/// NOT DEPLOYED — sigma_bagwork has never shipped, so unlike the other four
/// pins this id is still free to move, and the gate pins the copies to each
/// other rather than to a live cluster address.
pub const BAGWORK_PROGRAM_ID: Pubkey = pubkey!("6ujwEeTEEXZndMzsQiahcoDm35Gv7CXyAtEs8YuRANTm");
/// Mirror of sigma-bagwork's `BAGWORK_SEED`: the config PDA ["bagwork", mint],
/// which is also the mint's withdraw-withheld authority. Keep in lockstep with
/// programs/sigma-bagwork/src/constants.rs, exactly like the Gold seeds above.
pub const BAGWORK_CONFIG_SEED: &[u8] = b"bagwork";

/// Mirror of sigma-bagwork's `MAX_TAX_BPS` (3.00%) — the ceiling its
/// `initialize` enforces on `tax_bps` before it will accept a mint.
///
/// ⚠️ THIS IS NOT DECORATION, IT IS THE WHOLE SECURITY MARGIN OF THE FEE ARM.
/// The other clauses of the Bagwork admission are *shape* checks, and the one
/// that looks strongest is the weakest: the withdraw-withheld authority must
/// equal PDA(["bagwork", mint], BAGWORK_PROGRAM_ID), and that address is
/// derivable from any mint by anybody, with nobody having to call
/// sigma_bagwork::initialize for it to derive. So "the withdraw authority is
/// the Bagwork config PDA" does not prove a Bagwork launch — it proves only
/// that whoever built the mint could run `find_program_address`. A literal
/// bound on the rate is what makes that gap survivable: without it, a mint
/// with a burned fee authority, that PDA as withdraw authority and a 9_999 bps
/// fee satisfies every other clause, and every pool transfer of it would be
/// taxed 99.99% into an account nobody can sign for.
pub const BAGWORK_MAX_TAX_BPS: u16 = 300;

// ──────────────────────────────────────────────────────────────────────────
// The per-launch FEE SPLIT — docs/fee-split-pivot-2026-10-11.md §6.2 / §6.4.
// APPENDED. (The launch kind whose mirror sat here was scrapped by that pivot
// before it ever reached the DEX wire: the deployed IDL ends at error 6025.)
// ──────────────────────────────────────────────────────────────────────────
//
// A launch created through `create_launch_split` records, once and
// immutably, how its creator leg is divided three ways — TEAM / DEV /
// HOLDERS — as whole bps of the Solana leg's 50. The DEX reads that record
// exactly the way it reads `LaunchReferral` above (by offset, no crate
// dependency, the LAUNCHPAD is the only program that can have written it) and
// carves the pool's creator leg by the same ratio; a pool whose launch has no
// such record is a LEGACY pool and trades exactly as before.

/// Mirror of the launchpad's `SPLIT_SEED` — ["split", mint], its own PDA.
/// Keep in lockstep with sigma-launchpad/src/constants.rs
/// (`SPLIT_SEED = b"split"`), exactly like `LAUNCHPAD_REFERRAL_SEED` above.
pub const LAUNCHPAD_SPLIT_SEED: &[u8] = b"split";

/// sha256("account:LaunchSplit")[..8] — Anchor's discriminator for that
/// struct. Pinned by `launch_split_discriminator_is_anchors` in the unit
/// tests, the same way the LaunchReferral and Gold ones are.
pub const LAUNCH_SPLIT_DISCRIMINATOR: [u8; 8] = [22, 202, 94, 61, 172, 64, 92, 193];
/// 8 (discriminator) + 32 (`mint`) + 32 (`team_wallet`) + 2 (`team_bps`) +
/// 2 (`dev_bps`) + 2 (`holders_bps`) + 1 (`bump`) — the launchpad's
/// `LaunchSplit`, every field fixed-width, read by offset for the same reason
/// `LaunchReferral` is.
pub const LAUNCH_SPLIT_LEN: usize = 79;
pub const LAUNCH_SPLIT_MINT_OFFSET: usize = 8;
pub const LAUNCH_SPLIT_TEAM_WALLET_OFFSET: usize = 8 + 32;
pub const LAUNCH_SPLIT_TEAM_BPS_OFFSET: usize = 8 + 32 + 32;
pub const LAUNCH_SPLIT_DEV_BPS_OFFSET: usize = LAUNCH_SPLIT_TEAM_BPS_OFFSET + 2;
pub const LAUNCH_SPLIT_HOLDERS_BPS_OFFSET: usize = LAUNCH_SPLIT_DEV_BPS_OFFSET + 2;
pub const LAUNCH_SPLIT_BUMP_OFFSET: usize = LAUNCH_SPLIT_HOLDERS_BPS_OFFSET + 2;

/// The denominator of a split — the launchpad's `LEG_BPS = CREATOR_FEE_BPS =
/// 50`, which `create_launch_split` requires `team + dev + holders` to sum to.
///
/// ⚠️ A RATIO OF THE LEG, NEVER AN ABSOLUTE RATE. On this AMM the creator leg
/// is 50 bps only on the STANDARD tier; the LARGE tier's is 5
/// (`LARGE_CREATOR_FEE_BPS + LARGE_REFERRAL_FEE_BPS`). So `team_bps` etc. are
/// always applied as `cut = gross_leg × bps / SPLIT_LEG_BPS`, where the gross
/// leg is whatever this tier's `creator + referral` bps of the SOL leg come to
/// — charging them as bps of the trade would take 50 bps out of a 30-bps
/// total above $15M.
pub const SPLIT_LEG_BPS: u16 = 50;
const _: () = assert!(
    STD_CREATOR_FEE_BPS + STD_REFERRAL_FEE_BPS == SPLIT_LEG_BPS,
    "the standard tier's gross creator leg IS the split denominator"
);

// ── Quote-mint AUTHORITY policy (review M-2, 2026-11-01) ────────────────────
// Mirrors sigma-launchpad's constants of the same names. Applies to the QUOTE
// mint only (`init_pool_quote`); the POOL TOKEN mint keeps the founder's
// 2026-09-21 tokenized-equity decision (permanent delegate etc. admitted).
// A quote mint with a live mint authority, freeze authority, PermanentDelegate,
// NonTransferable or DefaultAccountState=Frozen is refused.
// ⚠️ THAT REFUSES USDC / USDT / PYUSD. Flip a flag below (any issuer) or list
// the mint in DEX_QUOTE_TRUSTED_ISSUER_MINTS (that issuer only) to admit one.
pub const DEX_QUOTE_ALLOW_MINT_AUTHORITY: bool = false;
pub const DEX_QUOTE_ALLOW_FREEZE_AUTHORITY: bool = false;
pub const DEX_QUOTE_TRUSTED_ISSUER_MINTS: [Pubkey; 0] = [];
/// ⚠️ CONFLICTS WITH THE FOUNDER'S 2026-09-21 DECISION as it applied to QUOTE
/// mints ("a stock-paired quote asset is still quotable" — STRCx-class
/// tokenized equity carries a live PermanentDelegate). Review M-2 asked for the
/// refusal; set this to `true` to restore the old quote-side behaviour, or list
/// specific mints in DEX_QUOTE_TRUSTED_ISSUER_MINTS. Pool-token mints are NOT
/// affected either way.
pub const DEX_QUOTE_ALLOW_PERMANENT_DELEGATE: bool = false;

// ── Fee sharing (2026-11-15) ────────────────────────────────────────────────
/// The Sigma fee-sharing program. A creator who hands a market's creator leg
/// over gets a config PDA under THIS id, and that config becomes `pool.creator`
/// (`seed_pool` for a market handed over before graduation, `set_pool_creator`
/// after). `swap` then pays the WHOLE creator leg to the config's fee vault
/// and reads no split. Pinned as a constant for the reason every id above is:
/// the fee program depends on the launchpad, which depends on this crate, so
/// a crate dependency would be a cycle — and a compromised Config.authority
/// must not be able to repoint it.
/// MUST match programs/sigma-fee-sharing's `declare_id!` AND the launchpad's
/// constant of the same name. ⚠️ A MISMATCH DOES NOT FAIL, IT LEAKS: a pool
/// seeded with the launchpad's idea of the config would not derive here, and
/// `swap` would carve its leg by the old split (team and holders paid around
/// the locked share list). `fee_sharing_program_id_is_the_literal` pins the
/// literal; the cross-crate comparison is verify-launchpad-id-parity's.
pub const FEE_SHARING_PROGRAM_ID: Pubkey =
    pubkey!("EkC4tM9q89B3KUw2Z8U4ShY7hYbHmRGwRB6ydg1LtAJo");
/// Mirror of the fee program's `SHARING_CONFIG_SEED` — ["sharing-config",
/// mint] under FEE_SHARING_PROGRAM_ID is the one address a handed-over pool's
/// `creator` can be.
pub const SHARING_CONFIG_SEED: &[u8] = b"sharing-config";

/// ["fee_vault", recipient] — a System-owned, data-less PDA under THIS
/// program (review 2026-11-01, DEX H-2). Every creator / team / recorded-
/// referral cut on a SOL pool Sigma seeded is credited here instead of to the
/// wallet, and only `claim_fee_vault`, signed by the recipient, drains it.
///
/// WHY THE DEX OWNS ITS OWN VAULTS RATHER THAN CREDITING THE LAUNCHPAD'S.
/// Crediting is ownership-agnostic — the DEX could add lamports to the
/// launchpad's ["fee_vault", r] just as well. Taking them OUT is not: a
/// System-owned PDA only moves lamports through a system transfer the
/// DERIVING program signs for with `invoke_signed`, and the runtime derives
/// the signer from the caller's own program id. So a vault derived under the
/// launchpad id can only ever be drained by launchpad code. Crediting it from
/// here would make every DEX fee's release depend on another program's
/// deployed claim instruction and on this crate's pinned LAUNCHPAD_PROGRAM_ID
/// matching the deployed one (a mismatch strands the money at an address no
/// program can sign for). A DEX-owned vault is drained by DEX code, from the
/// same id that derived it. Same seed bytes as the launchpad's, different
/// program id, so the two never alias.
pub const FEE_VAULT_SEED: &[u8] = b"fee_vault";
