use anchor_lang::prelude::*;

/// Which of the three launch modes a market runs.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum LaunchMode {
    /// Open pump.fun bonding curve — anyone buys/sells.
    FairLaunch,
    /// Flat 1,000 SOL raise; pro-rata token claim at graduation (no curve trading).
    PresaleFixed,
    /// Bonding curve gated to a merkle whitelist of wallets.
    PresaleWhitelist,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum MarketStatus {
    Active,
    Graduated,
}

/// Global singleton — PDA ["config"]. The authority can only tune params: no
/// instruction in this program moves user or curve funds.
///
/// ⚠️ NOT A MULTISIG TODAY — FUTURE WORK, NOT A CURRENT CONTROL.
/// This said "Authority is a Squads multisig". It is not: the recorded
/// authority is System-Program-owned with zero data (a plain keypair).
/// Multisig is deferred by founder decision (solo operator); see
/// docs/custom-pairs.md §5.7e-f.
///
/// ⚠️ AND THE SECOND HALF NEEDED THE SAME TREATMENT. "It can NEVER move
/// user/curve funds" is true of the ROLE and false of the KEYHOLDER: no
/// instruction here lets the authority move user or curve funds, but whoever
/// holds the UPGRADE authority can deploy one that does. The guarantee is
/// PROCEDURAL, not structural — it holds exactly as long as the program is not
/// changed.
///
/// ⚠️ AND THOSE TWO POWERS ARE NO LONGER THE SAME KEY ON THIS PROGRAM. This
/// said "the same key is the BPF upgrade authority on every program", and that
/// the holder of THIS key "is also the upgrade authority". True of the
/// 2026-09-13 deploy; false since 2026-10-06, when the upgrade authority was
/// rotated off the deploy wallet for sigma_launchpad and sigma_dex. The deploy
/// wallet still holds THIS field — config authority — on both, and is still the
/// upgrade authority on sigma_marketing, sigma_bagwork, sigma_gold and
/// sigma_paperhands; it can no longer upgrade this one. So the procedural
/// guarantee above now rests on a SECOND keyholder, and the concentration is
/// reduced rather than eliminated: config authority alone still repoints
/// `platform_treasury`, moves `graduation_fee_bps` and pauses the venue. See
/// docs/ops-secrets.md, "Upgrade authority rotated off the deploy wallet
/// (2026-10-06, devnet)".
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    pub platform_treasury: Pubkey,
    pub trade_fee_bps: u16,
    pub graduation_fee_bps: u16,
    pub init_virtual_sol: u64,
    pub init_virtual_token: u64,
    pub curve_tokens: u64,
    pub lp_reserved_tokens: u64,
    pub graduation_sol_threshold: u64,
    pub presale_fixed_target: u64,
    pub paused: bool,
    pub launch_count: u64,
    pub bump: u8,
}

/// A launch — PDA ["market", mint]. Also the curve's accounting record. The
/// SOL + token reserves live in the Vault PDA / vault token account.
#[account]
#[derive(InitSpace)]
pub struct Market {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub launch_mode: LaunchMode,

    // ── Bonding curve (constant product on virtual reserves) ──
    pub virtual_sol: u64,
    pub virtual_token: u64,
    /// Real SOL collected on the curve (the graduation trigger).
    pub real_sol_reserves: u64,
    /// Curve tokens still available to sell.
    pub real_token_reserves: u64,
    /// Tokens held back for the LP, seeded into the DEX at graduation.
    pub lp_reserved_tokens: u64,

    // ── Presale-specific ──
    /// PRESALE_FIXED hard cap (lamports). 0 for other modes.
    pub fixed_raise_target: u64,
    /// PRESALE_FIXED running total contributed (lamports).
    pub total_contributed: u64,
    /// PRESALE_WHITELIST merkle root over allowed buyer wallets. Zero otherwise.
    pub whitelist_root: [u8; 32],

    pub status: MarketStatus,
    /// True once the curve is locked (post-graduation). No more buy/sell.
    pub finalized: bool,
    /// True once `migrate` has seeded the Sigma DEX pool (one-shot).
    pub migrated: bool,
    /// SOL reserved for the LP at graduation (set in `graduate`, moved into the
    /// DEX pool by `migrate`).
    pub lp_reserved_sol: u64,
    /// ⚠️ ADDED TO MATCH programs/sigma-launchpad. The fork MUST carry the same
    /// Market layout as the program it forks: src/lib/solana/marketDecode.ts is
    /// one decoder shared by both, and NEXT_PUBLIC_LAUNCHPAD_BIGRED only swaps
    /// which bytecode sits at the launchpad id. A fork whose Market is 8 bytes
    /// shorter would fail that decoder's length check on every read.
    ///
    /// The 0.20% LP leg, accrued across bonding. Not transferred per trade —
    /// during bonding the curve IS the liquidity — and folded into
    /// lp_reserved_sol by `graduate`. Tracked apart from real_sol_reserves so
    /// the graduation trigger keeps meaning "curve principal", not "principal
    /// plus fees".
    pub lp_fee_reserve: u64,
    pub vault_bump: u8,
    pub bump: u8,
    /// Unix seconds of the LAST ACTIVITY on this market — set at creation and
    /// updated on every buy and sell.
    ///
    /// STALENESS, NOT AGE. This was briefly a creation timestamp, which made
    /// `sweep_stalled_lp_reserve` fire on any market older than the stall
    /// period REGARDLESS of whether it was still trading — so a healthy
    /// 91-day-old market would have its accrued LP leg swept to the treasury,
    /// and again every time it accrued more. The sweep is for launches that
    /// died, and "died" is measured from the last trade, not from birth.
    ///
    /// APPENDED after `bump`: the fork carries the same Market prefix with its
    /// own fields behind this one, and marketDecode.ts reads by OFFSET.
    pub last_activity_at: i64,
    /// THE TREASURY LEG ALONE, accrued across bonding and NOT paid out.
    ///
    /// This used to read "the referral + treasury legs", which was true of the
    /// superseded four-leg split: the treasury was charged 50 bps and then
    /// credited the 10 bps referral leg as well, because nothing else could
    /// receive it. §1.6 moved the referral INSIDE the creator's leg, so the
    /// treasury now simply charges its own 60 bps and this field accrues
    /// `legs.treasury` and nothing else — see every writer, each of which adds
    /// exactly `treasury_cut`. Sigma's take is therefore the same figure with
    /// and without a partner.
    ///
    /// ── WHY THIS IS HELD BUT THE CREATOR'S LEG IS NOT ──
    /// Founder rule: during bonding the creator receives their share in real
    /// time; everything else is held until graduation and released then. So the
    /// creator leg is transferred on every trade — and with it the partner's
    /// slice of that leg, which is paid out in the same real time for the same
    /// reason — while the LP leg (lp_fee_reserve) and the protocol leg (this)
    /// accumulate in the Market PDA. At graduation the LP leg is folded into
    /// the pool seed and this one is paid to platform_treasury.
    ///
    /// Like lp_fee_reserve it is tracked SEPARATELY from real_sol_reserves, so
    /// held fees can never push a market over the graduation threshold — that
    /// trigger has to keep meaning "curve principal".
    ///
    /// It shares lp_fee_reserve's exit: sweep_stalled_lp_reserve moves BOTH, or
    /// this would be a second bucket with no path out of a market that never
    /// graduates.
    pub protocol_fee_reserve: u64,

    /// Unix seconds the market was CREATED, and never written again.
    ///
    /// ⚠️ NOT `last_activity_at`, AND THE DIFFERENCE IS THE WHOLE POINT.
    /// That field is rewritten by every buy and sell (lib.rs:265, 552, 715, 2050,
    /// 2194) because `sweep_stalled_lp_reserve` measures STALENESS. So
    /// elapsed-since-creation is not derivable from it: a fee anchored there would
    /// reset on every trade and charge the opening rate forever. Two clocks, two
    /// jobs — exactly as the EVM curve carries `createdAt` beside `lastActivityAt`.
    pub created_at: i64,

    /// Unix seconds before which EVERY swap on this market is refused. Stamped once
    /// as `created_at + delay_seconds` and never written again — a movable open
    /// would let a creator re-close a market buyers had already priced.
    ///
    /// ⚠️ ALSO THE SNIPE-FEE ANCHOR, AND IT HAS TO BE.
    /// The fee decays over SNIPE_FEE_WINDOW_SECONDS. Anchored to creation, any delay
    /// at or past that window means trading opens after the fee has already reached
    /// zero — dead code for every delayed launch. Anchoring here makes "early" mean
    /// early relative to the actual open. With `delay_seconds == 0` the two
    /// timestamps are equal and the behaviour is what it was before either existed.
    /// This is the same coupling EVM's SigmaBondingCurve fixed in E3.
    pub trading_starts_at: i64,

    // ── NO BIG RED FIELDS HERE, DELIBERATELY. ──
    // They used to be four appended fields, taking Market from 190 bytes to 202.
    // This fork is designed to deploy AT THE MAIN LAUNCHPAD'S PROGRAM ID, and
    // Anchor Borsh-deserializes the EXACT struct on every read — no partial
    // read, no default for a missing trailing field. So a Market allocated at
    // 198 bytes by the main program could not be read by this one: it failed
    // AccountDidNotDeserialize and every buy, sell, graduate and migrate on that
    // market stopped working, permanently, with no way for the account to grow
    // itself.
    //
    // ⚠️ THE DEVNET HALF OF THAT WARNING IS NO LONGER TRUE, AND IT GATED A REAL
    // CHANGE. It used to read "Markets like that already exist on devnet." Measured
    // 2026-09-29 against the deployed program id: getProgramAccounts returns ONE
    // account of 134 bytes — the Config PDA (8 + 126) — and ZERO Markets. The devnet
    // state was reset since this was written, and verify-fork-parity.mjs is gone
    // because Phase C merged the crates, so the byte-identity-across-two-programs
    // constraint is historical too. The two fields above were appended on that
    // evidence rather than on the assumption that appending was still unsafe.
    // The reasoning stands for any FUTURE append: check before growing this struct.
    //
    // They live in the sibling BigRedState PDA below. Market's layout is now
    // BYTE-IDENTICAL between the two programs, so the break is not merely fixed
    // — it is unrepresentable. It also matches how big_red_vault was already
    // modelled: a PDA keyed by mint, not a field.
}

/// Big Red V2 configuration and latch — PDA ["bigred_state", mint].
///
/// ⚠️ A SIBLING ACCOUNT, NOT FIELDS ON `Market`. See the note above.
/// Created by `create_launch` for every launch (Big Red on or off) so that
/// `buy` and `sell` can REQUIRE it with a seed constraint. If it were optional,
/// a caller could omit it and change where the creator's fee slice goes — their
/// buyback vault versus their wallet — which is not a trader's decision to make.
#[account]
#[derive(InitSpace)]
pub struct BigRedState {
    /// The launch this belongs to. Redundant with the seed, and kept so a
    /// decoded account is self-describing.
    pub mint: Pubkey,
    /// Creator opted this launch into Big Red. When true, each buy/sell
    /// redirects the creator slice into the ["bigred", mint] vault and the
    /// buyback is armed. Disabled => byte-identical to the original fee routing.
    pub enabled: bool,
    /// Slider (bps, 0..=10_000): share of each fire spent on a pure buyback
    /// delivered to the creator as tokens. The complement (10_000 - this) does
    /// buy + two-sided LP, with the LP delivered to the creator.
    pub buyback_bps: u16,
    /// AUTO trigger: fire once when the DEX pool's SOL reserves cross this
    /// (on-chain market-cap proxy). 0 = AUTO disabled (manual only).
    pub target_sol: u64,
    /// Terminal one-shot latch for the AUTO trigger — set on the first auto fire
    /// and NEVER reset (configure_big_red cannot clear it). Manual fires don't
    /// touch it; they are freely repeatable, gated by a minimum re-accumulated
    /// pot.
    pub auto_fired: bool,
    pub bump: u8,
}

/// PRESALE_FIXED per-contributor record — PDA
/// ["contribution", market, user]. Drives the pro-rata token claim.
#[account]
#[derive(InitSpace)]
pub struct Contribution {
    pub market: Pubkey,
    pub user: Pubkey,
    pub amount: u64,
    pub claimed: bool,
    pub bump: u8,
}

/// A market's quote asset — PDA ["quote", mint]. ABSENT MEANS SOL.
///
/// ⚠️ THIS ACCOUNT IS WHAT REINTERPRETS `Market`'s u64s, AND IT ADDS NO BYTES
/// TO IT. On a market that has a QuoteConfig, `virtual_sol`, `real_sol_reserves`,
/// `lp_reserved_sol` and `lp_fee_reserve` count QUOTE BASE UNITS rather than
/// lamports. A u64 is a u64; only the unit changes, and this account names the
/// unit. `Market` keeps every byte it had and none of its fields move, so
/// marketDecode.ts keeps working and anything already on chain keeps decoding.
///
/// ⚠️ THIS USED TO NAME A BYTE COUNT, AND THE COUNT MOVED UNDER IT. It read
/// "`Market` keeps all 190 of its bytes" and "the four live devnet markets keep
/// decoding" — both true when the quote layer landed, neither true now. 190 is
/// the size through `protocol_fee_reserve`; `created_at` and `trading_starts_at`
/// were appended behind it, so the payload is 206 and the account 214 with its
/// discriminator — which is what `MARKET_ACCOUNT_LEN` pins in marketDecode.ts.
/// The INVARIANT is what this docblock is for and it is untouched. Recompute a
/// size from the field list rather than trusting a number written in prose.
///
/// The curve MATH needs no change at all: `buy_tokens_out(virtual_sol, ...)` is
/// constant-product arithmetic that does not care whether the number counts
/// lamports or USDC base units. Only the names are SOL-flavoured.
///
/// ⚠️ A BAGWORK LAUNCH CAN NEVER HAVE ONE OF THESE, AND THAT IS ENFORCED, NOT
/// MERELY CONVENTIONAL. `sigma_bagwork::floor_for_quote` has a §4.6 floor for
/// native SOL and for nothing else, and on this venue "native SOL" means
/// exactly "no QuoteConfig" — so a Bagwork launch that acquired one would be
/// walled at 20% at every bag size for every holder, for life. To make that
/// unreachable rather than discouraged, `create_launch_bagwork` creates a
/// `NativeQuoteLock` at ["quote_vault", mint]; `init_quote_config` is `init` on
/// that same address, so it can never run on a Bagwork market again. There is
/// deliberately NO native-SOL "sentinel" QuoteConfig: this account's EXISTENCE
/// is what six call sites read as "this market is quote-denominated" (`buy`,
/// `sell`, `migrate`, `top_up_big_red`, `execute_big_red`, `reclaim_big_red`),
/// and a sentinel would send every one of them down a quote path whose vaults
/// a SOL launch does not have.
#[account]
#[derive(InitSpace)]
pub struct QuoteConfig {
    /// The launch mint this belongs to. Redundant with the seed and kept so a
    /// decoded account is self-describing, matching BigRedState.
    pub mint: Pubkey,
    /// The quote asset's mint.
    pub quote_mint: Pubkey,
    /// Read from the quote mint at init and STORED, not re-derived per trade —
    /// a decimals value the program re-reads from a passed account is a decimals
    /// value an attacker chooses.
    pub quote_decimals: u8,
    /// spl-token or token-2022. Stored for the same reason: the token program a
    /// CPI dispatches to must be pinned by the market, never by the caller.
    pub quote_token_program: Pubkey,
    /// ["quote_vault", mint] — the curve's own quote token account.
    pub vault_bump: u8,
    /// ["bigred_vault", mint] — Big Red's quote token account, created with
    /// this config so a quote market can never exist with Big Red unable to
    /// accrue the creator's fee leg.
    pub big_red_vault_bump: u8,
    pub bump: u8,
}

/// THE NATIVE-SOL QUOTE LOCK — PDA ["quote_vault", mint], created by
/// `create_launch_bagwork` and by nothing else. It holds no value and has no
/// reader: its EXISTENCE AT THAT ADDRESS is the entire mechanism.
///
/// (Since then two more instructions leave one, for the same reason — the
/// market must stay lamport-denominated for life: `create_launch_zerocap` at
/// birth, and `hand_over_creator_fees` on a market whose creator leg goes to a
/// SOL-only sharing config. The handover creates it by hand rather than with
/// `init`, because a Zero Capital market it hands over already has one; see
/// `ensure_quote_lock`. Same address, same bytes, same effect.)
///
/// ⚠️ IT SQUATS THE ADDRESS `init_quote_config` MUST CREATE. That instruction's
/// `quote_vault` slot is Anchor `init` on ["quote_vault", mint]. An `init` on an
/// address that already holds DATA under a NON-SYSTEM OWNER fails inside the
/// system program's `allocate` with `AccountAlreadyInUse`, during
/// `try_accounts`, before the handler runs. So once this account exists, no
/// `init_quote_config` can ever land on that market again — and a Bagwork
/// launch therefore keeps the native-SOL quote that is the only quote
/// `sigma_bagwork::floor_for_quote` has a §4.6 floor for.
///
/// ⚠️ WHY DATA AND NOT MERELY LAMPORTS. Anchor 0.31's generated `init` does NOT
/// simply call `create_account`: when the target already has lamports it
/// REFUNDS nothing, tops the account up to rent exemption and then calls
/// `allocate` + `assign`. A lamport-funded, system-owned, DATALESS squat is
/// therefore converted into the very account it was meant to block. Only
/// non-empty data under a non-system owner trips `allocate`. This account is
/// both — the same property that makes `set_launch_referral` one-shot.
///
/// ⚠️ WHY THIS SEED AND EMPHATICALLY NOT ["quote", mint]. See the `quote_lock`
/// slot on `CreateLaunchBagwork`: occupying the QuoteConfig address itself
/// would make six call sites read the market as quote-denominated and brick
/// every Bagwork launch. ["quote_vault", mint] has no such reader.
#[account]
#[derive(InitSpace)]
pub struct NativeQuoteLock {
    /// The launch mint this locks. Redundant with the seed and kept so a
    /// decoded account is self-describing — the same reason BigRedState,
    /// QuoteConfig and LaunchReferral carry it. It is also what tells whoever
    /// finds an unexpected account at a "quote_vault" address what it is.
    pub mint: Pubkey,
    pub bump: u8,
}

/// The launch's referral partner — PDA ["referral", mint]. ABSENT MEANS NONE,
/// and absent is the overwhelmingly common case.
///
/// docs/TOKEN_CONTRACTS_SPEC.md §1.6. At creation the creator may delegate
/// REFERRAL_FEE_BPS of their OWN CREATOR_FEE_BPS to one wallet. Sigma's leg and
/// the LP leg are not involved.
///
/// ⚠️ AND THE DELEGATION NO LONGER STOPS AT GRADUATION. This said the wallet
/// was delegated "for the life of the bonding curve" and that "neither is the
/// DEX, which keeps its separate per-trade referral (§1.6 D8)". Both were true
/// until D8 was closed on 2026-10-04; neither is now. On a pool that HAS a
/// creator — every Sigma-launched market — `sigma_dex::swap` honours only the
/// wallet recorded HERE: a nominee in the caller's `referrer` slot that is not
/// this wallet is discarded, and that slot survives only as one of the two
/// places THIS wallet's own AccountInfo may ride. If it rides nowhere the slice
/// folds to the CREATOR — never to the nominee, never to House. The per-trade
/// `Referrer` enum survives only on creatorless Tier 2 pools. See
/// `find_launch_team_wallet` and the rule docblock above it in
/// sigma-dex/src/lib.rs, and the "LAUNCH TEAM WALLET on the AMM" block in
/// sigma-dex/src/constants.rs. The spec's own copy of the retired sentence is
/// annotated in place, in §1.6.
///
/// ⚠️ SO THIS STRUCT HAS A SECOND READER, AND IT READS BY RAW OFFSET. The DEX
/// cannot depend on this crate — sigma-launchpad depends on sigma-dex for the
/// graduation CPIs, so the reverse is a cycle cargo will not build — and it
/// therefore mirrors this layout as `LAUNCH_REFERRAL_LEN = 73` with
/// `LAUNCH_REFERRAL_{MINT,WALLET,BUMP}_OFFSET`. Reordering or inserting a field
/// here silently repoints the AMM's referral read. APPEND ONLY.
///
/// ⚠️ WHAT THIS ACCOUNT DOES NOT CARRY, AND WHY.
/// There is no badge, no username and no verification state here. Who may be
/// named is a PRODUCT rule — a Sigma profile holding a verification badge,
/// checked server-side by /api/launchpad/referral/check before the wallet is
/// ever put in a transaction. A program cannot read a profile, so pretending
/// to enforce it on chain would be a field that always says yes. The chain
/// stores the wallet it is handed and pays it; the gate lives where the data
/// lives.
///
/// One-shot by construction: `set_launch_referral` uses `init`, not
/// `init_if_needed`, so the second call fails on the account already existing.
/// There is deliberately no setter and no close — a partner a creator could
/// swap mid-curve is a partner whose stake in the launch is worth nothing, and
/// a referral the creator can revoke after the partner has promoted the token
/// is the same promise with the enforcement removed.
#[account]
#[derive(InitSpace)]
pub struct LaunchReferral {
    /// The launch mint this belongs to. Redundant with the seed and kept so a
    /// decoded account is self-describing, matching BigRedState and QuoteConfig
    /// — and load-bearing on the trade path, where the venue re-checks it
    /// against `market.mint` before paying anyone.
    pub mint: Pubkey,
    /// The partner. On a SOL market the lamport destination itself; on a quote
    /// market the AUTHORITY of the token account the leg is paid into, never
    /// that token account's own address — an ATA is derivable from the owner,
    /// the reverse is not, and storing the owner keeps one stored wallet
    /// correct if the market's quote asset is ever re-registered.
    pub wallet: Pubkey,
    pub bump: u8,
}

// ──────────────────────────────────────────────────────────────────────────
// Fee split — docs/fee-split-pivot-2026-10-11.md §6.2. APPENDED.
// ──────────────────────────────────────────────────────────────────────────

/// ["split", mint] — how a launch divides its CREATOR leg (50 bps on Solana)
/// across the team wallet, the dev wallet (`Market.creator`) and the holders
/// (the Gold vault), in whole bps that sum to `CREATOR_FEE_BPS`. Written once
/// by `create_launch_split` in the same transaction as the market and never
/// again: there is no setter, no admin key, no governance — "the locked split
/// is the trust signal" (founder, 2026-10-11). A sibling PDA, never a Market
/// field (the Market layout is frozen; live markets read it by offset).
///
/// Read on every trade from the remaining accounts (`find_launch_split`) by
/// this program and, by offset, by sigma-dex — FIELD ORDER IS THE WIRE
/// (mint @8 · team_wallet @40 · team_bps @72 · dev_bps @74 · holders_bps @76
/// · bump @78; 79 bytes). Append only; never reorder. A market with no split
/// is a LEGACY market and trades exactly as before this account existed.
#[account]
#[derive(InitSpace)]
pub struct LaunchSplit {
    /// The launch mint. Redundant with the seed and kept so a decoded account
    /// is self-describing; re-checked against `market.mint` on the trade path.
    pub mint: Pubkey,
    /// The partner. `Pubkey::default()` when `team_bps == 0`; otherwise a real
    /// wallet that is not the creator (`SplitTeamWalletRequired`).
    pub team_wallet: Pubkey,
    /// bps of the 130, each a share of the creator leg: team + dev + holders
    /// == CREATOR_FEE_BPS, enforced at creation (`SplitSumMismatch`).
    pub team_bps: u16,
    pub dev_bps: u16,
    pub holders_bps: u16,
    pub bump: u8,
}

// ──────────────────────────────────────────────────────────────────────────
// Fee sharing (founder, 2026-11-15). APPENDED.
// ──────────────────────────────────────────────────────────────────────────

/// ["creator_handoff", mint] — the market's WHOLE creator leg (team + dev +
/// holders cuts) is paid to `recipient` from the moment this exists.
/// `recipient` is the fee-sharing program's config for the mint; the lamports
/// accrue in this program's ["fee_vault", recipient], which only that config
/// can drain (`claim_fee_vault` needs its signature).
///
/// Written once by `hand_over_creator_fees` (`init`) and never again: no
/// setter, no close, so a handover cannot be undone or repointed. The flag a
/// trade reads is NOT this account's existence — a remaining account can be
/// omitted — but `BigRedState.buyback_bps == BIG_RED_HANDED_OVER_SENTINEL`;
/// this record only says where the leg goes, and a handed-over trade without
/// it is refused (`HandoffAccountsMissing`).
#[account]
#[derive(InitSpace)]
pub struct CreatorHandoff {
    /// The launch mint. Redundant with the seed, kept so a decoded account is
    /// self-describing and re-checked against `market.mint` on the trade path.
    pub mint: Pubkey,
    /// Who receives the leg: the fee program's ["sharing-config", mint].
    pub recipient: Pubkey,
    pub bump: u8,
}
