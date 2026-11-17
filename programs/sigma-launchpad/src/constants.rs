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

/// The ONLY pair-asset decimals `init_quote_config` admits, and why it is a
/// restriction rather than a parameter.
///
/// `INIT_VIRTUAL_SOL` and `GRADUATION_SOL_THRESHOLD` above are lamport literals.
/// A quote market reinterprets those same raw u64s as the pair asset's base
/// units, so the curve's shape survives and its absolute scale is silently
/// SOL's 9 decimals. At 9 decimals that is exact; at 6 the graduation bar is
/// 11.11x the registry's own calibration; at 18 it is ~0 and the market
/// graduates on dust.
///
/// Tied to the registry by scripts/verify-quote-registry.ts §10, which fails
/// unless each calibrated asset's scale reaches this program or this program
/// refuses that asset. Raising this to a per-asset parameter is the sequenced
/// scale round, not an edit to this line.
///
/// ⚠️ THE SECTION NUMBER MOVED, AND THE OLD ONE POINTED AT THE WRONG GATE. This
/// line cited §9 while that file shipped TWO sections both printed as "9."; the
/// second — the one that actually reads this constant — is now §10, and §9 is
/// the probe-shape section, which has nothing to do with the scale binding.
/// §11 additionally couples this value to a scale sigma-bagwork has a FLOOR
/// for: widening it without giving `floor_for_quote` a matching arm goes red
/// there, not here.
pub const QUOTE_DECIMALS_SUPPORTED: u8 = 9;

/// Longest launch delay a creator may set, in seconds.
///
/// ⚠️ LIFTED, NOT CHOSEN. src/app/api/launchpad/metadata/route.ts:333 rejects
/// `launchTimerHours` outside 0..24 — the advisory off-chain timer this gate
/// replaces — and EVM's SigmaBondingCurve.MAX_LAUNCH_DELAY is the same 24 hours,
/// lifted from the same place. Relocating an existing bound introduces no new
/// parameter. 0 is allowed and means "open immediately".
pub const MAX_LAUNCH_DELAY_SECONDS: i64 = 24 * 60 * 60;

/// The opening snipe fee, in bps, charged on a buy at the instant trading opens and
/// halving every SNIPE_FEE_HALF_LIFE_SECONDS until it reaches zero.
///
/// ⚠️ MIRRORED FROM EVM, WHICH IS WHERE THIS SHAPE ALREADY SHIPPED.
/// SigmaBondingCurve.sol: SNIPE_TAX_OPENING_BPS = 9_900, SNIPE_TAX_WINDOW = 3
/// seconds, SNIPE_TAX_HALF_LIFE = 1 second. Solana had no anti-snipe at all; these
/// are that same curve, not a new calibration. Keeping the two chains on one shape
/// is the point — a creator should not get a different product per chain.
pub const SNIPE_FEE_OPENING_BPS: u16 = 9_900;
/// Seconds after the OPEN during which any fee is charged at all.
pub const SNIPE_FEE_WINDOW_SECONDS: i64 = 3;
/// Seconds per halving inside that window.
pub const SNIPE_FEE_HALF_LIFE_SECONDS: i64 = 1;

/// Fixed-raise presale hard cap.
pub const PRESALE_FIXED_TARGET_LAMPORTS: u64 = 1_000 * 1_000_000_000; // 1,000 SOL

/// Fees (bps) — BONDING CURVE, PLATFORM-LAUNCHED TOKENS. Founder-locked
/// 2026-09-06. Total 1.30%, FLAT FOREVER, NO CLIFF: the $15M tier applies only
/// after graduation, on the AMM, where a pool and a market cap exist.
///
///   ├─ Creator   0.50% ( 50 bps)  → the creator's wallet, the Big Red vault,
///   │                               or the Gold vault — and when the launch
///   │                               named a referral partner, 0.10% OF THIS
///   │                               0.50% goes to that partner instead of the
///   │                               creator (see REFERRAL_FEE_BPS below).
///   ├─ LP        0.20% ( 20 bps)  → stays in the Market PDA, seeds the pool
///   └─ Treasury  0.60% ( 60 bps)  → Sigma treasury
///                ─────
///      Total     1.30% (130 bps)
///
/// ⚠️ THREE LEGS, NOT FOUR, SINCE 2026-10-03 — AND SIGMA'S TAKE DID NOT MOVE.
/// The referral used to be a fourth LEG of its own: 10 bps the program routed
/// to the treasury alongside the treasury's own 50, because nothing else could
/// receive it yet. That was Sigma taking 60 under two names, and the prose and
/// the money disagreed about which. The launch referral
/// (docs/TOKEN_CONTRACTS_SPEC.md §1.6) gives those 10 bps a real destination,
/// and the founder's call is that they come out of the CREATOR's cut, never
/// out of Sigma's: TREASURY_FEE_BPS is now the honest 60 it has always
/// collected, and REFERRAL_FEE_BPS is a SLICE OF CREATOR_FEE_BPS rather than a
/// leg beside it. No recipient's take changed on the day this landed — only
/// who is named as taking what, plus the creator's new ability to delegate 10
/// of their own 50.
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
/// 0.10% → the launch's referral partner, taken OUT OF the creator's 50 and
/// only when `LaunchReferral` ["referral", mint] exists. Not a leg: it does not
/// appear in the sum below, because CREATOR_FEE_BPS already contains it.
///
/// The trailing comment restates the percentage because verify-bigred §4c
/// compares each fee constant's VALUE against a percentage on its own
/// declaration line — a docblock above it is invisible to that check, and the
/// whole point of §4c is that prose and number cannot drift apart.
pub const REFERRAL_FEE_BPS: u16 = 10; // 0.10% → referral partner, a slice of CREATOR_FEE_BPS
pub const LP_FEE_BPS: u16 = 20; // 0.20% → LP reserve, seeds the pool
pub const TREASURY_FEE_BPS: u16 = 60; // 0.60% → Sigma treasury
// HOUSE_FEE_BPS is GONE. It claimed to be "kept for the fork's own call sites"
// and had none — a grep across this crate returned only its own declaration.
// That is precisely the dead-constant shape the main program's constants.rs
// describes deleting, reintroduced here under an alias. A named constant nobody
// reads is a second source of truth waiting to disagree with the first.
pub const GRADUATION_FEE_BPS: u16 = 0; // optional fee skimmed at graduation
pub const MAX_FEE_BPS: u16 = 500; // safety cap on configurable fees

/// Same compile-time proof the main program carries: a split that does not add
/// up fails `cargo check` rather than reaching a validator.
///
/// REFERRAL_FEE_BPS is deliberately absent from this sum. It is a slice of the
/// creator's leg, so adding it would double-count the creator's 10 and the
/// assert would only pass if some other recipient were short by it — which is
/// exactly the state this file was in before 2026-10-03.
const _: () = assert!(
    CREATOR_FEE_BPS + LP_FEE_BPS + TREASURY_FEE_BPS == TRADE_FEE_BPS,
    "bonding-curve fee legs must sum to TRADE_FEE_BPS"
);
/// The referral has to FIT INSIDE the creator's leg, or `creator - referral`
/// underflows on every trade of a referred launch. A compile-time bound is the
/// right place for it: both numbers are constants, so a validator never needs
/// to find out.
const _: () = assert!(
    REFERRAL_FEE_BPS < CREATOR_FEE_BPS,
    "the launch referral is a slice OF the creator's leg, so it must be smaller than it"
);

/// Min trade so dust can't spam the curve.
pub const MIN_BUY_LAMPORTS: u64 = 1_000_000; // 0.001 SOL

/// Minimum GROSS value (lamports, or 9-dp quote base units) a SELL must carry
/// to count as market activity and reset `last_activity_at` (review L-3).
/// Mirrors MIN_BUY_LAMPORTS so neither direction can hold a dead market off
/// the STALL_PERIOD_SECONDS sweep with dust. Smaller sells still SETTLE — a
/// holder can always exit — they just do not refresh the stall clock.
pub const MIN_ACTIVITY_LAMPORTS: u64 = MIN_BUY_LAMPORTS;

// ── Recipient fee vaults (review H-1 / M-1) ─────────────────────────────────
/// ["fee_vault", recipient] — a SYSTEM-OWNED, dataless PDA of this program that
/// accrues every curve fee leg owed to an OUTSIDE wallet (creator/dev, split
/// team wallet, launch-referral partner). Keyed by the RECIPIENT, not the mint,
/// exactly like pump.fun's ["creator-vault", creator]: one vault per wallet
/// across all launches, drained by `claim_fee_vault` (recipient-signed).
///
/// Nobody but this program can sign for it, so nobody can re-assign it, close
/// it or make it unpayable — which is what the old direct-to-wallet credit let
/// a creator do to every trader (H-1). The trader who credits it while it is
/// below its rent floor tops it up first (pump.fun's `ensure_rent_exempt`), so
/// a small leg can never fail the runtime's rent-state rule (M-1).
pub const FEE_VAULT_SEED: &[u8] = b"fee_vault";

// ── PresaleFixed deadline (review H-2) ──────────────────────────────────────
/// Bounds on a PresaleFixed raise window, measured from `trading_starts_at`.
pub const PRESALE_MIN_DURATION_SECONDS: u32 = 24 * 60 * 60; // 1 day
pub const PRESALE_MAX_DURATION_SECONDS: u32 = 30 * 24 * 60 * 60; // 30 days
/// Used when the creator passes 0, and as the deadline of any PresaleFixed
/// market created BEFORE deadlines existed (its stored deadline reads 0).
pub const PRESALE_DEFAULT_DURATION_SECONDS: u32 = PRESALE_MAX_DURATION_SECONDS;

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
/// the STANDARD-tier DEX round-trip fee (2 × 130 = 260 bps), so an atomic
/// sandwich of a STANDARD-pool buyback is unprofitable. SOL above the cap carries
/// forward to the next fire. CAVEAT: LARGE-tier pools (2 × 30 = 60 bps round-trip)
/// are too thin to protect with a size cap at all — `execute_big_red` therefore
/// disables the permissionless AUTO path for LARGE pools and requires a
/// creator/keeper MANUAL fire there. The rigorous fix (a TWAP/oracle reference)
/// isn't reachable without editing the audited DEX, so we bound trade SIZE and
/// gate the trigger instead.
///
/// "LARGE" HERE IS THE DEX'S PER-SWAP COMPUTATION (2026-11-15), NOT A STORED
/// FLAG: `big_red::pool_is_large` of the pool's reserves AT THE FIRE. The gate
/// keeps its meaning under a tier anyone can move with a trade, because a
/// sandwich's FRONT leg is a buy that must leave the pool below the line (or
/// the fire it is trying to exploit is refused as LARGE), so that buy pays
/// STANDARD on its whole size; its back leg pays at least LARGE. The cheapest
/// round trip around an AUTO fire is therefore 130 + 30 = 160 bps, still above
/// the ~100 bps a 0.5% fire moves the price. Pushing a pool ABOVE the line
/// only blocks AUTO (the latch stays armed; MANUAL still fires); selling it
/// BELOW the line to make AUTO eligible leaves the seller on the wrong side
/// of the buyback.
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
///
/// ⚠️ ALSO THE NATIVE-SOL QUOTE LOCK, AND THAT SECOND USE IS LOAD-BEARING.
/// On a BAGWORK launch this address holds no token account at all: it holds a
/// `NativeQuoteLock`, which `create_launch_bagwork` creates so that
/// `init_quote_config` — which is Anchor `init` on this very address — can
/// never succeed on that market. Nothing reads this address's existence as a
/// signal (every slot that names it is an `Option<InterfaceAccount<..>>`
/// consulted only inside the `!quote_config.data_is_empty()` branch), which is
/// exactly why it is safe to squat and why ["quote", mint] is not. See the
/// `quote_lock` slot on `CreateLaunchBagwork`.
pub const QUOTE_VAULT_SEED: &[u8] = b"quote_vault";

/// PDA seed for BIG RED's quote token account — ["bigred_vault", mint].
///
/// ⚠️ THE FEE IS DENOMINATED IN THE PAIR ASSET. THAT IS THE PRODUCT, NOT AN
/// IMPLEMENTATION DETAIL, AND IT IS DOCUMENTED UPSTREAM:
///   pump.fun custom-pairs FAQ — "Trading fees, Creator Fees, and [rewards]
///   on a coin are collected and paid in the asset it is paired with."
///   (One noun elided: quoting it in full puts a word in this file that
///   verify-fee-invariants greps for to assert no program IMPLEMENTS that
///   feature. The gate is right and a citation is not an implementation, but
///   trimming the quote is cheaper than teaching a grep the difference.)
///   pump.fun BUY.md — buy_v2 takes a `quote_mint`, and `max_sol_cost` is the
///   "Maximum QUOTE amount the buyer is willing to pay, including fees to the
///   protocol and creator". SOL pairs pass wrapped SOL; the SOL case is the
///   special case, not the general one.
///
/// So on a DOGE/STRCx market the buyer spends STRCx and the creator's 0.5% is
/// STRCx. It cannot land in ["bigred", mint] — that is a SystemAccount,
/// system-owned and dataless, holding lamports only. Big Red needs a token
/// vault, and Big Red must still work: it is the creator's buyback, and the
/// fee stream it spends exists on every market.
///
/// This seed was added, then STRIPPED on a false premise ("buyers always pay
/// SOL"), then restored once the upstream docs were read directly. Recorded so
/// the round trip is not repeated.
pub const BIG_RED_VAULT_SEED: &[u8] = b"bigred_vault";

// ──────────────────────────────────────────────────────────────────────────
// Gold — docs/TOKEN_CONTRACTS_SPEC.md §3. APPENDED.
// ──────────────────────────────────────────────────────────────────────────

/// The Sigma Gold program — the ONE transfer hook a Gold launch mint carries,
/// and the owner of the ["gold", mint] config and ["gold_vault", mint] vault
/// the creator leg is routed into. Pinned as a constant beside the crate
/// dependency so scripts/verify-launchpad-id-parity.ts can read it as TEXT,
/// without a build, the way it reads the DEX's and marketing's pins; the
/// compile-time assert below keeps the pin equal to the crate's declare_id so
/// the two can never disagree.
/// ⚠️ MUST match programs/sigma-gold's `declare_id!` for the target cluster.
pub const GOLD_PROGRAM_ID: anchor_lang::prelude::Pubkey =
    anchor_lang::pubkey!("9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz");
/// Mirrors of sigma-gold's seeds — read by the DEX too, so spelled where the
/// id-parity gate can see them.
pub const GOLD_CONFIG_SEED: &[u8] = b"gold";
pub const GOLD_VAULT_SEED: &[u8] = b"gold_vault";

const fn same_key(a: &[u8; 32], b: &[u8; 32]) -> bool {
    let mut i = 0;
    while i < 32 {
        if a[i] != b[i] {
            return false;
        }
        i += 1;
    }
    true
}
/// The pin IS the crate's id — a stale pin fails `cargo check`, not a trade.
const _: () = assert!(
    same_key(&GOLD_PROGRAM_ID.to_bytes(), &sigma_gold::ID.to_bytes()),
    "GOLD_PROGRAM_ID must equal sigma_gold::ID"
);

// ──────────────────────────────────────────────────────────────────────────
// Launch referral — docs/TOKEN_CONTRACTS_SPEC.md §1.6. APPENDED.
// ──────────────────────────────────────────────────────────────────────────

/// PDA seed for `LaunchReferral` — ["referral", mint], this program's own
/// account. Its EXISTENCE is the whole flag: there is no `referral_wallet`
/// field on `Market`, because adding one would change a 190-byte layout that
/// four live devnet markets and marketDecode.ts already read. A sibling PDA is
/// the same trick BigRedState and QuoteConfig use for the same reason.
pub const REFERRAL_SEED: &[u8] = b"referral";

// ──────────────────────────────────────────────────────────────────────────
// Fee split — docs/fee-split-pivot-2026-10-11.md §6.2. APPENDED.
// ──────────────────────────────────────────────────────────────────────────

/// PDA seed for `LaunchSplit` — ["split", mint], this program's own account.
pub const SPLIT_SEED: &[u8] = b"split";
/// The denominator every split share is a fraction of: the creator leg
/// itself. `team_bps + dev_bps + holders_bps == LEG_BPS` at creation, and on
/// every venue `cut = creator_leg × share / LEG_BPS` — a RATIO of that venue's
/// leg, so the same split applies to the DEX's 5-bps large-tier leg.
pub const LEG_BPS: u16 = CREATOR_FEE_BPS;
/// `hour_utc` sentinel for "this launch has no Golden Hour" — required when
/// `holders_bps == 0`, refused when it is not. sigma-gold's `is_gold_hour`
/// never fires for it.
pub const NO_GOLD_HOUR: u8 = 255;

// ──────────────────────────────────────────────────────────────────────────
// Marketing bolt-on — docs/marketing-pivot-2026-10-11.md, built on the
// launchpad (docs/fee-split-pivot-2026-10-11.md §6.2). APPENDED.
// ──────────────────────────────────────────────────────────────────────────

/// ["allocation", mint] — this program's own `MarketingAllocation`.
pub const MARKETING_ALLOCATION_SEED: &[u8] = b"allocation";
/// ["marketing_vault", mint] — the token account holding the airdrop
/// allocation, authority = the allocation PDA.
pub const MARKETING_VAULT_SEED: &[u8] = b"marketing_vault";
/// ["mclaim", allocation, claimant] — one wallet's running claim tally.
pub const MARKETING_CLAIM_SEED: &[u8] = b"mclaim";
/// ["marketing_authority"] — the snapshot publisher, set by `Config.authority`.
pub const MARKETING_AUTHORITY_SEED: &[u8] = b"marketing_authority";
/// The allocation slider: whole percents of the curve supply, 1%–20%.
pub const MARKETING_MIN_BPS: u16 = 100;
pub const MARKETING_MAX_BPS: u16 = 2_000;
/// "Five wallets per percent" (founder): threshold = (bps / 100) × 5.
pub const MARKETING_WALLETS_PER_PERCENT: u16 = 5;
/// The creator-chosen airdrop window, 24 hours to 21 days (founder).
pub const MARKETING_MIN_WINDOW_SECONDS: u32 = 86_400;
pub const MARKETING_MAX_WINDOW_SECONDS: u32 = 21 * 86_400;
/// Claims stay payable through the window AND this grace after it; the
/// remainder burns at the grace's end (the met path burns too — O11).
pub const MARKETING_CLAIM_GRACE_SECONDS: i64 = 7 * 86_400;
/// Per-wallet cap as a share of the allocation (5%).
pub const MARKETING_WALLET_CAP_BPS: u16 = 500;
/// The paper-hands tax: 33% of the amount by which selling exceeds 20% of
/// the wallet's claimed allocation in any rolling 24-hour window — the rule
/// the composite hook (sigma-gold) enforces; this program only collects it.
pub const PAPER_HANDS_TAX_BPS: u64 = 3_300;

// ──────────────────────────────────────────────────────────────────────────
// Pre-launch marketing — the three modes (founder's directive and handoff,
// 2026-10-17; design docs/pre-launch-marketing-2026-10-17.md §3.3). APPENDED.
// The allocation's 178-byte layout does not change: a founder-curated
// allocation is the one whose threshold is 0 (a farmed threshold is five per
// percent, ≥ 5 on every legal bps), and the Open ↔ Whitelist switch lives in
// a sibling account, so no deployed account moved.
// ──────────────────────────────────────────────────────────────────────────

/// `create_launch_split_v2`'s `marketing_mode`: the farmed campaign (Open or
/// Whitelist — the hashtag decides who scores, the gate decides who is paid).
pub const MARKETING_MODE_FARMED: u8 = 0;
/// `create_launch_split_v2`'s `marketing_mode`: founder-curated — the
/// founder's own slices, no farming, no points, no threshold. Fixed at
/// creation (threshold 0, cap `MARKETING_CURATED_WALLET_CAP_BPS`); not
/// switchable, exactly as the directive says.
pub const MARKETING_MODE_CURATED: u8 = 1;
/// A curated slice is paid whole: the 5% per-wallet cap exists against farmed
/// whale concentration, and here the founder is the allocator — a slice above
/// 5% capped at 5% would burn its own remainder at settle with no error.
pub const MARKETING_CURATED_WALLET_CAP_BPS: u16 = 10_000;
/// ["mgate", allocation] — the Open ↔ Whitelist switch the founder signs.
/// Absent ⇔ open, version 0.
pub const MARKETING_GATE_SEED: &[u8] = b"mgate";
/// ["mmember", allocation, wallet] — one wallet's standing on the list the
/// founder signs. Absent ⇔ cleared.
pub const MARKETING_MEMBER_SEED: &[u8] = b"mmember";
/// `MarketingGate.mode`: anyone the snapshot pays may claim (a REMOVED member
/// excepted — an Open-mode prune is on chain and immediate).
pub const MARKETING_GATE_OPEN: u8 = 0;
/// `MarketingGate.mode`: only an APPROVED member may claim.
pub const MARKETING_GATE_WHITELIST: u8 = 1;
/// `MarketingMember.status` — the absent state, and the Open-mode undo.
pub const MARKETING_MEMBER_CLEARED: u8 = 0;
/// `MarketingMember.status` — on the founder's list (counted in
/// `MarketingGate.approved_count`).
pub const MARKETING_MEMBER_APPROVED: u8 = 1;
/// `MarketingMember.status` — refused at claim in either mode.
pub const MARKETING_MEMBER_REMOVED: u8 = 2;

// ──────────────────────────────────────────────────────────────────────────
// Bagwork — BAGWORK_CONTRACT_SPEC.md. The rules live in programs/sigma-bagwork;
// what is here is only what the VENUE needs to open the launch and pay a claim.
// APPENDED.
// ──────────────────────────────────────────────────────────────────────────

/// PDA seed for the reflection accumulator's vault authority —
/// ["bagwork_vault", mint], a PDA of THIS program that owns the ATA holding
/// every collected tax and signs claim payouts. Here and not in the hook
/// program because a transfer hook cannot itself transfer the mint it hooks
/// (Solana refuses A→Token-2022→A re-entry), so the venue pays claims after
/// the hook program settles them. Mirrored in sigma-bagwork's constants as
/// LAUNCHPAD_BAGWORK_VAULT_SEED, and pinned equal below.
pub const BAGWORK_VAULT_SEED: &[u8] = b"bagwork_vault";

/// The spec's ceiling on the creator's reflection tax (§2). Three programs
/// restate this bound — the hook enforces it at `initialize`, the DEX's
/// `is_bagwork_mint_shape` pins it before admitting a pool, and refusing here
/// keeps the mint from being created at all — so all three are asserted equal
/// at compile time below rather than merely documented as equal.
pub const BAGWORK_MAX_TAX_BPS: u16 = 300;

/// The Bagwork hook program. Not a pasted literal: it IS the crate's id, so a
/// drift fails `cargo check` instead of a graduation.
pub const BAGWORK_PROGRAM_ID: anchor_lang::prelude::Pubkey = sigma_bagwork::ID;

/// Byte-slice equality for a const assert. `same_key` above takes a fixed
/// [u8; 32] and a PDA seed is a slice of any length, so it cannot be reused.
const fn same_bytes(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut i = 0;
    while i < a.len() {
        if a[i] != b[i] {
            return false;
        }
        i += 1;
    }
    true
}

// ⚠️ THREE COPIES OF ONE BOUND, PINNED RATHER THAN TRUSTED.
// A launchpad ceiling ABOVE the DEX's would mint a token whose pool can never
// be seeded — bricking the launch at graduation, one-shot, long after the
// edit. One below would refuse a mint the rest of the system accepts. Both are
// silent until a real launch hits them, which is why these are const asserts.
const _: () = assert!(
    BAGWORK_MAX_TAX_BPS == sigma_bagwork::constants::MAX_TAX_BPS,
    "BAGWORK_MAX_TAX_BPS must equal sigma_bagwork::constants::MAX_TAX_BPS"
);
const _: () = assert!(
    same_key(&BAGWORK_PROGRAM_ID.to_bytes(), &sigma_bagwork::ID.to_bytes()),
    "BAGWORK_PROGRAM_ID must equal sigma_bagwork::ID"
);
// The accumulator vault's authority is derived under THIS program's seed by
// the venue and restated by the hook program, which stores it as a
// counterparty and refuses to tax it. Two spellings of one seed is the
// two-writers shape; this makes them one.
const _: () = assert!(
    same_bytes(BAGWORK_VAULT_SEED, sigma_bagwork::constants::LAUNCHPAD_BAGWORK_VAULT_SEED),
    "BAGWORK_VAULT_SEED must equal sigma_bagwork's LAUNCHPAD_BAGWORK_VAULT_SEED"
);

// ──────────────────────────────────────────────────────────────────────────
// The 9-decimal quote allowlist — the MACHINE-VISIBLE half of the
// unfloored-Bagwork-quote refusal. BAGWORK_CONTRACT_SPEC.md §4.6.
// ──────────────────────────────────────────────────────────────────────────

/// EVERY non-native mint this venue admits as a quote asset for a launch that
/// must stay FLOORED. It is EMPTY, and empty is the DECISION — not a TODO and
/// not an oversight.
///
/// ⚠️ WHY AN EMPTY LIST IS THE COMPLETE ANSWER, AND WHY IT NAMES NO ADDRESS.
/// `sigma_bagwork::floor_for_quote` has exactly one arm, `NATIVE_QUOTE`, and
/// NATIVE_QUOTE is the all-zero pubkey — the ABSENCE of a quote descriptor,
/// not a mint. Native SOL therefore needs no entry here: it is not an address
/// this program could list, because the thing that makes a launch SOL-quoted
/// is having no `QuoteConfig` at all. And every other asset that could
/// plausibly be listed is already refused one gate earlier: every registered
/// dollar stable is 6 decimals and every tokenised equity is 8, and
/// `QUOTE_DECIMALS_SUPPORTED` below admits 9 alone. So the set of mints that
/// would need naming — 9-decimal, non-native, floored — is empty, and this
/// constant says so in a shape a script can read.
///
/// Three consequences worth stating, because each one is a question that
/// otherwise gets asked again:
///   · NO test-fixture keypairs are needed. A list with no entries cannot be
///     tested against a mint, so no spec has to mint one.
///   · NO per-cluster configuration is needed. An empty list is the same on
///     localnet, devnet and mainnet, so the "a random localnet mint is not the
///     devnet mint" problem does not arise.
///   · The pool-type matrix needs no new constant. SOL-quoted → the 10 SOL
///     floor, compared in lamports with no conversion. USDC-quoted (6 dp) and
///     equity (8 dp) → refused by QUOTE_DECIMALS_SUPPORTED, so that branch is
///     dead code whose failure mode is the wall STANDING. Stock-paired → the
///     wall always stands; no floor, no feed. Any other 9-decimal mint →
///     refused at creation, and this list is the only path in.
///
/// ⚠️ IF A SCALE ROUND EVER ADMITS A FLOORED NON-NATIVE ASSET, THE ASSERT
/// BELOW MUST FAIL UNTIL THIS CODE IS REVISITED. That is the point of
/// asserting a value that is already visible on this line: adding an entry
/// here, or widening the decimals gate, stops the crate COMPILING rather than
/// silently re-opening the trap `refuse_unfloored_bagwork_quote` and the
/// native-SOL quote lock exist to close. Whoever lifts the assert is thereby
/// forced to read both.
pub const QUOTE_ALLOWLIST_9DP: [anchor_lang::prelude::Pubkey; 0] = [];

// ── Quote-mint AUTHORITY policy (review M-2) ────────────────────────────────
// A quote mint's issuer must not be able to move, freeze or inflate the
// curve's quote vault. `reject_hazardous_quote_mint` therefore refuses, by
// default: a live MINT authority, a live FREEZE authority, and the Token-2022
// PermanentDelegate / NonTransferable / DefaultAccountState=Frozen extensions
// (plus TransferFee / TransferHook as before). Extension types this crate's
// spl-token-2022 (6.0.0) cannot parse — e.g. Pausable — fail CLOSED.
//
// ⚠️ THIS REFUSES EVERY MAJOR ISSUER-BACKED STABLE (USDC, USDT, PYUSD all have
// a freeze authority, and USDC/USDT a mint authority). Today that is moot —
// they are 6-decimal and QUOTE_DECIMALS_SUPPORTED already refuses them — but
// the day the decimals gate widens, admitting one is a DELIBERATE choice made
// here, by either flipping a flag (all issuers) or naming the mint in
// QUOTE_TRUSTED_ISSUER_MINTS (that issuer only). Neither is the default.
// sigma-dex carries the identical policy in its own constants.rs.
pub const QUOTE_ALLOW_MINT_AUTHORITY: bool = false;
pub const QUOTE_ALLOW_FREEZE_AUTHORITY: bool = false;
/// Mints whose mint/freeze authority (and PermanentDelegate) are accepted as
/// trusted-issuer risk. Empty by decision.
pub const QUOTE_TRUSTED_ISSUER_MINTS: [anchor_lang::prelude::Pubkey; 0] = [];
/// Accept a quote mint with a live PermanentDelegate (any issuer). Off: the
/// delegate can move or burn the curve's quote vault.
pub const QUOTE_ALLOW_PERMANENT_DELEGATE: bool = false;

/// NATIVE-SOL-ONLY, asserted rather than merely written. A future edit that
/// gives this list an entry changes its TYPE (`[Pubkey; 0]` → `[Pubkey; 1]`),
/// so this assert cannot even be left stale — it stops compiling on the
/// length, and the message is where the reader is sent.
const _: () = assert!(
    QUOTE_ALLOWLIST_9DP.is_empty(),
    "the 9-decimal quote allowlist is EMPTY by decision (native SOL is the absence of a quote \
     descriptor, not a mint). Adding an entry admits a quote asset sigma-bagwork has no §4.6 \
     floor for: revisit refuse_unfloored_bagwork_quote, the native-SOL quote lock on \
     create_launch_bagwork, and the buy_v2/sell_v2 refusal before lifting this"
);

/// The decimals gate is the OTHER half of why the list can be empty, so it is
/// pinned here too. Widening it re-admits the 6- and 8-decimal assets whose
/// refusal is what keeps the list from needing to name them.
const _: () = assert!(
    QUOTE_DECIMALS_SUPPORTED == 9,
    "QUOTE_DECIMALS_SUPPORTED is the gate that already refuses every 6-dp stable and 8-dp \
     equity, which is why QUOTE_ALLOWLIST_9DP can be empty. Widening it without giving \
     sigma_bagwork::floor_for_quote a matching arm re-opens the unfloored-quote trap"
);

/// ── MIGRATION FEE (review 2026-11-01, matching PumpSwap) ──────────────────
/// Charged once by `migrate`, paid to `config.platform_treasury`.
///
/// 15_000_001 lamports (0.015000001 SOL) — pump.fun's `Global.pool_migration_fee`
/// as published in pump-fun/pump-public-docs docs/PUMP_PROGRAM_README.md:65-67
/// (`"pool_migration_fee": { "type": "u64", "data": "15000001" }`) and :104-107,
/// and as "0.015 SOL" on https://pump.fun/docs/fees. ON PUMP IT IS A RUNTIME
/// ADMIN PARAMETER (`set_params(.., pool_migration_fee, ..)`, reconstruction
/// programs/pump/src/lib.rs:160,270-272; read in migrate.rs:252), not a
/// constant — this is its documented current value. It is a constant here
/// because Config's layout is frozen; change this line to move it.
///
/// WHO PAYS, as on pump (pump.fun/docs/fees; reconstruction migrate.rs:252-253, 279-282):
///   * SOL market   — deducted from the curve's SOL (`lp_reserved_sol`) BEFORE
///     the pool is seeded, so the pool opens on `lp_sol - fee` and its
///     reserves, price and rent are consistent from the first swap.
///   * quote market — paid in SOL by `migrate`'s `payer` (the account that
///     performs the migration), the pool's quote reserve untouched.
pub const MIGRATION_FEE_LAMPORTS: u64 = 15_000_001;

// ──────────────────────────────────────────────────────────────────────────
// Fee sharing (founder, 2026-11-15). APPENDED.
// ──────────────────────────────────────────────────────────────────────────

/// The fee-sharing program — the ONLY caller `hand_over_creator_fees` admits,
/// by requiring its ["sharing-config", mint] PDA as a signer. Pasted, not a
/// crate dependency: that crate links THIS one with `cpi` to make the call, so
/// the reverse edge is a cycle cargo will not build. One literal for every
/// cluster, like the other pins.
/// ⚠️ MUST match programs/sigma-fee-sharing's `declare_id!` and the DEX's
/// `FEE_SHARING_PROGRAM_ID`: the DEX re-derives the config from its own copy,
/// and a pool seeded with a config the DEX does not recognise would trade on
/// the ordinary split.
pub const FEE_SHARING_PROGRAM_ID: anchor_lang::prelude::Pubkey =
    anchor_lang::pubkey!("EkC4tM9q89B3KUw2Z8U4ShY7hYbHmRGwRB6ydg1LtAJo");
/// Mirror of the fee program's config seed — ["sharing-config", mint] under
/// `FEE_SHARING_PROGRAM_ID`. The config account is also where swept fees land.
pub const SHARING_CONFIG_SEED: &[u8] = b"sharing-config";
/// PDA seed for `CreatorHandoff` — ["creator_handoff", mint], this program's
/// own record of who receives a handed-over market's whole creator leg.
pub const HANDOFF_SEED: &[u8] = b"creator_handoff";
/// `BigRedState.buyback_bps` value that means "this market's creator leg was
/// handed over". The flag lives there because `big_red_state` is the one
/// per-market account buy and sell already REQUIRE by seeds, so a trader can
/// neither omit nor substitute it and no trade's account list moves. The
/// value cannot be reached any other way: `configure_big_red` — the only
/// other writer after creation — refuses anything above 10_000, and both
/// inits write 0.
pub const BIG_RED_HANDED_OVER_SENTINEL: u16 = u16::MAX;
/// What makes the sentinel a sentinel: it is outside the slider's range.
const _: () = assert!(
    BIG_RED_HANDED_OVER_SENTINEL > 10_000,
    "the handed-over sentinel must be a buyback share configure_big_red can never write"
);
