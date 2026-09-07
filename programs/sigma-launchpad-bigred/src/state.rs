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

/// Global singleton — PDA ["config"]. Authority is a Squads multisig and can
/// only tune params; it can NEVER move user/curve funds.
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
    /// The referral + treasury legs, accrued across bonding and NOT paid out.
    ///
    /// ── WHY THESE ARE HELD BUT THE CREATOR'S IS NOT ──
    /// Founder rule: during bonding the creator receives their share in real
    /// time; everything else is held until graduation and released then. So the
    /// creator leg is transferred on every trade, while the LP leg
    /// (lp_fee_reserve) and the protocol leg (this) accumulate in the Market
    /// PDA. At graduation the LP leg is folded into the pool seed and this one
    /// is paid to platform_treasury.
    ///
    /// Like lp_fee_reserve it is tracked SEPARATELY from real_sol_reserves, so
    /// held fees can never push a market over the graduation threshold — that
    /// trigger has to keep meaning "curve principal".
    ///
    /// It shares lp_fee_reserve's exit: sweep_stalled_lp_reserve moves BOTH, or
    /// this would be a second bucket with no path out of a market that never
    /// graduates.
    pub protocol_fee_reserve: u64,

    // ── Big Red V2 — automated buyback + liquidity (fork addition) ──
    /// Creator opted this launch into Big Red. When true, each buy/sell redirects
    /// the 0.45% creator slice into the ["bigred", mint] vault and the buyback is
    /// armed. Disabled => byte-identical to the original fee routing.
    pub big_red_enabled: bool,
    /// Slider (bps, 0..=10_000): share of each fire spent on a pure buyback
    /// delivered to the creator as tokens. The complement (10_000 - this) does
    /// buy + two-sided LP, with the LP delivered to the creator.
    pub big_red_buyback_bps: u16,
    /// AUTO trigger: fire once when the DEX pool's SOL reserves cross this
    /// (on-chain market-cap proxy). 0 = AUTO disabled (manual only).
    pub big_red_target_sol: u64,
    /// Terminal one-shot latch for the AUTO trigger — set on the first auto fire
    /// and NEVER reset (configure_big_red cannot clear it). Manual fires don't
    /// touch it; they are freely repeatable, gated by a minimum re-accumulated
    /// pot.
    pub big_red_auto_fired: bool,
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
