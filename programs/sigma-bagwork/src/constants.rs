//! Seeds, the venue's program ids, and the spec's numbers.

use anchor_lang::prelude::*;

/// PDA ["bagwork", mint] — the per-launch config and accumulator index. Also
/// the mint's withdraw-withheld authority (spec §7, A10 (c)).
pub const BAGWORK_SEED: &[u8] = b"bagwork";
/// PDA ["holder", mint, wallet] — one constant-size row per enrolled wallet.
pub const HOLDER_SEED: &[u8] = b"holder";
/// The transfer-hook interface's validation account: ["extra-account-metas", mint].
pub const EXTRA_ACCOUNT_METAS_SEED: &[u8] = b"extra-account-metas";

// ── The venue's own accounts (A9), re-derived from the mint ────────────────
/// The launchpad's Market PDA ["market", mint]: the curve's virtual reserves
/// before graduation, and the only signer that may initialize a launch here.
pub const LAUNCHPAD_MARKET_SEED: &[u8] = b"market";
/// The curve's token vault authority ["vault", mint, "auth"] — counterparty #1.
pub const LAUNCHPAD_VAULT_SEED: &[u8] = b"vault";
pub const LAUNCHPAD_VAULT_AUTH_SUFFIX: &[u8] = b"auth";
/// The Big Red vault ["bigred", mint] — the venue's buyback engine. Taxed like
/// any wallet, never throttled, never earning (decision D-BR in
/// docs/bagwork-architecture.md).
pub const LAUNCHPAD_BIG_RED_SEED: &[u8] = b"bigred";
/// The accumulator's vault authority ["bagwork_vault", mint] — a LAUNCHPAD PDA,
/// because a hook program cannot itself transfer the mint it hooks (Solana
/// forbids A→Token-2022→A re-entry), so claims are paid by the launchpad's
/// `claim_reflections` after this program settles the amount.
pub const LAUNCHPAD_BAGWORK_VAULT_SEED: &[u8] = b"bagwork_vault";
/// The DEX pool PDA ["pool", mint] — counterparty #2 after graduation, and the
/// token's price source once it has graduated.
pub const DEX_POOL_SEED: &[u8] = b"pool";

// ── What the floor reads, and why each address is a PDA and not an argument ──
//
// THE FLOOR TAKES NO CREATOR INPUT. Every account on its path is either a PDA
// of THIS LAUNCH'S MINT under the venue's own program ids — so the creator
// cannot substitute one — or this program's own single global PDA. The seeds
// below are the launchpad's and the DEX's own; they are restated here for the
// same reason the two program ids are, and the same gate watches them.
/// The launchpad's `QuoteConfig` ["quote", mint] — names THIS LAUNCH'S quote
/// asset and the decimals `init_quote_config` read off the quote mint account.
/// ABSENT MEANS SOL, the launchpad's own convention.
pub const LAUNCHPAD_QUOTE_SEED: &[u8] = b"quote";
/// The launchpad's global `Config` ["config"] — read ONLY for its `authority`,
/// which governs the dollar-stable set below. Read-only, and by seeds: this
/// program never writes the venue's config and adds no field to it.
pub const LAUNCHPAD_CONFIG_SEED: &[u8] = b"config";
/// The DEX's `PoolQuote` ["pool_quote", mint] — the same naming fact for the
/// graduated venue. ABSENT MEANS SOL.
pub const DEX_POOL_QUOTE_SEED: &[u8] = b"pool_quote";

/// PDA ["usd_stables"] — the venue's dollar-stable set, written by the
/// launchpad's authority and by nobody else.
///
/// ⚠️ THIS IS THE ONE FACT POOL RESERVES CANNOT SUPPLY, SO IT IS THE ONE FACT
/// THE FLOOR TAKES FROM OUTSIDE THEM. Reserves give a ratio; they cannot say
/// which side of that ratio is a dollar. That is a NAMING fact, and the whole
/// §4.6 defect was that the CREATOR supplied it (`stable_decimals` +
/// `quote_usd_pool`). It lives here instead: one account for the deployment,
/// fixed size, authority-written, and a launch's creator cannot reach it.
pub const USD_STABLES_SEED: &[u8] = b"usd_stables";
/// How many stables the set holds. Fixed so the account never reallocs.
pub const MAX_USD_STABLES: usize = 8;
/// A stable's decimals are bounded at registration so the floor's rescale can
/// never raise ten to an attacker-chosen power. 18 covers every asset in
/// src/lib/launchpad/quoteAssets.ts and then some.
pub const MAX_STABLE_DECIMALS: u8 = 18;
/// Native SOL's spelling in the set's key space. The launchpad's and the DEX's
/// quote descriptors are ABSENT on a SOL market, and this repo's own registry
/// calls that `Pubkey::default()` (src/lib/launchpad/quoteAssets.ts: "Null is
/// the registry's `Pubkey::default()` / `address(0)`"), so the floor uses the
/// same spelling. Registering it is refused: SOL is not a dollar.
pub const NATIVE_QUOTE: Pubkey = Pubkey::new_from_array([0u8; 32]);
/// Lamports per SOL is 1e9. Carried so the native branch of the floor names a
/// real number rather than a zero, even though native SOL can never be a
/// registered stable and therefore never reaches the rescale.
pub const SOL_DECIMALS: u8 = 9;

/// ⚠️ MUST MATCH programs/sigma-launchpad's `declare_id!` and sigma-dex's
/// `LAUNCHPAD_PROGRAM_ID` — the same drift hazard the DEX documents on its own
/// copy, and scripts/verify-launchpad-id-parity.ts is the gate.
///
/// ⚠️ THIS ONE ACTUALLY DRIFTED, AND NOTHING CAUGHT IT FOR 31 COMMITS.
/// It held the pre-vanity launchpad id (the one the gate's PRIOR list records
/// as `G9Ef…`, not repeated here: the gate now sweeps `programs/` for prior
/// ids with NO exemption list, so pasting one into a comment would trip it,
/// and an exemption for prose is exactly the hole that let this drift)
/// while HEAD moved to the vanity id and deployed it to devnet.
/// Nothing failed at build time (a different crate, so `cargo check` is happy),
/// and the gate named one line above did not read this file at all: it pinned
/// the launchpad's own `declare_id!` and the DEX's copy and stopped there. The
/// symptom would not have been a build error either — `initialize` derives the
/// curve-vault, Big-Red and accumulator-vault counterparties from THIS program
/// id, so every venue address lands somewhere nobody owns and the tax treats
/// the real curve vault as an ordinary wallet: the venue's own transfers taxed
/// and throttled, on a launch that cannot be re-initialized. That gate now
/// reads both constants below — see its `sigma-bagwork` section.
pub const LAUNCHPAD_PROGRAM_ID: Pubkey = pubkey!("NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma");
/// ⚠️ MUST MATCH programs/sigma-dex's `declare_id!`. Drifted with the one
/// above, onto the pre-vanity DEX id (`3bEe…`, likewise not repeated — it is
/// recorded in the gate's PRIOR_DEX_IDS, which is the right place for it).
/// A stale value here makes `initialize` derive the wrong pool PDA, so the
/// post-graduation counterparty is never recognised and the pool's own
/// transfers are taxed and throttled like a trader's.
pub const DEX_PROGRAM_ID: Pubkey = pubkey!("dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma");

// ── The spec's numbers (BAGWORK_CONTRACT_SPEC.md §2, §4.1–§4.3, §4.6) ──────
pub const BPS: u64 = 10_000;
pub const MAX_TAX_BPS: u16 = 300;
pub const HARD_WALL_BPS: u64 = 2_000;
pub const SOFT_LINE_BPS: u64 = 500;
pub const WINDOW_SECONDS: i64 = 24 * 60 * 60;
/// $1,000.00 in micro-dollars, the repo's USD basis.
pub const FLOOR_USD_E6: u128 = 1_000_000_000;
/// The repo's USD basis: six decimals, so a valuation is micro-dollars.
pub const USD_DECIMALS: u8 = 6;
/// Index scale: 2^64 keeps `balance × Δindex` inside u128 for any u64 balance.
pub const ACC_PRECISION: u128 = 1 << 64;
