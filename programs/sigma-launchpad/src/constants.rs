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
///   ├─ Creator   0.50% ( 50 bps)  → the creator's wallet, or the Big Red vault
///   ├─ Referral  0.10% ( 10 bps)  → HELD IN TREASURY for now
///   ├─ LP        0.20% ( 20 bps)  → stays in the Market PDA, seeds the pool
///   └─ Treasury  0.50% ( 50 bps)  → Sigma treasury
///                ─────
///      Total     1.30% (130 bps)
///
/// ⚠️ THIS DOCBLOCK WAS THE LAST PLACE THE OLD FEE MODEL SURVIVED.
/// It described the superseded three-way creator/referral/house split, and
/// stated that per-recipient distribution was future work — that the program
/// charged the total and sent it onward undivided. Both claims were false by
/// then: the constants six lines below already carried the current split, and
/// lib.rs already applied it on every trade. Anyone sizing the Big Red
/// redirect, whose entire mechanism is rerouting CREATOR_FEE_BPS, read one
/// creator share from the prose and a different one from the code in the same
/// file.
///
/// The ⚠️ note below records that the CONSTANTS drifted once and were fixed.
/// The prose above them drifted at the same moment and was not — the same
/// defect wearing the only clothes a compiler cannot check. verify-fork-parity
/// §4c is strict enough that restating the old model even to explain it fails
/// the gate, which is why this paragraph describes it rather than quoting it.
pub const BPS_DENOMINATOR: u64 = 10_000;
// ⚠️ MUST MATCH programs/sigma-launchpad/src/constants.rs. The fork is deployed
// AT THE SAME LAUNCHPAD ID as the original (that is what NEXT_PUBLIC_LAUNCHPAD_BIGRED
// switches), so the two cannot charge different fees without the app quoting
// one and the chain taking the other. These were left at 45/15/70 when the main
// program moved to 50/10/20/50, which would have made Big Red redirect 45 bps
// while the dashboard promised 50.
pub const TRADE_FEE_BPS: u16 = 130; // 1.30% total bonding-curve trading fee
pub const CREATOR_FEE_BPS: u16 = 50; // 0.50% → token creator (or the Big Red vault)
pub const REFERRAL_FEE_BPS: u16 = 10; // 0.10% → referrals (held in treasury)
pub const LP_FEE_BPS: u16 = 20; // 0.20% → LP reserve, seeds the pool
pub const TREASURY_FEE_BPS: u16 = 50; // 0.50% → Sigma treasury
// HOUSE_FEE_BPS is GONE. It claimed to be "kept for the fork's own call sites"
// and had none — a grep across this crate returned only its own declaration.
// That is precisely the dead-constant shape the main program's constants.rs
// describes deleting, reintroduced here under an alias. A named constant nobody
// reads is a second source of truth waiting to disagree with the first.
pub const GRADUATION_FEE_BPS: u16 = 0; // optional fee skimmed at graduation
pub const MAX_FEE_BPS: u16 = 500; // safety cap on configurable fees

/// Same compile-time proof the main program carries: a split that does not add
/// up fails `cargo check` rather than reaching a validator.
const _: () = assert!(
    CREATOR_FEE_BPS + REFERRAL_FEE_BPS + LP_FEE_BPS + TREASURY_FEE_BPS == TRADE_FEE_BPS,
    "bonding-curve fee legs must sum to TRADE_FEE_BPS"
);

/// Min trade so dust can't spam the curve.
pub const MIN_BUY_LAMPORTS: u64 = 1_000_000; // 0.001 SOL

// ──────────────────────────────────────────────────────────────────────────
// Big Red V2 — automated buyback + two-sided liquidity (FORK-ONLY addition).
// ──────────────────────────────────────────────────────────────────────────

/// PDA seed for a launch's Big Red SOL vault — a SYSTEM-OWNED, dataless PDA
/// ["bigred", mint] that custodies the redirected creator-fee slice and SIGNS
/// the DEX buyback / add-liquidity CPIs via its seeds. Dataless + system-owned
/// is REQUIRED, not preferred: the DEX pulls SOL with
/// `system_program::transfer(from = user)`, whose source must be system-owned —
/// a program-owned data account (like Market) can never be that source.
pub const BIG_RED_SEED: &[u8] = b"bigred";
/// PDA seed for BigRedState — the sibling account that holds this fork's Big
/// Red config and latch. Keeping them OFF `Market` is what makes the two
/// programs' Market layouts byte-identical. See docs/market-layout-migration.md.
pub const BIG_RED_STATE_SEED: &[u8] = b"bigred_state";

/// Max deviation (bps) the realized buy/LP output may fall below the on-chain
/// quote derived from the pool's CURRENT reserves. NOTE: this is NOT a sandwich
/// defense — the quote is taken from the same (possibly already-front-run)
/// reserves the CPI executes against, so it only floors the output relative to
/// live state. Its real job is to stop a permissionless cranker from passing
/// `min_out = 0` and letting the buyback fill at an arbitrary price. The actual
/// anti-sandwich control is the per-fire SIZE cap below.
pub const MAX_BIGRED_SLIPPAGE_BPS: u16 = 300; // 3%

/// Per-fire size cap: the SOL deployed in ONE Big Red fire is clamped to at most
/// this fraction of the pool's SOL reserves. A constant-product buy of fraction
/// f moves spot price ~((1+f)^2 - 1); at 0.5% that is ~100 bps, comfortably under
/// the STANDARD-tier DEX round-trip fee (2 × 125 = 250 bps), so an atomic
/// sandwich of a STANDARD-pool buyback is unprofitable. SOL above the cap carries
/// forward to the next fire. CAVEAT: LARGE-tier pools (2 × 30 = 60 bps round-trip)
/// are too thin to protect with a size cap at all — `execute_big_red` therefore
/// disables the permissionless AUTO path for LARGE pools and requires a
/// creator/keeper MANUAL fire there. The rigorous fix (a TWAP/oracle reference)
/// isn't reachable without editing the audited DEX, so we bound trade SIZE and
/// gate the trigger instead.
pub const MAX_BIGRED_POOL_FRACTION_BPS: u16 = 50; // 0.5% of pool depth per fire

/// Minimum pot (lamports above the vault's rent floor) for ANY fire — stops a
/// fire (and, for AUTO, the one-shot latch) from burning on dust.
pub const MIN_BIGRED_POT_LAMPORTS: u64 = 10_000_000; // 0.01 SOL

/// Extra floor for a MANUAL re-fire: the vault must have re-accumulated at least
/// this much since the last fire. Doubles as the anti-spam "re-arm" gate for the
/// creator's repeatable manual presses.
pub const MIN_BIGRED_MANUAL_REFIRE_LAMPORTS: u64 = 100_000_000; // 0.1 SOL

/// How long a market may sit un-graduated before its accrued LP reserve can be
/// swept to the treasury by ANYONE.
///
/// The LP leg accrues on every trade but has no recipient until graduation —
/// during bonding the curve IS the liquidity. Without a sweep, a launch that
/// never graduates (most of them) strands that reserve in a program-owned PDA
/// forever. 90 days is long enough that it can never be used against a launch
/// that is merely slow, which is why the sweep can safely be permissionless.
pub const STALL_PERIOD_SECONDS: i64 = 90 * 24 * 60 * 60;

/// Byte-layout version of the `Market` account.
///
/// ⚠️ THE SAME AS THE MAIN PROGRAM'S, AND THAT IS THE POINT.
/// This fork adds NO fields to `Market`. Its four Big Red fields live in the
/// sibling BigRedState PDA, so a Market written by either program is readable
/// by the other — which is what lets this fork be deployed at the main
/// launchpad's id without stranding the markets that already exist there.
///
/// It was briefly 2, when those fields were appended to `Market` and took it
/// from 190 bytes to 202. That was an account-layout break wearing a refactor's
/// clothes. verify-fork-parity §4e now asserts BOTH programs at 190 bytes and
/// the SAME version — the invariant the sibling-PDA design guarantees.
pub const MARKET_LAYOUT_VERSION: u8 = 1; // 190 bytes payload, 198 allocated

/// Byte-layout version of the `BigRedState` account. Independent of Market's:
/// this account is fork-only, so growing it breaks nothing in the main program.
pub const BIG_RED_STATE_LAYOUT_VERSION: u8 = 1;

// ──────────────────────────────────────────────────────────────────────────
// Phase I — non-native quote assets. See docs/quote-vault-phase-i.md.
// ──────────────────────────────────────────────────────────────────────────

/// PDA seed for `QuoteConfig` — the SIBLING account that names a market's quote
/// asset. ["quote", mint].
///
/// ⚠️ A SIBLING, EXACTLY LIKE BigRedState, AND FOR THE SAME REASON.
/// Appending quote fields to `Market` would change its byte layout, and
/// src/lib/solana/marketDecode.ts pins MARKET_ACCOUNT_LEN = 8 + 190 and returns
/// null rather than mis-reading a different length. Four live devnet markets are
/// encoded at that length. `Market` therefore keeps all 190 of its bytes and
/// none of its fields move.
///
/// ABSENCE MEANS SOL. A market with no QuoteConfig is lamport-denominated and
/// behaves byte-for-byte as before — which is every market that exists today,
/// so there is nothing to migrate.
pub const QUOTE_SEED: &[u8] = b"quote";

/// PDA seed for the CURVE's quote token account — ["quote_vault", mint], a
/// token account whose authority is the Market PDA. This is the account whose
/// absence the picker reports as "the curve has no quote vault".
pub const QUOTE_VAULT_SEED: &[u8] = b"quote_vault";

/// PDA seed for BIG RED's quote token account — ["bigred_vault", mint].
///
/// ⚠️ BIG RED IS NOT SWITCHED OFF ON A QUOTE MARKET, IT GROWS A SECOND VAULT.
/// Big Red spends the CREATOR'S fee leg, and that leg exists on every market
/// whatever the quote asset is. On a quote market the fee is denominated in the
/// quote token, so it cannot land in ["bigred", mint] — that vault is a
/// SystemAccount, system-owned and dataless, and holds lamports only.
///
/// The system-owned requirement is narrower than it looks: it exists because the
/// DEX pulls its SOL side with `system_program::transfer(from = user)`, whose
/// source must be system-owned, and Big Red signs as that user. Token transfers
/// take an AUTHORITY instead, and a PDA can be an authority — so on a quote
/// market the requirement never arises. The ["bigred", mint] PDA stays the
/// identity in both cases; only what it custodies changes.
pub const BIG_RED_VAULT_SEED: &[u8] = b"bigred_vault";
