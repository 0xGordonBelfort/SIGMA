use anchor_lang::prelude::*;

/// Bet currency. Raw amounts are base units: lamports (SOL) / 1e6 (USDC).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Currency {
    Sol,
    Usdc,
}

/// How a market resolves.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Resolution {
    /// Trustless: `resolve` reads a Pyth price update on-chain.
    PricePyth,
    /// Resolved by the market's `resolver` (the creator).
    Host,
    /// Resolved by governance/community (future).
    Community,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Comparator {
    /// price >= threshold → YES
    Gte,
    /// price <= threshold → YES
    Lte,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Side {
    Yes,
    No,
}

impl Side {
    /// Stable byte for the Position PDA seed.
    pub fn as_seed(&self) -> &'static [u8] {
        match self {
            Side::Yes => b"yes",
            Side::No => b"no",
        }
    }
}

/// Market lifecycle. HOST/COMMUNITY markets settle through the optimistic
/// oracle: Open → Proposed → (Disputed) → Resolved|Voided. PRICE_PYTH markets
/// skip straight to Resolved via `resolve`, since an on-chain oracle read needs
/// no optimistic assumption.
///
/// NOTE: these u8 values are consumed by the TS decoder in
/// src/lib/escrow/programs.ts — the two must be changed together.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum MarketStatus {
    Open,
    /// An outcome has been proposed and the challenge window is running.
    Proposed,
    /// The proposal was challenged; awaiting adjudication.
    Disputed,
    Resolved,
    Voided,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum WinningSide {
    None,
    Yes,
    No,
}

/// Global singleton — PDA ["config"]. Authority is a Squads multisig and can
/// only tune params; it can NEVER move user funds.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    pub platform_wallet: Pubkey,
    pub usdc_mint: Pubkey,
    pub platform_fee_bps: u16,
    pub creator_fee_bps: u16,
    pub create_fee_lamports: u64,
    pub min_bet_lamports: u64,
    pub min_bet_usdc: u64,
    pub paused: bool,
    pub market_count: u64,
    pub bump: u8,
}

/// A market — PDA ["market", market_id]. Also the SOL escrow vault (holds
/// lamports) and the USDC vault-token authority.
#[account]
#[derive(InitSpace)]
pub struct Market {
    pub market_id: u64,
    pub creator: Pubkey,
    pub currency: Currency,
    pub resolution: Resolution,
    /// Pyth feed id (32 bytes). Verified against the PriceUpdateV2 at resolve.
    pub feed_id: [u8; 32],
    pub comparator: Comparator,
    /// Threshold in micro-USD (1e6). Compared after normalizing the Pyth expo.
    pub threshold_e6: i64,
    /// Authority allowed to resolve Host/Community markets (the creator for v1).
    pub resolver: Pubkey,
    pub closes_at: i64,
    pub resolves_at: i64,
    pub resolved_at: i64,
    pub status: MarketStatus,
    pub winning_side: WinningSide,
    // ── Optimistic oracle ────────────────────────────────────────────────
    /// The outcome asserted by `proposer`. `None` until someone proposes.
    pub proposed_side: WinningSide,
    /// Who asserted `proposed_side` and posted the bond. Default when unset.
    pub proposer: Pubkey,
    /// When the proposal landed — the challenge window runs from here.
    pub proposed_at: i64,
    /// Who challenged the proposal and matched the bond. Default when unset.
    pub disputer: Pubkey,
    /// Lamports of bond currently held on this PDA (proposer's, plus the
    /// disputer's match). ALWAYS in lamports, even for USDC markets, and never
    /// part of the pot — `debit_market_lamports` refuses to dip into it.
    pub bond_lamports: u64,
    pub pool_yes: u64,
    pub pool_no: u64,
    /// Fee taken at resolve (platform + creator), snapshot.
    pub fee_total: u64,
    /// Lamports held for rent-exemption on the Market PDA — NEVER part of the
    /// pot. (SOL pot = pool_yes + pool_no held on top of this.)
    pub rent_reserve_lamports: u64,
    pub bump: u8,
}

/// A bettor's position — PDA ["position", market, user, side]. This IS the bet
/// record users verify on Solscan and claim against.
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub user: Pubkey,
    pub side: Side,
    pub amount: u64,
    pub claimed: bool,
    pub bump: u8,
}
