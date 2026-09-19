//! Sigma launchpad constants — PDA seeds + pump.fun-style curve defaults.
//! These curve params are the DEFAULTS baked into `Config` at init; the
//! authority can override them via `update_config`.

/// PDA seeds (match the client: src/lib/solana/programs.ts).
pub const CONFIG_SEED: &[u8] = b"config";
pub const MARKET_SEED: &[u8] = b"market";
pub const VAULT_SEED: &[u8] = b"vault";
pub const CONTRIBUTION_SEED: &[u8] = b"contribution";

/// SPL token: 1,000,000,000 supply at 6 decimals.
pub const TOKEN_DECIMALS: u8 = 6;
pub const TOTAL_SUPPLY: u64 = 1_000_000_000 * 1_000_000; // 1e9 * 1e6

/// pump.fun bonding-curve defaults (base units).
/// Virtual reserves seed the constant-product price at launch.
pub const INIT_VIRTUAL_SOL: u64 = 30 * 1_000_000_000; // 30 SOL in lamports
pub const INIT_VIRTUAL_TOKEN: u64 = 1_073_000_000 * 1_000_000; // 1.073B tokens
/// Tokens sold along the curve; the remainder is reserved for the LP.
pub const CURVE_TOKENS: u64 = 793_100_000 * 1_000_000; // 793.1M
pub const LP_RESERVED_TOKENS: u64 = TOTAL_SUPPLY - CURVE_TOKENS; // ~206.9M

/// Graduation: the SOL-completion point of the curve (~$69K FDV at a reference
/// SOL price). On-chain can't read USD, so we graduate on real SOL collected —
/// exactly like pump.fun.
pub const GRADUATION_SOL_THRESHOLD: u64 = 85 * 1_000_000_000; // ~85 SOL

/// Fixed-raise presale hard cap.
pub const PRESALE_FIXED_TARGET_LAMPORTS: u64 = 1_000 * 1_000_000_000; // 1,000 SOL

/// Fees (bps) — BONDING CURVE, PLATFORM-LAUNCHED TOKENS. Founder-locked
/// 2026-09-06. Total 1.30%, FLAT FOREVER, NO CLIFF: the $15M tier applies only
/// after graduation, on the AMM, where a pool and a market cap exist.
///
///   ├─ Creator   0.50% ( 50 bps)  → the launch creator's wallet
///   ├─ Referral  0.10% ( 10 bps)  → HELD IN TREASURY for now (see below)
///   ├─ LP        0.20% ( 20 bps)  → stays in the Market PDA, seeds the pool
///   └─ Treasury  0.50% ( 50 bps)  → Sigma treasury
///                ─────
///      Total     1.30% (130 bps)
///
/// ⚠️ THESE ARE READ BY THE PROGRAM. That sentence is the whole point of this
/// rewrite. The previous values (45/15/70) were DEAD: a grep for
/// CREATOR_FEE_BPS / REFERRAL_FEE_BPS / HOUSE_FEE_BPS across this crate
/// returned only their own declarations. The runtime rate was
/// `config.trade_fee_bps` and the entire fee went to `platform_treasury` in one
/// transfer — there was no split anywhere on chain, only in comments and in
/// src/lib/launchpad/fees.ts. `assert_fee_split_sums()` below now makes the
/// arithmetic a compile-time property, and `split_trade_fee` in lib.rs is the
/// single place that applies it.
///
/// WHY REFERRAL IS ITS OWN CONSTANT WHILE ROUTING TO THE TREASURY.
/// The referral programme is not live. Folding its 10 bps into TREASURY_FEE_BPS
/// would lose the distinction and make turning referrals on a fee CHANGE for
/// every existing market. Keeping it named means the day it ships, the only
/// edit is the destination in `split_trade_fee` — the totals traders pay never
/// move.
///
/// ⚠️ TWO MODELS LIVE ON THIS CHAIN, AND THAT IS DELIBERATE. The bonding
/// referral is Sigma-funded and dormant; the creator-pays model applies only to
/// graduated DEX pools. sigma-dex carves its 10 bps out of the CREATOR's leg
/// (40/20/10/60), while the bonding leg below is still carved from Sigma's and
/// folds into the treasury because nothing pays it out yet. Do not "harmonize"
/// the two: there is no payout to re-route here and no creator leg to carve
/// from until referrals ship.
pub const BPS_DENOMINATOR: u64 = 10_000;
pub const TRADE_FEE_BPS: u16 = 130; // 1.30% total bonding-curve trading fee
pub const CREATOR_FEE_BPS: u16 = 50; // 0.50% → token creator
pub const REFERRAL_FEE_BPS: u16 = 10; // 0.10% → referrals (held in treasury)
pub const LP_FEE_BPS: u16 = 20; // 0.20% → LP reserve, seeds the pool
pub const TREASURY_FEE_BPS: u16 = 50; // 0.50% → Sigma treasury
pub const GRADUATION_FEE_BPS: u16 = 0; // optional fee skimmed at graduation
pub const MAX_FEE_BPS: u16 = 500; // safety cap on configurable fees

/// Compile-time proof that the legs sum to the total.
///
/// A `const` evaluated at compile time: if the four shares stop summing to
/// TRADE_FEE_BPS the crate fails to BUILD, so a split that does not add up can
/// never reach a validator. This is the guard whose absence let the 45/15/70
/// fiction sit in this file — those three summed to 130 too, but nothing
/// checked that they matched what the program actually did with the money.
const _: () = assert!(
    CREATOR_FEE_BPS + REFERRAL_FEE_BPS + LP_FEE_BPS + TREASURY_FEE_BPS == TRADE_FEE_BPS,
    "bonding-curve fee legs must sum to TRADE_FEE_BPS"
);

/// Min trade so dust can't spam the curve.
pub const MIN_BUY_LAMPORTS: u64 = 1_000_000; // 0.001 SOL

/// How long a market may sit un-graduated before its accrued LP reserve can be
/// swept to the treasury by ANYONE.
///
/// The LP leg accrues on every trade but has no recipient until graduation —
/// during bonding the curve IS the liquidity. Without a sweep, a launch that
/// never graduates (most of them) strands that reserve in a program-owned PDA
/// forever. 90 days is long enough that it can never be used against a launch
/// that is merely slow, which is why the sweep can safely be permissionless.
pub const STALL_PERIOD_SECONDS: i64 = 90 * 24 * 60 * 60;

/// Byte-layout version of the `Market` account. BUMP IT when the struct's
/// serialized size or field order changes.
///
/// Anchor allocates `8 + Market::INIT_SPACE` at `init` and Borsh-deserializes
/// the exact struct on every later read, so an account allocated by one version
/// cannot be read by a program expecting a larger one — it fails with
/// AccountDidNotDeserialize, and every buy, sell and graduate on that market
/// stops working. There is no partial read and no default for a missing
/// trailing field.
///
/// scripts/verify-fork-parity.mjs computes the struct's size from the source
/// and fails the build if it moves without this number moving too.
pub const MARKET_LAYOUT_VERSION: u8 = 1; // 190 bytes payload, 198 allocated
