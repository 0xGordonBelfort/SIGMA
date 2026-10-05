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
///
/// ⚠️ "ABSENT MEANS SOL" IS THE SAME SENTENCE AS "ABSENT GRANTS THE 10 SOL
/// FLOOR", and it is true only because `init_quote_config` cannot run once the
/// curve has taken anything and this account has no close path. That ordering
/// is the whole protection; it lives in the launchpad, not here, and
/// scripts/verify-quote-registry.ts § 12 is what keeps it there.
pub const LAUNCHPAD_QUOTE_SEED: &[u8] = b"quote";
/// The DEX's `PoolQuote` ["pool_quote", mint] — the same naming fact for the
/// graduated venue. ABSENT MEANS SOL, under the same ordering invariant:
/// `init_pool_quote` require!s `!graduated` and an empty pool, and never closes.
pub const DEX_POOL_QUOTE_SEED: &[u8] = b"pool_quote";

/// Native SOL's spelling in the quote key space. The launchpad's and the DEX's
/// quote descriptors are ABSENT on a SOL market, and this repo's own registry
/// calls that `Pubkey::default()` (src/lib/launchpad/quoteAssets.ts: "Null is
/// the registry's `Pubkey::default()` / `address(0)`"), so the floor uses the
/// same spelling.
pub const NATIVE_QUOTE: Pubkey = Pubkey::new_from_array([0u8; 32]);
/// Native SOL's decimals, and THE SCALE A SOL-QUOTED LAUNCH'S OWN DESCRIPTOR
/// MUST CLAIM before its bag is valued against the floor.
///
/// A SOL-quoted launch's reserve ratio is a price in lamports, which is the unit
/// `FLOOR_SOL` is already written in — but only while the launch's own quote
/// descriptor agrees that its quote side is counted at nine decimals.
/// `floor_decide` compares the descriptor against this constant and refuses with
/// `FloorStatus::QuoteDecimalsMismatch` when the two disagree, rather than
/// valuing a bag that is off by a power of ten.
///
/// ⚠️ NINE IS CHECKED, NEVER ASSUMED *WHEN A DESCRIPTOR EXISTS*, AND THE OTHER
/// SCALES ARE REAL NUMBERS. Equity quote assets carry 8 decimals and dollar
/// stables carry 6; neither must ever be silently treated as 9, and an
/// eight-decimal quote asset is ITS OWN BRANCH rather than an assumption the
/// native leg quietly extends to it. There is no such branch today —
/// `floor_for_quote` has a floor for native SOL and for nothing else, so every
/// other quote asset is walled outright, which is stricter than any floor rather
/// than weaker. This check is what keeps the one remaining leg from degrading
/// into an assumed 9 if a second is ever added: it is the same cross-check that
/// replaced the creator-supplied `stable_decimals` argument two revisions ago,
/// repointed at the leg that still has a floor.
///
/// ⚠️ THE QUALIFIER ABOVE IS LOAD-BEARING, SO IT IS SPELLED OUT RATHER THAN
/// LEFT TO BE INFERRED. An ABSENT quote descriptor is mapped by `floor_reading`
/// to `(NATIVE_QUOTE, SOL_DECIMALS)` — this very constant — so on that path the
/// comparison is 9 against 9 and the cross-check passes by construction. It
/// cannot refuse a descriptor that is not there; a missing one GRANTS this
/// floor. The thing that makes the grant correct is an ordering invariant in two
/// OTHER crates (the launchpad's `QuoteConfigTooLate`, the DEX's `!graduated`
/// gate, and the fact that neither descriptor has a close path), pinned by
/// scripts/verify-quote-registry.ts § 12 because nothing in this crate can see
/// it. `floor_reading`'s docblock carries the full chain.
pub const SOL_DECIMALS: u8 = 9;
/// Lamports in one SOL.
pub const LAMPORTS_PER_SOL: u128 = 1_000_000_000;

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

// ── §4.6's FLOOR: ONE CONSTANT, AND NATIVE SOL IS THE ONLY QUOTE WITH A FLOOR ─
//
// ⚠️ IT IS NOT AN ARGUMENT, AN ACCOUNT, OR A FEED. That is the whole design.
// The floor used to be ONE figure in dollars plus a registry that named which
// mint was a dollar; the registry was authority-written, which kept it out of a
// creator's hands but left the venue with an admin account that could change
// every launch's wall. The one number below is compiled in. There is no
// instruction that writes it, no account to substitute, and nothing for a
// creator to pass — so the only way the floor moves is a redeploy.
//
// ⚠️ WHY THERE IS NO SECOND FLOOR FOR A DOLLAR-QUOTED LAUNCH.
// A previous revision of this file carried `FLOOR_QUOTE` = 900_000_000 — 900
// USDC, derived as 10 SOL x $90/SOL at `SOL_USD_POLICY_REFERENCE`, the one
// SOL/USD anchor recorded anywhere in this repo. It is DELETED. Two separate
// claims support that, and they are not the same claim:
//
//   1. A DOLLAR FLOOR IS A PRICE, NOT A POLICY — so it was the wrong KIND of
//      number. $900 came off a $90/SOL snapshot. 10 SOL is a rule; $900 is a
//      reading of a market taken on one day and then frozen into a deployed
//      program. The two drift apart the moment SOL moves: at $180/SOL the SOL
//      floor is $1,800 of protection while the dollar one is still $900, so the
//      same bag is walled on one launch and clips out of another, and nothing
//      on chain notices or can correct it. src/lib/launchpad/quoteAssets.ts
//      already states this rule for the curve's own scale — "THIS IS A POLICY
//      SCALE, NOT A PRICE READ, AND IT MUST STAY ONE … a live price baked in at
//      build time is wrong by the next block and wrong forever after." A floor
//      in a deployed program is the same kind of number, and 10 SOL is the
//      policy the founder settled on.
//
//   2. CONVERTING ONE FLOOR INTO THE OTHER IS IMPOSSIBLE ON THIS PATH — which
//      is a stronger and more specific claim than "this venue has no on-chain
//      oracle", and the weaker claim would be FALSE. Prediction markets read
//      Pyth from a program in this very repo:
//      programs/prediction-escrow/src/pyth.rs deserializes a `PriceUpdateV2`
//      account directly and `resolve` is wired to it. So the reason is not
//      absence of an oracle. It is that Pyth is a PULL oracle — the CALLER must
//      post a fresh `PriceUpdateV2` account in the same transaction — and the
//      floor is consulted inside a Token-2022 TRANSFER HOOK, whose account list
//      comes from the `ExtraAccountMetaList` this program wrote ONCE at
//      `initialize`: a fixed, seed-derived list. A hook cannot make whoever is
//      sending tokens bring an oracle update account along, so there is no
//      transaction shape in which the rate arrives. The platform's only USD
//      feed is otherwise a CoinGecko HTTP call
//      (src/lib/launchpad/solUsdOracle.ts), which no BPF program can reach at
//      all. A conversion is therefore not declined here — it is unavailable.
//
// ⚠️ AND A QUOTE WITH NO FLOOR IS NOT A QUOTE WITH NO PROTECTION — IT IS THE
// STRICTEST CASE THERE IS. `floor_for_quote` returns `None` for every asset but
// native SOL, which lands on `FloorStatus::QuoteHasNoFloor`, and
// `FloorReading::walled()` is true for EVERY non-`Priced` status. So a
// USDC-quoted or stock-paired launch is walled ALWAYS, at every bag size, and
// refuses by its own named error. That is stricter than any floor could be, not
// weaker: a floor can only ever LIFT the wall. It needs no price, no new
// constant and no new machinery, which is why the deletion costs nothing.

/// THE FLOOR, AND THE ONLY ONE: 10 SOL, in lamports.
///
/// A SOL-quoted pool's reserve ratio is a price in lamports already (the
/// launchpad's `virtual_sol` and the DEX's `sol_reserves` count the quote
/// asset's base units), so the bag's value compares against this directly with
/// no conversion of any kind — which is the same fact that makes this the one
/// floor expressible inside a transfer hook.
///
/// `floor_for_quote` returns this for `NATIVE_QUOTE` and `None` for every other
/// asset; see the block above for why a dollar-quoted launch gets no floor
/// rather than a converted one, and why having none leaves it walled.
pub const FLOOR_SOL: u128 = 10 * LAMPORTS_PER_SOL;
/// Index scale: 2^64 keeps `balance × Δindex` inside u128 for any u64 balance.
pub const ACC_PRECISION: u128 = 1 << 64;
