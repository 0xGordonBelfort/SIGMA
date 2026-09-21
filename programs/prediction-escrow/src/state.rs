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

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum MarketStatus {
    Open,
    Resolved,
    Voided,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum WinningSide {
    None,
    Yes,
    No,
}

/// Global singleton — PDA ["config"]. The authority can only tune params: no
/// instruction in this program moves user funds.
///
/// ⚠️ NOT A MULTISIG TODAY — FUTURE WORK, NOT A CURRENT CONTROL.
/// This said "Authority is a Squads multisig". It is not: the recorded
/// authority is System-Program-owned with zero data (a plain keypair), and the
/// same key is the BPF upgrade authority on every program. Multisig is deferred
/// by founder decision (solo operator); see docs/custom-pairs.md §5.7e-f.
///
/// ⚠️ AND THE SECOND HALF NEEDED THE SAME TREATMENT. "It can NEVER move
/// user funds" is true of the ROLE and false of the KEYHOLDER: no
/// instruction here lets the authority move user or curve funds, but the holder
/// of this key can deploy one, because it is also the upgrade authority. The
/// guarantee is PROCEDURAL, not structural — it holds exactly as long as that
/// key is not used to change the program.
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
