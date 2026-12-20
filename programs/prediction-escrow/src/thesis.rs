//! Thesis markets on Solana (docs/platform-audit-2026-12-08/THESIS-BOOK-SPEC.md,
//! "Solana prediction-escrow"): a USDC order book per market, run by `book`,
//! beside the parimutuel markets, which are untouched. Every account here is
//! new, so no existing account is ever read with a new layout.
//!
//! - ThesisConfig ["thesis_config"]: the rates, limits, caps and R12's rate
//!   limit each market copies at creation; the authority and the override key,
//!   each rotated in two steps; Sigma's treasury.
//! - ThesisMarket ["thesis_market", id]: the terms, the book's market state,
//!   the settlement, and how many of its positions are open.
//! - ThesisBook ["thesis_book", market]: zero-copy, `book::BookHead` followed by
//!   2 × side_cap `book::Slot`s. It is created by the program, so it must fit
//!   one 10,240-byte allocation: 64 a side does (10,064 bytes).
//! - ThesisVault ["thesis_vault", market]: the market's USDC, owned by the
//!   market PDA.
//! - ThesisPosition ["thesis_position", market, owner]: free YES and NO,
//!   paid_value, rake_paid and credit; the owner's R12 window in this market;
//!   and who paid its rent.
//! - ThesisFeed ["thesis_feed", feed_id]: the allowlist of settlement sources
//!   (THESIS-RESOLUTION-SPEC.md, program change 8), one per Pyth feed, set by
//!   the authority. A market can be created only on an enabled feed. Disabling
//!   a feed halts it (the third decision's feed halt): its live markets refuse
//!   every buy (FeedHalted), while sells, cancels, the crank and settlement go
//!   on.
//!
//! Rent comes back once nothing is owed (audit SF-2, XC-6): the book after the
//! crank empties it; a position once its market is settled, R10 owes it
//! nothing (it is empty, or holds only what its ending pays 0 for, so no claim
//! or token account is needed) and it rests no order; and the market and its
//! vault once the book and every position are closed and every leg is paid.
//! Whatever the vault still holds then was sent to it directly and is swept to
//! Sigma's treasury, as OP's sweepExcess does. Each goes to whoever paid it.
//!
//! A fill credits its maker at once (R5). The app runs the same engine on the
//! book it read and passes, as remaining accounts, the positions of the makers
//! it expects to fill and of any eviction victim. The program finds each one by
//! the owner it records, in any order, and ignores extras, so naming the next
//! makers too keeps a change at the head of the book from failing the call.
//! One account serves all of its owner's fills. If a position the fills need
//! is missing, the book has moved: the call fails with MakerAccountMismatch
//! and the app retries. SelfTrade is decided first, because it belongs to the
//! book. The close crank, which runs once trading has stopped and the book can
//! no longer move, takes its owners' positions in the order it gives orders
//! back.
//!
//! Resolution follows THESIS-RESOLUTION-SPEC.md's accepted defaults: the Pyth
//! crossing print for the market's current anchor, an unusable print moving the
//! anchor up the retry ladder, and only the override key voiding, from 24 hours
//! after the deadline. Gas and rent are the payer's, never compiled in.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer as SplTransfer};
use std::cmp::Ordering;
use std::mem::size_of;

use crate::book::{self, BookError, BookHead, Kind, NewOrder, Slot, Tif};
use crate::constants::{BPS_DENOMINATOR, MAX_CONF_BPS, MAX_TOTAL_FEE_BPS};
use crate::errors::EscrowError;
use crate::events::*;
use crate::pyth::{self, FeedId, VerificationLevel};
use crate::state::{Comparator, MarketStatus, WinningSide};

pub const THESIS_CONFIG_SEED: &[u8] = b"thesis_config";
pub const THESIS_MARKET_SEED: &[u8] = b"thesis_market";
pub const THESIS_BOOK_SEED: &[u8] = b"thesis_book";
pub const THESIS_VAULT_SEED: &[u8] = b"thesis_vault";
pub const THESIS_POSITION_SEED: &[u8] = b"thesis_position";
pub const THESIS_FEED_SEED: &[u8] = b"thesis_feed";

/// Windows from 5 minutes to 30 days.
pub const THESIS_MIN_WINDOW_SECS: i64 = 300;
pub const THESIS_MAX_WINDOW_SECS: i64 = 2_592_000;
/// A market of 15 minutes or less is short: its retry ladder adds a 30 s rung.
pub const THESIS_SHORT_WINDOW_SECS: i64 = 900;
/// From 24 hours after the deadline the override may void, and prints
/// published from then on are no longer evidence.
pub const THESIS_OVERRIDE_AFTER_SECS: i64 = 86_400;
/// The most data an account created by this program can hold: the runtime
/// lets an instruction grow an account by 10,240 bytes.
pub const MAX_CREATED_ACCOUNT_BYTES: usize = 10_240;
/// The most resting orders per side: the engine's compiled bound, 64, the same
/// as the spec's and OP's (1–64), and the default. It keeps the book within
/// one allocation, which the assertion below pins.
pub const THESIS_SIDE_CAP_MAX: u16 = book::SIDE_CAP_MAX;
const _: () = assert!(ThesisBook::space(THESIS_SIDE_CAP_MAX) <= MAX_CREATED_ACCOUNT_BYTES);

/// Void reasons, as on the OP escrow: 2 the override, 3 cancelled before any fill.
pub const VOID_REASON_OVERRIDE: u8 = 2;
pub const VOID_REASON_CANCELLED: u8 = 3;

/// The most orders one close_orders call gives back, whatever its `max` asks
/// (Solana item 5): a larger `max` is clamped, not refused, and the keeper
/// calls again. 32 OrderEnded events keep the call far inside Solana's
/// 10,000-byte log limit; 128 (two full sides) would not fit.
pub const CLOSE_ORDERS_MAX: u8 = 32;

/* ── accounts ─────────────────────────────────────────────────────────── */

#[account]
#[derive(InitSpace)]
pub struct ThesisConfig {
    pub authority: Pubkey,
    pub pending_authority: Pubkey,
    /// The only key that can void, from 24 hours after the deadline.
    pub override_authority: Pubkey,
    pub pending_override: Pubkey,
    /// Sigma's USDC token account.
    pub treasury: Pubkey,
    pub usdc_mint: Pubkey,
    pub sigma_bps: u16,
    pub author_bps: u16,
    pub creator_bps: u16,
    pub min_seed: u64,
    /// 0 means no cap.
    pub max_seed: u64,
    pub min_trade: u64,
    pub side_cap: u16,
    pub fill_cap: u8,
    pub sells: bool,
    pub paused: bool,
    pub market_count: u64,
    pub bump: u8,
    /// R12: at most `rate_max` placements and cancels per key per market in a
    /// fixed window of `rate_window` seconds.
    pub rate_max: u16,
    pub rate_window: u32,
}

#[account]
#[derive(InitSpace)]
pub struct ThesisMarket {
    pub id: u64,
    pub author: Pubkey,
    pub creator: Pubkey,
    /// Paid the rent for the book; gets it back when the book closes.
    pub rent_payer: Pubkey,
    pub feed_id: [u8; 32],
    /// YES holds when the price is at or above (Gte) or at or below (Lte) the threshold.
    pub comparator: Comparator,
    pub threshold_e18: u128,
    /// The trade's entry, for display only.
    pub entry_e18: u128,
    pub created_at: i64,
    pub closes_at: i64,
    pub resolves_at: i64,
    pub resolved_at: i64,
    pub status: MarketStatus,
    pub winning_side: WinningSide,
    pub void_reason: u8,
    /// The retry rung whose crossing print settles the market.
    pub anchor_index: u8,
    // Copied from config at creation.
    pub rake_bps: u16,
    pub author_bps: u16,
    pub creator_bps: u16,
    pub min_trade: u64,
    pub side_cap: u16,
    pub fill_cap: u8,
    pub sells: bool,
    // The book's market state (R5, R11).
    pub sets: u64,
    pub leg_sigma: u64,
    pub leg_author: u64,
    pub leg_creator: u64,
    pub any_fill: bool,
    pub any_transfer: bool,
    pub next_id: u64,
    // Settlement.
    pub paid_sigma: bool,
    pub paid_author: bool,
    pub paid_creator: bool,
    pub settle_price: i64,
    pub settle_expo: i32,
    pub settle_publish_time: i64,
    pub bump: u8,
    pub book_bump: u8,
    pub vault_bump: u8,
    /// R12, copied from config at creation.
    pub rate_max: u16,
    pub rate_window: u32,
    /// Position accounts made in this market and not yet closed; the market
    /// closes only at 0.
    pub open_positions: u32,
}

#[account]
#[derive(InitSpace)]
pub struct ThesisPosition {
    pub market: Pubkey,
    pub owner: Pubkey,
    /// Free shares: a resting sell holds its own in the book.
    pub yes: u64,
    pub no: u64,
    pub paid_value: u64,
    pub rake_paid: u64,
    pub credit: u64,
    pub bump: u8,
    /// R12: the owner's window in this market, fixed, not sliding: when it
    /// started (the clock, whole seconds) and how many placements and cancels
    /// it has counted. A count of 0: no counted action yet.
    pub window_start: i64,
    pub window_count: u16,
    /// Paid the account's rent; gets it back when the position closes.
    pub rent_payer: Pubkey,
}

/// One settlement source on the allowlist: a Pyth feed thesis markets may be
/// created on. Only the authority writes it (set_thesis_feed).
#[account]
#[derive(InitSpace)]
pub struct ThesisFeed {
    pub feed_id: [u8; 32],
    /// The feed is live: new markets may use it, and its markets take buys.
    /// Disabled, it is halted, at once (the third decision's feed halt): no
    /// new market on it, and every buy on its live markets is FeedHalted;
    /// sells, cancels, the resting orders, the crank and settlement go on.
    pub enabled: bool,
    /// false: the feed trades 24/7; true: session hours. For the app and the
    /// keeper; the program does not read it.
    pub session: bool,
    pub bump: u8,
}

/// The book's fixed part; 2 × side_cap `book::Slot`s follow it in the account.
#[account(zero_copy)]
pub struct ThesisBook {
    pub market: Pubkey,
    pub head: BookHead,
}

impl ThesisBook {
    pub const fn space(side_cap: u16) -> usize {
        8 + size_of::<ThesisBook>() + 2 * side_cap as usize * size_of::<Slot>()
    }
}

/* ── arguments ────────────────────────────────────────────────────────── */

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum OrderKind {
    BuyYes,
    BuyNo,
    SellYes,
    SellNo,
}

impl OrderKind {
    fn engine(self) -> Kind {
        match self {
            OrderKind::BuyYes => Kind::BuyYes,
            OrderKind::BuyNo => Kind::BuyNo,
            OrderKind::SellYes => Kind::SellYes,
            OrderKind::SellNo => Kind::SellNo,
        }
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum OrderTif {
    Gtc,
    Ioc,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum FeeLeg {
    Sigma,
    Author,
    Creator,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ThesisConfigArgs {
    pub authority: Pubkey,
    pub override_authority: Pubkey,
    pub treasury: Pubkey,
    pub usdc_mint: Pubkey,
    pub sigma_bps: u16,
    pub author_bps: u16,
    pub creator_bps: u16,
    pub min_seed: u64,
    pub max_seed: u64,
    pub min_trade: u64,
    pub side_cap: u16,
    pub fill_cap: u8,
    pub sells: bool,
    pub rate_max: u16,
    pub rate_window: u32,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Default)]
pub struct ThesisConfigUpdate {
    pub treasury: Option<Pubkey>,
    pub sigma_bps: Option<u16>,
    pub author_bps: Option<u16>,
    pub creator_bps: Option<u16>,
    pub min_seed: Option<u64>,
    pub max_seed: Option<u64>,
    pub min_trade: Option<u64>,
    pub side_cap: Option<u16>,
    pub fill_cap: Option<u8>,
    pub sells: Option<bool>,
    pub paused: Option<bool>,
    pub rate_max: Option<u16>,
    pub rate_window: Option<u32>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateThesisArgs {
    pub author: Pubkey,
    pub feed_id: [u8; 32],
    pub comparator: Comparator,
    pub threshold_e18: u128,
    pub entry_e18: u128,
    pub window_secs: i64,
    /// The seed asked for, in USDC base units, fee included: the most whole lots
    /// at `seed_price` whose lock fits it are posted.
    pub seed_amount: u64,
    pub seed_price: u8,
}

/* ── the engine's state, in and out ───────────────────────────────────── */

impl From<BookError> for EscrowError {
    fn from(e: BookError) -> EscrowError {
        match e {
            BookError::TradingClosed => EscrowError::TradingClosed,
            BookError::FeedHalted => EscrowError::FeedHalted,
            BookError::RateLimited => EscrowError::RateLimited,
            BookError::PriceOutOfRange => EscrowError::PriceOutOfRange,
            BookError::BadQuantity => EscrowError::BadQuantity,
            BookError::SellsClosed => EscrowError::SellsClosed,
            BookError::BelowMinimum => EscrowError::BelowMinimum,
            BookError::NotEnoughShares => EscrowError::NotEnoughShares,
            BookError::SelfTrade => EscrowError::SelfTrade,
            BookError::NotResting => EscrowError::NotResting,
            BookError::NotOrderOwner => EscrowError::NotOrderOwner,
            BookError::MarketNotOpen => EscrowError::MarketNotOpen,
            BookError::NotCreator => EscrowError::NotCreator,
            BookError::MarketTraded => EscrowError::MarketTraded,
            BookError::SeedOutOfRange => EscrowError::SeedOutOfRange,
            BookError::BadConfig => EscrowError::BadThesisConfig,
            BookError::TradingOpen => EscrowError::TradingOpen,
            BookError::NotSettled => EscrowError::NotResolved,
            BookError::Overflow => EscrowError::MathOverflow,
            BookError::Corrupt => EscrowError::BookCorrupt,
        }
    }
}

fn eng<T>(r: core::result::Result<T, BookError>) -> Result<T> {
    r.map_err(|e| EscrowError::from(e).into())
}

impl ThesisMarket {
    pub fn engine(&self) -> book::Market {
        book::Market {
            author: self.author,
            creator: self.creator,
            rates: book::Rates { rake_bps: self.rake_bps, author_bps: self.author_bps, creator_bps: self.creator_bps },
            min_trade: self.min_trade,
            side_cap: self.side_cap,
            fill_cap: self.fill_cap,
            sells: self.sells,
            status: match (self.status, self.winning_side) {
                (MarketStatus::Open, _) => book::Status::Open,
                (MarketStatus::Resolved, WinningSide::Yes) => book::Status::ResolvedYes,
                (MarketStatus::Resolved, _) => book::Status::ResolvedNo,
                (MarketStatus::Voided, _) => book::Status::Voided,
            },
            sets: self.sets,
            legs: book::Legs { sigma: self.leg_sigma, author: self.leg_author, creator: self.leg_creator },
            any_fill: self.any_fill,
            any_transfer: self.any_transfer,
            next_id: self.next_id,
            // The halt is the feed's switch, not the market's: place_order
            // reads it from the feed's entry for each order.
            halted: false,
            rate_max: self.rate_max,
            rate_window: self.rate_window,
        }
    }

    fn store(&mut self, m: &book::Market) {
        self.sets = m.sets;
        self.leg_sigma = m.legs.sigma;
        self.leg_author = m.legs.author;
        self.leg_creator = m.legs.creator;
        self.any_fill = m.any_fill;
        self.any_transfer = m.any_transfer;
        self.next_id = m.next_id;
    }

    pub fn short(&self) -> bool {
        self.resolves_at - self.created_at <= THESIS_SHORT_WINDOW_SECS
    }

    /// The time whose crossing print settles the market now.
    pub fn anchor(&self) -> Option<i64> {
        rung_offset(self.short(), self.anchor_index).and_then(|o| self.resolves_at.checked_add(o))
    }
}

impl ThesisPosition {
    fn engine(&self) -> book::Position {
        book::Position {
            yes: self.yes,
            no: self.no,
            paid_value: self.paid_value,
            rake_paid: self.rake_paid,
            credit: self.credit,
            window: book::Window { start: self.window_start, count: self.window_count },
        }
    }

    fn store(&mut self, p: &book::Position) {
        self.yes = p.yes;
        self.no = p.no;
        self.paid_value = p.paid_value;
        self.rake_paid = p.rake_paid;
        self.credit = p.credit;
        self.window_start = p.window.start;
        self.window_count = p.window.count;
    }

    /// Nothing left to pay or settle: no shares, no credit, and no fills on
    /// record (a claim empties all five).
    pub fn is_empty(&self) -> bool {
        self.yes == 0 && self.no == 0 && self.paid_value == 0 && self.rake_paid == 0 && self.credit == 0
    }
}

/// Run `f` over the book in `loader`'s account: its fixed part and its slots.
fn with_book<'info, R>(loader: &AccountLoader<'info, ThesisBook>, f: impl FnOnce(&mut book::Book) -> Result<R>) -> Result<R> {
    let ai = loader.to_account_info();
    let mut data = ai.try_borrow_mut_data()?;
    let head_len = size_of::<ThesisBook>();
    require!(data.len() >= 8 + head_len, EscrowError::BookCorrupt);
    let (head, rest) = data[8..].split_at_mut(head_len);
    let tb: &mut ThesisBook = bytemuck::try_from_bytes_mut(head).map_err(|_| error!(EscrowError::BookCorrupt))?;
    let n = 2 * tb.head.side_cap as usize * size_of::<Slot>();
    let bytes = rest.get_mut(..n).ok_or(error!(EscrowError::BookCorrupt))?;
    let slots: &mut [Slot] = bytemuck::try_cast_slice_mut(bytes).map_err(|_| error!(EscrowError::BookCorrupt))?;
    let mut b = eng(book::Book::new(&mut tb.head, slots))?;
    f(&mut b)
}

/// Does `owner` have an order resting in the market's book account `ai`
/// (passed at its address)? A closed book (close_thesis_book has run: no data
/// left) holds none. Read only.
fn rests_in_book(ai: &AccountInfo, owner: &Pubkey) -> Result<bool> {
    if ai.data_is_empty() {
        return Ok(false);
    }
    require!(ai.owner == &crate::ID, EscrowError::BookCorrupt);
    let data = ai.try_borrow_data()?;
    require!(data.get(..8) == Some(ThesisBook::DISCRIMINATOR), EscrowError::BookCorrupt);
    let head_len = size_of::<ThesisBook>();
    let head = data.get(8..8 + head_len).ok_or(error!(EscrowError::BookCorrupt))?;
    let tb: &ThesisBook = bytemuck::try_from_bytes(head).map_err(|_| error!(EscrowError::BookCorrupt))?;
    let n = 2 * tb.head.side_cap as usize * size_of::<Slot>();
    let bytes = data.get(8 + head_len..8 + head_len + n).ok_or(error!(EscrowError::BookCorrupt))?;
    let slots: &[Slot] = bytemuck::try_cast_slice(bytes).map_err(|_| error!(EscrowError::BookCorrupt))?;
    Ok(owner_rests(slots, owner))
}

/// Does any used slot belong to `owner`?
fn owner_rests(slots: &[Slot], owner: &Pubkey) -> bool {
    slots.iter().any(|s| s.kind != 0 && s.owner == *owner)
}

/// A position account: written by this program, for this market and the owner
/// the book says. Anything else is MakerAccountMismatch: for a remaining
/// account, the book has moved since the app read it.
fn load_position(ai: &AccountInfo, market: &Pubkey, owner: &Pubkey) -> Result<ThesisPosition> {
    require!(ai.owner == &crate::ID && ai.is_writable, EscrowError::MakerAccountMismatch);
    let data = ai.try_borrow_data()?;
    let p = ThesisPosition::try_deserialize(&mut &data[..]).map_err(|_| error!(EscrowError::MakerAccountMismatch))?;
    require!(p.market == *market && p.owner == *owner, EscrowError::MakerAccountMismatch);
    Ok(p)
}

fn save_position(ai: &AccountInfo, p: &ThesisPosition) -> Result<()> {
    let mut data = ai.try_borrow_mut_data()?;
    let mut w: &mut [u8] = &mut data;
    p.try_serialize(&mut w)
}

/// Apply `f` to the position in a remaining account, checked as above.
fn update_position(ai: &AccountInfo, market: &Pubkey, owner: &Pubkey, f: impl FnOnce(&mut book::Position) -> core::result::Result<(), BookError>) -> Result<()> {
    let mut p = load_position(ai, market, owner)?;
    let mut e = p.engine();
    eng(f(&mut e))?;
    p.store(&e);
    save_position(ai, &p)
}

/// Book a placement on the other parties' positions: each fill's maker, and the
/// eviction victim when it is not the taker (whose position, `taker_position`,
/// is held in memory and never taken here). They are found among the remaining
/// accounts by the owner each records, in any order. Extras are ignored: an
/// account that is not this program's, not writable, not a position in this
/// market, or a party's to none of this placement; and an account named again
/// (same address, same data) is skipped, so each position is read and written
/// once: its owner's fills in fill order, then its evicted order. If any fill,
/// or another key's eviction, lands on no position, the book has moved since
/// the app read it: MakerAccountMismatch, and the instruction changes nothing.
/// Nothing is allocated, so a full fill_cap leaves the heap as it was.
fn book_parties(rem: &[AccountInfo], market: &Pubkey, taker_position: &Pubkey, taker: &Pubkey, placed: &book::Placed) -> Result<()> {
    let mut landed = 0usize;
    for (j, ai) in rem.iter().enumerate() {
        if ai.key == taker_position || ai.owner != &crate::ID || !ai.is_writable || rem[..j].iter().any(|r| r.key == ai.key) {
            continue;
        }
        let mut acct = {
            // An account the instruction holds borrowed is no position.
            let Ok(data) = ai.try_borrow_data() else { continue };
            let Ok(acct) = ThesisPosition::try_deserialize(&mut &data[..]) else { continue };
            acct
        };
        let who = acct.owner;
        let mut fills = placed.fills.iter().filter(|f| f.maker == who).peekable();
        let evicted = placed.evicted.as_ref().filter(|e| e.owner == who && who != *taker);
        if acct.market != *market || (fills.peek().is_none() && evicted.is_none()) {
            continue;
        }
        let mut p = acct.engine();
        for f in fills {
            eng(p.make(f))?;
            landed += 1;
        }
        if let Some(e) = evicted {
            eng(p.credit_back(e))?;
            landed += 1;
        }
        acct.store(&p);
        save_position(ai, &acct)?;
    }
    let others = placed.fills.len() + usize::from(placed.evicted.as_ref().is_some_and(|e| e.owner != *taker));
    require!(landed == others, EscrowError::MakerAccountMismatch);
    Ok(())
}

/* ── money ────────────────────────────────────────────────────────────── */

fn pull<'info>(
    token_program: &Program<'info, Token>,
    from: &Account<'info, TokenAccount>,
    vault: &Account<'info, TokenAccount>,
    authority: &Signer<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    token::transfer(
        CpiContext::new(
            token_program.to_account_info(),
            SplTransfer { from: from.to_account_info(), to: vault.to_account_info(), authority: authority.to_account_info() },
        ),
        amount,
    )
}

fn push<'info>(
    token_program: &Program<'info, Token>,
    vault: &Account<'info, TokenAccount>,
    to: &Account<'info, TokenAccount>,
    market: &Account<'info, ThesisMarket>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let id = market.id.to_le_bytes();
    let seeds: &[&[u8]] = &[THESIS_MARKET_SEED, &id, &[market.bump]];
    token::transfer(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            SplTransfer { from: vault.to_account_info(), to: to.to_account_info(), authority: market.to_account_info() },
            &[seeds],
        ),
        amount,
    )
}

/// Is `to` (owned by `to_owner`) the payee's associated token account for
/// `mint`, still the payee's? Anyone may send the pays, and anyone can create
/// another token account for any key, so a payee is paid only here.
pub fn is_payee_ata(to: &Pubkey, to_owner: &Pubkey, payee: &Pubkey, mint: &Pubkey) -> bool {
    to_owner == payee && *to == get_associated_token_address(payee, mint)
}

/* ── resolution (THESIS-RESOLUTION-SPEC.md, accepted defaults) ────────── */

/// The retry rungs, in seconds after the deadline: the deadline itself, 30 s
/// (short markets only), 5 min, 15 min, then every hour to 23 h.
pub fn rung_offset(short: bool, index: u8) -> Option<i64> {
    let early: &[i64] = if short { &[0, 30, 300, 900] } else { &[0, 300, 900] };
    let i = index as usize;
    if i < early.len() {
        return Some(early[i]);
    }
    let hours = (i - early.len() + 1) as i64;
    (hours <= 23).then_some(hours * 3_600)
}

/// The first rung strictly after `t`.
pub fn rung_after(short: bool, resolves_at: i64, t: i64) -> Option<u8> {
    (0..=u8::MAX)
        .map_while(|i| rung_offset(short, i).map(|o| (i, resolves_at.saturating_add(o))))
        .find(|&(_, at)| at > t)
        .map(|(i, _)| i)
}

/// A crossing print, read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Evidence {
    pub price: i64,
    pub expo: i32,
    pub publish_time: i64,
    pub usable: bool,
}

/// Checks 2–6 on a parsed print (check 1 is the parse): fully verified, the
/// market's feed, the crossing print for `anchor`, published before the 24-hour
/// mark and not after the clock. A failure is the caller's mistake and reverts.
/// Check 7, usable (price > 0 and conf within 50 bps), is reported, not enforced.
pub fn evidence(update: &pyth::PriceUpdateV2, feed_id: &FeedId, anchor: i64, resolves_at: i64, now: i64) -> Result<Evidence> {
    require!(update.verification_level == VerificationLevel::Full, EscrowError::PartialVerification);
    let msg = &update.price_message;
    require!(msg.feed_id == *feed_id, EscrowError::WrongPythFeed);
    let mark = resolves_at.checked_add(THESIS_OVERRIDE_AFTER_SECS).ok_or(EscrowError::MathOverflow)?;
    require!(
        msg.prev_publish_time < anchor && anchor <= msg.publish_time && msg.publish_time < mark,
        EscrowError::PriceNotPinned
    );
    require!(msg.publish_time <= now, EscrowError::StalePrice);
    let usable = msg.price > 0 && (msg.conf as u128) * BPS_DENOMINATOR / (msg.price as u128) <= MAX_CONF_BPS;
    Ok(Evidence { price: msg.price, expo: msg.exponent, publish_time: msg.publish_time, usable })
}

fn read_evidence(ai: &AccountInfo, feed_id: &FeedId, anchor: i64, resolves_at: i64, now: i64) -> Result<Evidence> {
    let update = {
        let data = ai.try_borrow_data()?;
        pyth::parse_price_update(ai.owner, &data)?
    };
    evidence(&update, feed_id, anchor, resolves_at, now)
}

/// Does YES hold? The price at 18 decimals against the threshold, exactly.
pub fn yes_holds(price: i64, expo: i32, comparator: Comparator, threshold_e18: u128) -> Result<bool> {
    require!(price > 0, EscrowError::PriceUnreliable);
    let p = price as u128;
    let shift = expo.checked_add(18).ok_or(EscrowError::MathOverflow)?;
    let ord = if shift >= 0 {
        let f = 10u128.checked_pow(shift as u32).ok_or(EscrowError::MathOverflow)?;
        p.checked_mul(f).ok_or(EscrowError::MathOverflow)?.cmp(&threshold_e18)
    } else {
        // price × 10^shift against t  ⇔  price against t × 10^−shift.
        let f = 10u128.checked_pow(shift.unsigned_abs()).ok_or(EscrowError::MathOverflow)?;
        match threshold_e18.checked_mul(f) {
            Some(t) => p.cmp(&t),
            None => Ordering::Less,
        }
    };
    Ok(match comparator {
        Comparator::Gte => ord != Ordering::Less,
        Comparator::Lte => ord != Ordering::Greater,
    })
}

/* ── handlers ─────────────────────────────────────────────────────────── */

/// The config's bounds: the rake within the fee cap and above 0 (the leg
/// split divides by it), the caps within their compiled bounds, a seed range
/// of at least 1 unit (max_seed 0 means no cap), min_trade at least the $1
/// compiled floor, and R12's rate_max (1–1,000) and rate_window (1–3,600 s)
/// within theirs. The engine's Market::new checks the same at each create.
fn check_config(c: &ThesisConfig) -> Result<()> {
    let rake = c.sigma_bps as u32 + c.author_bps as u32 + c.creator_bps as u32;
    require!(rake <= MAX_TOTAL_FEE_BPS as u32, EscrowError::FeeTooHigh);
    require!(
        rake > 0
            && (book::SIDE_CAP_MIN..=THESIS_SIDE_CAP_MAX).contains(&c.side_cap)
            && (book::FILL_CAP_MIN..=book::FILL_CAP_MAX).contains(&c.fill_cap)
            && c.min_seed >= 1
            && (c.max_seed == 0 || c.min_seed <= c.max_seed)
            && c.min_trade >= book::MIN_TRADE_FLOOR
            && (book::RATE_MAX_MIN..=book::RATE_MAX_MAX).contains(&c.rate_max)
            && (book::RATE_WINDOW_MIN..=book::RATE_WINDOW_MAX).contains(&c.rate_window),
        EscrowError::BadThesisConfig
    );
    Ok(())
}

fn config_event(c: &ThesisConfig) {
    emit!(ThesisConfigUpdated {
        authority: c.authority,
        override_authority: c.override_authority,
        treasury: c.treasury,
        sigma_bps: c.sigma_bps,
        author_bps: c.author_bps,
        creator_bps: c.creator_bps,
        min_seed: c.min_seed,
        max_seed: c.max_seed,
        min_trade: c.min_trade,
        side_cap: c.side_cap,
        fill_cap: c.fill_cap,
        sells: c.sells,
        paused: c.paused,
        rate_max: c.rate_max,
        rate_window: c.rate_window,
    });
}

pub fn run_init_config(ctx: Context<InitThesisConfig>, a: ThesisConfigArgs) -> Result<()> {
    let c = &mut ctx.accounts.config;
    c.authority = a.authority;
    c.pending_authority = Pubkey::default();
    c.override_authority = a.override_authority;
    c.pending_override = Pubkey::default();
    c.treasury = a.treasury;
    c.usdc_mint = a.usdc_mint;
    c.sigma_bps = a.sigma_bps;
    c.author_bps = a.author_bps;
    c.creator_bps = a.creator_bps;
    c.min_seed = a.min_seed;
    c.max_seed = a.max_seed;
    c.min_trade = a.min_trade;
    c.side_cap = a.side_cap;
    c.fill_cap = a.fill_cap;
    c.sells = a.sells;
    c.paused = false;
    c.market_count = 0;
    c.bump = ctx.bumps.config;
    c.rate_max = a.rate_max;
    c.rate_window = a.rate_window;
    check_config(c)?;
    config_event(c);
    Ok(())
}

/// Changes apply to markets created afterwards: each market copies its own.
pub fn run_update_config(ctx: Context<UpdateThesisConfig>, u: ThesisConfigUpdate) -> Result<()> {
    let c = &mut ctx.accounts.config;
    if let Some(v) = u.treasury {
        c.treasury = v;
    }
    if let Some(v) = u.sigma_bps {
        c.sigma_bps = v;
    }
    if let Some(v) = u.author_bps {
        c.author_bps = v;
    }
    if let Some(v) = u.creator_bps {
        c.creator_bps = v;
    }
    if let Some(v) = u.min_seed {
        c.min_seed = v;
    }
    if let Some(v) = u.max_seed {
        c.max_seed = v;
    }
    if let Some(v) = u.min_trade {
        c.min_trade = v;
    }
    if let Some(v) = u.side_cap {
        c.side_cap = v;
    }
    if let Some(v) = u.fill_cap {
        c.fill_cap = v;
    }
    if let Some(v) = u.sells {
        c.sells = v;
    }
    if let Some(v) = u.paused {
        c.paused = v;
    }
    if let Some(v) = u.rate_max {
        c.rate_max = v;
    }
    if let Some(v) = u.rate_window {
        c.rate_window = v;
    }
    check_config(c)?;
    config_event(c);
    Ok(())
}

pub fn run_propose_authority(ctx: Context<UpdateThesisConfig>, new_authority: Pubkey) -> Result<()> {
    ctx.accounts.config.pending_authority = new_authority;
    Ok(())
}

pub fn run_accept_authority(ctx: Context<AcceptThesisRole>) -> Result<()> {
    let c = &mut ctx.accounts.config;
    require!(c.pending_authority != Pubkey::default(), EscrowError::NotPendingAuthority);
    require_keys_eq!(ctx.accounts.signer.key(), c.pending_authority, EscrowError::NotPendingAuthority);
    c.authority = c.pending_authority;
    c.pending_authority = Pubkey::default();
    config_event(c);
    Ok(())
}

pub fn run_propose_override(ctx: Context<UpdateThesisConfig>, new_override: Pubkey) -> Result<()> {
    ctx.accounts.config.pending_override = new_override;
    Ok(())
}

pub fn run_accept_override(ctx: Context<AcceptThesisRole>) -> Result<()> {
    let c = &mut ctx.accounts.config;
    require!(c.pending_override != Pubkey::default(), EscrowError::NotPendingAuthority);
    require_keys_eq!(ctx.accounts.signer.key(), c.pending_override, EscrowError::NotPendingAuthority);
    c.override_authority = c.pending_override;
    c.pending_override = Pubkey::default();
    config_event(c);
    Ok(())
}

/// The authority puts a Pyth feed on the allowlist, changes its entry, or
/// halts it: disabled, the feed takes no new market and its live markets
/// refuse every buy (FeedHalted), at once; sells, cancels, the crank and
/// settlement go on. The payer pays the entry's rent the first time.
pub fn run_set_feed(ctx: Context<SetThesisFeed>, feed_id: [u8; 32], enabled: bool, session: bool) -> Result<()> {
    require!(feed_id != [0u8; 32], EscrowError::InvalidPriceConfig);
    let f = &mut ctx.accounts.feed;
    f.feed_id = feed_id;
    f.enabled = enabled;
    f.session = session;
    f.bump = ctx.bumps.feed;
    emit!(ThesisFeedSet { feed_id, enabled, session });
    Ok(())
}

/// Is the feed on the allowlist? Its entry, passed at its address, must be
/// this program's ThesisFeed for that feed, enabled. No entry: never allowed.
fn feed_allowed(ai: &AccountInfo, feed_id: &[u8; 32]) -> bool {
    if ai.owner != &crate::ID {
        return false;
    }
    let Ok(data) = ai.try_borrow_data() else { return false };
    matches!(ThesisFeed::try_deserialize(&mut &data[..]), Ok(f) if f.enabled && f.feed_id == *feed_id)
}

/// Open a market and post the seed as order #1: an ordinary BUY_YES owned by
/// the creator, who pays it. Its amount includes the fee: the most whole lots
/// whose lock fits it are posted, and only that lock is pulled. The payer pays
/// every account's rent. The feed must be on the allowlist.
pub fn run_create(ctx: Context<CreateThesisMarket>, a: CreateThesisArgs) -> Result<()> {
    let cfg: ThesisConfig = (**ctx.accounts.config).clone();
    require!(!cfg.paused, EscrowError::Paused);
    // Nobody can sign for the null key, so its 1% leg could never be spent.
    require!(a.author != Pubkey::default(), EscrowError::NullAuthor);
    // Real money settles only on allowlisted sources.
    require!(feed_allowed(&ctx.accounts.feed, &a.feed_id), EscrowError::FeedNotAllowed);
    require!(
        (THESIS_MIN_WINDOW_SECS..=THESIS_MAX_WINDOW_SECS).contains(&a.window_secs),
        EscrowError::InvalidDuration
    );
    require!(a.feed_id != [0u8; 32] && a.threshold_e18 > 0, EscrowError::InvalidPriceConfig);
    let now = Clock::get()?.unix_timestamp;
    let resolves_at = now.checked_add(a.window_secs).ok_or(EscrowError::MathOverflow)?;
    let closes_at = book::closes_at(now, resolves_at).ok_or(EscrowError::InvalidWindow)?;
    let creator = ctx.accounts.creator.key();
    let rates = eng(book::Rates::for_market(cfg.sigma_bps, cfg.author_bps, cfg.creator_bps, a.author == creator))?;
    // The market copies the config's limits, R12's included. The engine
    // checks their compiled bounds again (BadThesisConfig).
    let mut m = eng(book::Market::new(
        a.author,
        creator,
        rates,
        cfg.min_trade,
        cfg.side_cap,
        cfg.fill_cap,
        cfg.sells,
        cfg.rate_max,
        cfg.rate_window,
    ))?;
    let seeded = eng(book::seed_size(a.seed_amount, a.seed_price, cfg.min_seed, cfg.max_seed, rates))?;

    let market_key = ctx.accounts.market.key();
    {
        let mut tb = ctx.accounts.book.load_init()?;
        tb.market = market_key;
        tb.head.side_cap = cfg.side_cap;
    }
    with_book(&ctx.accounts.book, |b| eng(book::open(&mut m, b, seeded, a.seed_price)))?;
    pull(&ctx.accounts.token_program, &ctx.accounts.creator_token, &ctx.accounts.vault, &ctx.accounts.creator, seeded.pulled)?;

    let mk = &mut ctx.accounts.market;
    mk.id = cfg.market_count;
    mk.author = a.author;
    mk.creator = creator;
    mk.rent_payer = ctx.accounts.payer.key();
    mk.feed_id = a.feed_id;
    mk.comparator = a.comparator;
    mk.threshold_e18 = a.threshold_e18;
    mk.entry_e18 = a.entry_e18;
    mk.created_at = now;
    mk.closes_at = closes_at;
    mk.resolves_at = resolves_at;
    mk.resolved_at = 0;
    mk.status = MarketStatus::Open;
    mk.winning_side = WinningSide::None;
    mk.void_reason = 0;
    mk.anchor_index = 0;
    mk.rake_bps = rates.rake_bps;
    mk.author_bps = rates.author_bps;
    mk.creator_bps = rates.creator_bps;
    mk.min_trade = cfg.min_trade;
    mk.side_cap = cfg.side_cap;
    mk.fill_cap = cfg.fill_cap;
    mk.sells = cfg.sells;
    mk.store(&m);
    mk.paid_sigma = false;
    mk.paid_author = false;
    mk.paid_creator = false;
    mk.bump = ctx.bumps.market;
    mk.book_bump = ctx.bumps.book;
    mk.vault_bump = ctx.bumps.vault;
    mk.rate_max = cfg.rate_max;
    mk.rate_window = cfg.rate_window;
    // The creator's position, made below.
    mk.open_positions = 1;

    // The seed is not a counted action (R12): the creator's window starts
    // with its first placement or cancel.
    let p = &mut ctx.accounts.creator_position;
    p.market = market_key;
    p.owner = creator;
    p.bump = ctx.bumps.creator_position;
    p.rent_payer = ctx.accounts.payer.key();

    let c = &mut ctx.accounts.config;
    c.market_count = c.market_count.checked_add(1).ok_or(EscrowError::MathOverflow)?;

    emit!(ThesisMarketCreated {
        market: market_key,
        id: cfg.market_count,
        author: a.author,
        creator,
        feed_id: a.feed_id,
        comparator: a.comparator,
        threshold_e18: a.threshold_e18,
        entry_e18: a.entry_e18,
        created_at: now,
        closes_at,
        resolves_at,
        seed_qty: seeded.qty,
        seed_price: a.seed_price,
        seed_pulled: seeded.pulled,
    });
    Ok(())
}

/// R3–R7 and R12. The feed's entry says whether the market's feed is halted
/// (R3.2: every buy FeedHalted). R12 counts the placement on the owner's
/// position, at the clock's unix_timestamp. Remaining accounts: the positions
/// of the fills' makers and of any eviction victim, found by owner
/// (`book_parties`): in any order, extras ignored, one account per owner
/// however many of its orders fill.
pub fn run_place_order<'info>(
    ctx: Context<'_, '_, 'info, 'info, PlaceOrder<'info>>,
    kind: OrderKind,
    price: u8,
    qty: u64,
    tif: OrderTif,
) -> Result<()> {
    require!(!ctx.accounts.config.paused, EscrowError::Paused);
    let now = Clock::get()?.unix_timestamp;
    let market_key = ctx.accounts.market.key();
    let owner = ctx.accounts.owner.key();
    let before_close = now < ctx.accounts.market.closes_at;
    let mut m = ctx.accounts.market.engine();
    m.halted = !ctx.accounts.feed.enabled;
    if ctx.accounts.position.owner == Pubkey::default() {
        // Made by this call: its payer gets the rent back when it closes.
        let p = &mut ctx.accounts.position;
        p.market = market_key;
        p.owner = owner;
        p.bump = ctx.bumps.position;
        p.rent_payer = ctx.accounts.payer.key();
        let mk = &mut ctx.accounts.market;
        mk.open_positions = mk.open_positions.checked_add(1).ok_or(EscrowError::MathOverflow)?;
    }
    let mut taker = ctx.accounts.position.engine();
    let position_key = ctx.accounts.position.key();
    let order = NewOrder {
        kind: kind.engine(),
        price,
        qty,
        tif: if tif == OrderTif::Ioc { Tif::Ioc } else { Tif::Gtc },
    };
    let rem = ctx.remaining_accounts;

    let placed = with_book(&ctx.accounts.book, |b| {
        // R3, then R4 and R6: SelfTrade is decided here, before any account.
        let plan = eng(book::plan(&m, b, owner, &taker, order, before_close, now))?;
        eng(book::apply(&mut m, b, &plan))
    })?;

    eng(taker.take(order.kind, &placed))?;
    if let Some(e) = placed.evicted.as_ref().filter(|e| e.owner == owner) {
        // A key evicting its own older order: the taker's position is in memory.
        eng(taker.credit_back(e))?;
    }
    // The makers' and any other victim's positions, found by owner. One
    // missing fails the whole instruction, so the book above is not changed.
    book_parties(rem, &market_key, &position_key, &owner, &placed)?;
    ctx.accounts.position.store(&taker);
    ctx.accounts.market.store(&m);

    pull(&ctx.accounts.token_program, &ctx.accounts.owner_token, &ctx.accounts.vault, &ctx.accounts.owner, placed.pulled)?;
    push(&ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.owner_token, &ctx.accounts.market, placed.proceeds)?;

    // Within Solana's 10,000-byte log limit at fill_cap 32 with an eviction
    // (Solana item 5): OrderPlaced first; then one Filled per fill, naming the
    // maker and its left after the fill, never the taker again (a maker it
    // empties ended filled and gets no OrderEnded); last, the victim's
    // OrderEnded.
    emit!(OrderPlaced {
        market: market_key,
        id: placed.id,
        owner,
        kind: order.kind.code() - 1,
        price,
        qty,
        ioc: tif == OrderTif::Ioc,
        pulled: placed.pulled,
        proceeds: placed.proceeds,
        rested: placed.rested,
        lock: placed.lock,
        outcome: placed.outcome as u8,
        fills: placed.fills.len() as u8,
    });
    for f in &placed.fills {
        emit!(Filled {
            market: market_key,
            maker_id: f.maker_id,
            maker: f.maker,
            fill_type: f.fill_type as u8,
            x: f.x,
            qty: f.qty,
            maker_left: f.maker_left,
            maker_value: f.maker_value,
            maker_rake: f.maker_rake,
            taker_value: f.taker_value,
            taker_rake: f.taker_rake,
        });
    }
    if let Some(e) = &placed.evicted {
        emit!(OrderEnded { market: market_key, id: e.id, owner: e.owner, reason: book::EndReason::Evicted as u8, left: e.left, lock: e.lock });
    }
    Ok(())
}

/// R8: the owner cancels a resting order, halted feed or not. A buy's lock is
/// paid back now; a sell's shares come back to the position. R8's refusals
/// come in order, for every key: TradingClosed, NotResting and NotOrderOwner
/// from the book, then RateLimited from the owner's R12 window. The position
/// is read only once the book has found the caller's order, so a key with no
/// position gets the book's refusals. An accepted cancel counts (R12), as
/// `book::cancel` does.
pub fn run_cancel_order(ctx: Context<CancelOrder>, id: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let before_close = now < ctx.accounts.market.closes_at;
    let m = ctx.accounts.market.engine();
    let owner = ctx.accounts.owner.key();
    let market_key = ctx.accounts.market.key();
    let ai = ctx.accounts.position.to_account_info();
    let (r, pay) = with_book(&ctx.accounts.book, |b| {
        let i = eng(book::cancel_target(&m, b, owner, id, before_close))?;
        // Only the order's owner gets here, and its position exists.
        let mut pos = load_position(&ai, &market_key, &owner)?;
        let mut p = pos.engine();
        let window = eng(book::rate_next(&m, &p, now))?;
        let r = eng(b.unlink(i))?;
        let pay = eng(p.cancelled(&r))?;
        p.counted(window);
        pos.store(&p);
        save_position(&ai, &pos)?;
        Ok((r, pay))
    })?;
    push(&ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.owner_token, &ctx.accounts.market, pay)?;
    emit!(OrderEnded {
        market: ctx.accounts.market.key(),
        id: r.id,
        owner: r.owner,
        reason: book::EndReason::Cancelled as u8,
        left: r.left,
        lock: r.lock,
    });
    Ok(())
}

/// R8: the creator cancels the market before any fill. It ends voided (reason
/// 3); the close crank gives its orders back, the seed included.
pub fn run_cancel_market(ctx: Context<CancelThesisMarket>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let mk = &mut ctx.accounts.market;
    let mut m = mk.engine();
    eng(book::cancel_market(&mut m, ctx.accounts.creator.key()))?;
    mk.status = MarketStatus::Voided;
    mk.void_reason = VOID_REASON_CANCELLED;
    mk.resolved_at = now;
    emit!(ThesisVoided { market: mk.key(), reason: VOID_REASON_CANCELLED, voided_at: now });
    Ok(())
}

/// R9: the permissionless close crank, from closes_at (or once the market is
/// no longer open). Gives back up to `max` orders, and never more than
/// CLOSE_ORDERS_MAX a call: the bids first, best level first, oldest first;
/// then the asks. Remaining accounts: each order's owner's position, in that
/// order.
pub fn run_close_orders<'info>(ctx: Context<'_, '_, 'info, 'info, CloseOrders<'info>>, max: u8) -> Result<()> {
    let max = max.min(CLOSE_ORDERS_MAX);
    let now = Clock::get()?.unix_timestamp;
    let before_close = now < ctx.accounts.market.closes_at;
    let m = ctx.accounts.market.engine();
    require!(!m.trading(before_close), EscrowError::TradingOpen);
    let market_key = ctx.accounts.market.key();
    let rem = ctx.remaining_accounts;
    let back = with_book(&ctx.accounts.book, |b| {
        let mut out = Vec::with_capacity(max as usize);
        while out.len() < max as usize {
            match eng(book::close_next(&m, b, before_close))? {
                Some(r) => out.push(r),
                None => break,
            }
        }
        Ok(out)
    })?;
    require!(rem.len() >= back.len(), EscrowError::MakerAccountMismatch);
    for (k, r) in back.iter().enumerate() {
        update_position(&rem[k], &market_key, &r.owner, |p| p.credit_back(r))?;
        emit!(OrderEnded { market: market_key, id: r.id, owner: r.owner, reason: book::EndReason::Closed as u8, left: r.left, lock: r.lock });
    }
    Ok(())
}

/// Permissionless from resolves_at: settle on the usable crossing print for the
/// current anchor. An unusable one reverts; show it to advance_thesis_anchor.
pub fn run_resolve(ctx: Context<ResolveThesis>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let mk = &mut ctx.accounts.market;
    require!(mk.status == MarketStatus::Open, EscrowError::AlreadyResolved);
    require!(now >= mk.resolves_at, EscrowError::NotResolvable);
    let anchor = mk.anchor().ok_or(EscrowError::NoRungLeft)?;
    let ev = read_evidence(&ctx.accounts.price_update, &mk.feed_id, anchor, mk.resolves_at, now)?;
    require!(ev.usable, EscrowError::PriceUnreliable);
    let yes = yes_holds(ev.price, ev.expo, mk.comparator, mk.threshold_e18)?;
    let mut m = mk.engine();
    eng(book::resolve(&mut m, yes))?;
    mk.status = MarketStatus::Resolved;
    mk.winning_side = if yes { WinningSide::Yes } else { WinningSide::No };
    mk.resolved_at = now;
    mk.settle_price = ev.price;
    mk.settle_expo = ev.expo;
    mk.settle_publish_time = ev.publish_time;
    emit!(ThesisResolved {
        market: mk.key(),
        winning_side: mk.winning_side,
        price: ev.price,
        expo: ev.expo,
        publish_time: ev.publish_time,
        anchor_index: mk.anchor_index,
        resolved_at: now,
    });
    Ok(())
}

/// Permissionless: an unusable crossing print for the current anchor moves the
/// anchor to the first rung strictly after that print.
pub fn run_advance_anchor(ctx: Context<ResolveThesis>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let mk = &mut ctx.accounts.market;
    require!(mk.status == MarketStatus::Open, EscrowError::AlreadyResolved);
    require!(now >= mk.resolves_at, EscrowError::NotResolvable);
    let anchor = mk.anchor().ok_or(EscrowError::NoRungLeft)?;
    let ev = read_evidence(&ctx.accounts.price_update, &mk.feed_id, anchor, mk.resolves_at, now)?;
    require!(!ev.usable, EscrowError::PriceUsable);
    let next = rung_after(mk.short(), mk.resolves_at, ev.publish_time).ok_or(EscrowError::NoRungLeft)?;
    mk.anchor_index = next;
    emit!(AnchorAdvanced {
        market: mk.key(),
        anchor_index: next,
        anchor: mk.anchor().ok_or(EscrowError::NoRungLeft)?,
        unusable_publish_time: ev.publish_time,
    });
    Ok(())
}

/// The override key only, from 24 hours after the deadline, on an open market.
/// It names no side and moves no funds: refunds follow R10, and the legs are
/// paid as on a resolution.
pub fn run_admin_void(ctx: Context<AdminVoidThesis>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let mk = &mut ctx.accounts.market;
    require!(mk.status == MarketStatus::Open, EscrowError::AlreadyResolved);
    let from = mk.resolves_at.checked_add(THESIS_OVERRIDE_AFTER_SECS).ok_or(EscrowError::MathOverflow)?;
    require!(now >= from, EscrowError::VoidTooEarly);
    mk.status = MarketStatus::Voided;
    mk.void_reason = VOID_REASON_OVERRIDE;
    mk.resolved_at = now;
    emit!(ThesisVoided { market: mk.key(), reason: VOID_REASON_OVERRIDE, voided_at: now });
    Ok(())
}

/// Any time, by anyone: pays a position's credit to its owner's associated
/// USDC account.
pub fn run_withdraw_credit(ctx: Context<PayPosition>) -> Result<()> {
    let amount = std::mem::take(&mut ctx.accounts.position.credit);
    push(&ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.to, &ctx.accounts.market, amount)?;
    emit!(ThesisPaid { market: ctx.accounts.market.key(), owner: ctx.accounts.position.owner, kind: 0, amount });
    Ok(())
}

/// After settlement, by anyone: R10's payout to the owner's associated USDC
/// account, credit included, and the position empties. Resolved: a unit per
/// winning share. Voided: its fills' value (paid_value) while no share has
/// changed hands, else 50¢ a share; never the rake, which is always collected
/// (third decision). Whatever the crank gives back later is paid by a second
/// call.
pub fn run_claim(ctx: Context<PayPosition>) -> Result<()> {
    let mk = &ctx.accounts.market;
    require!(mk.status != MarketStatus::Open, EscrowError::NotResolved);
    let amount = eng(book::payout(&mk.engine(), &ctx.accounts.position.engine()))?;
    ctx.accounts.position.store(&book::Position::default());
    push(&ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.to, &ctx.accounts.market, amount)?;
    let kind = if ctx.accounts.market.status == MarketStatus::Resolved { 1 } else { 2 };
    emit!(ThesisPaid { market: ctx.accounts.market.key(), owner: ctx.accounts.position.owner, kind, amount });
    Ok(())
}

/// After settlement, by anyone: pays one held leg to its payee, once: Sigma's
/// to the treasury, the author's and the creator's to their associated USDC
/// accounts. A void pays them as a resolution does: the rake is always
/// collected (R10, third decision). Each leg goes on its own, so a payee that
/// cannot receive holds up no other leg.
pub fn run_distribute_fee(ctx: Context<DistributeThesisFee>, leg: FeeLeg) -> Result<()> {
    let mk = &mut ctx.accounts.market;
    require!(mk.status != MarketStatus::Open, EscrowError::NotResolved);
    let to = &ctx.accounts.to;
    let mint = ctx.accounts.vault.mint;
    let (amount, payee_ok, paid) = match leg {
        FeeLeg::Sigma => (mk.leg_sigma, to.key() == ctx.accounts.config.treasury, &mut mk.paid_sigma),
        FeeLeg::Author => (mk.leg_author, is_payee_ata(&to.key(), &to.owner, &mk.author, &mint), &mut mk.paid_author),
        FeeLeg::Creator => (mk.leg_creator, is_payee_ata(&to.key(), &to.owner, &mk.creator, &mint), &mut mk.paid_creator),
    };
    require!(payee_ok, EscrowError::WrongFeeRecipient);
    require!(!*paid, EscrowError::LegAlreadyPaid);
    *paid = true;
    push(&ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.to, &ctx.accounts.market, amount)?;
    emit!(ThesisFeePaid { market: ctx.accounts.market.key(), leg: leg as u8, to: ctx.accounts.to.key(), amount });
    Ok(())
}

/// By anyone, once the market is settled and the crank has emptied the book:
/// the book's rent goes back to whoever paid it.
pub fn run_close_book(ctx: Context<CloseThesisBook>) -> Result<()> {
    require!(ctx.accounts.market.status != MarketStatus::Open, EscrowError::NotResolved);
    let empty = with_book(&ctx.accounts.book, |b| Ok(b.count(book::Side::Bid) == 0 && b.count(book::Side::Ask) == 0))?;
    require!(empty, EscrowError::BookNotEmpty);
    Ok(())
}

/// By anyone, once the market is settled: closes a position that R10 owes
/// nothing (`position_owes_nothing`) and whose owner has no order resting, so
/// nothing can come to it again. Its rent goes back to whoever paid it. A
/// position holding only shares its ending pays nothing for (losing shares,
/// and no credit) closes as it is: no claim, no transfer and no token account
/// (Solana item 9, second round). A position owed anything is claimed first.
pub fn run_close_position(ctx: Context<CloseThesisPosition>) -> Result<()> {
    let p = &ctx.accounts.position;
    position_owes_nothing(&ctx.accounts.market, p)?;
    // The crank gives a resting order back to its owner's position.
    require!(!rests_in_book(&ctx.accounts.book, &p.owner)?, EscrowError::BookNotEmpty);
    let mk = &mut ctx.accounts.market;
    mk.open_positions = mk.open_positions.checked_sub(1).ok_or(EscrowError::MathOverflow)?;
    Ok(())
}

/// close_thesis_position's first two checks, in order: the market settled
/// (NotResolved); then the position empty (a claim empties it), or owed 0 by
/// R10 for this market's ending, by `book::payout`, the figure a claim pays
/// (PositionNotEmpty otherwise). Owed nothing, with no credit on any ending:
/// on a resolution, no winning share; on a void after a transfer, no share;
/// on a refund-mode void, no buy filled.
fn position_owes_nothing(mk: &ThesisMarket, p: &ThesisPosition) -> Result<()> {
    require!(mk.status != MarketStatus::Open, EscrowError::NotResolved);
    let owed = if p.is_empty() { 0 } else { eng(book::payout(&mk.engine(), &p.engine()))? };
    require!(owed == 0, EscrowError::PositionNotEmpty);
    Ok(())
}

/// close_thesis_market's checks, in order: the market settled; its book
/// closed (no order rests, so no lock is owed); every position closed (none
/// holds shares or credit); and every leg with something in it paid. Then the
/// vault owes nobody anything.
fn check_market_closable(mk: &ThesisMarket, book_closed: bool) -> Result<()> {
    require!(mk.status != MarketStatus::Open, EscrowError::NotResolved);
    require!(book_closed, EscrowError::BookOpen);
    require!(mk.open_positions == 0, EscrowError::PositionsOpen);
    let owed = |amount: u64, paid: bool| amount > 0 && !paid;
    require!(
        !(owed(mk.leg_sigma, mk.paid_sigma) || owed(mk.leg_author, mk.paid_author) || owed(mk.leg_creator, mk.paid_creator)),
        EscrowError::LegUnpaid
    );
    Ok(())
}

/// By anyone, once a settled market owes nothing (`check_market_closable`).
/// Whatever its vault still holds was sent there directly and is owed to
/// nobody: it goes to Sigma's treasury, as OP's sweepExcess sends a stray
/// transfer. Then the vault and the market close, and their rent goes back to
/// the market's rent payer.
pub fn run_close_market(ctx: Context<CloseThesisMarket>) -> Result<()> {
    check_market_closable(&ctx.accounts.market, ctx.accounts.book.data_is_empty())?;
    let swept = ctx.accounts.vault.amount;
    push(&ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.treasury, &ctx.accounts.market, swept)?;
    let mk = &ctx.accounts.market;
    let id = mk.id.to_le_bytes();
    let seeds: &[&[u8]] = &[THESIS_MARKET_SEED, &id, &[mk.bump]];
    token::close_account(CpiContext::new_with_signer(
        ctx.accounts.token_program.to_account_info(),
        token::CloseAccount {
            account: ctx.accounts.vault.to_account_info(),
            destination: ctx.accounts.rent_payer.to_account_info(),
            authority: mk.to_account_info(),
        },
        &[seeds],
    ))?;
    emit!(ThesisMarketClosed { market: mk.key(), treasury: ctx.accounts.treasury.key(), swept });
    // The market's own account closes on the way out (close = rent_payer).
    Ok(())
}

/* ── account contexts ─────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct InitThesisConfig<'info> {
    #[account(init, payer = payer, space = 8 + ThesisConfig::INIT_SPACE, seeds = [THESIS_CONFIG_SEED], bump)]
    pub config: Box<Account<'info, ThesisConfig>>,
    #[account(mut)]
    pub payer: Signer<'info>,
    /// Only the upgrade authority may claim the config, as for `initialize_config`.
    #[account(
        seeds = [crate::ID.as_ref()],
        seeds::program = anchor_lang::solana_program::bpf_loader_upgradeable::ID,
        bump,
        constraint = program_data.upgrade_authority_address == Some(payer.key()) @ EscrowError::Unauthorized,
    )]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateThesisConfig<'info> {
    #[account(mut, seeds = [THESIS_CONFIG_SEED], bump = config.bump, has_one = authority @ EscrowError::Unauthorized)]
    pub config: Box<Account<'info, ThesisConfig>>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct AcceptThesisRole<'info> {
    #[account(mut, seeds = [THESIS_CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ThesisConfig>>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(feed_id: [u8; 32])]
pub struct SetThesisFeed<'info> {
    #[account(seeds = [THESIS_CONFIG_SEED], bump = config.bump, has_one = authority @ EscrowError::Unauthorized)]
    pub config: Box<Account<'info, ThesisConfig>>,
    pub authority: Signer<'info>,
    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + ThesisFeed::INIT_SPACE,
        seeds = [THESIS_FEED_SEED, feed_id.as_ref()],
        bump
    )]
    pub feed: Box<Account<'info, ThesisFeed>>,
    /// Pays the entry's rent the first time.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(args: CreateThesisArgs)]
pub struct CreateThesisMarket<'info> {
    #[account(mut, seeds = [THESIS_CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ThesisConfig>>,
    #[account(
        init,
        payer = payer,
        space = 8 + ThesisMarket::INIT_SPACE,
        seeds = [THESIS_MARKET_SEED, &config.market_count.to_le_bytes()],
        bump
    )]
    pub market: Box<Account<'info, ThesisMarket>>,
    #[account(init, payer = payer, space = ThesisBook::space(config.side_cap), seeds = [THESIS_BOOK_SEED, market.key().as_ref()], bump)]
    pub book: AccountLoader<'info, ThesisBook>,
    #[account(
        init,
        payer = payer,
        seeds = [THESIS_VAULT_SEED, market.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = market
    )]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(
        init,
        payer = payer,
        space = 8 + ThesisPosition::INIT_SPACE,
        seeds = [THESIS_POSITION_SEED, market.key().as_ref(), creator.key().as_ref()],
        bump
    )]
    pub creator_position: Box<Account<'info, ThesisPosition>>,
    /// Opens the market and pays the seed.
    pub creator: Signer<'info>,
    /// Pays the rent.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        constraint = creator_token.owner == creator.key() @ EscrowError::WrongTokenAccounts,
        constraint = creator_token.mint == config.usdc_mint @ EscrowError::InvalidMint,
    )]
    pub creator_token: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint @ EscrowError::InvalidMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    /// CHECK: read in the handler.
    /// The feed's allowlist entry, ["thesis_feed", feed_id] (set_thesis_feed).
    /// A missing or disabled entry is FeedNotAllowed.
    #[account(seeds = [THESIS_FEED_SEED, args.feed_id.as_ref()], bump)]
    pub feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct PlaceOrder<'info> {
    #[account(seeds = [THESIS_CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ThesisConfig>>,
    #[account(mut, seeds = [THESIS_MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, ThesisMarket>>,
    #[account(mut, seeds = [THESIS_BOOK_SEED, market.key().as_ref()], bump = market.book_bump)]
    pub book: AccountLoader<'info, ThesisBook>,
    #[account(mut, seeds = [THESIS_VAULT_SEED, market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + ThesisPosition::INIT_SPACE,
        seeds = [THESIS_POSITION_SEED, market.key().as_ref(), owner.key().as_ref()],
        bump
    )]
    pub position: Box<Account<'info, ThesisPosition>>,
    pub owner: Signer<'info>,
    /// Pays the position's rent the first time.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        constraint = owner_token.owner == owner.key() @ EscrowError::WrongTokenAccounts,
        constraint = owner_token.mint == vault.mint @ EscrowError::InvalidMint,
    )]
    pub owner_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    /// The market's feed entry, ["thesis_feed", market.feed_id]: disabled, the
    /// feed is halted and every buy is FeedHalted (R3.2); sells go on.
    #[account(seeds = [THESIS_FEED_SEED, market.feed_id.as_ref()], bump = feed.bump)]
    pub feed: Box<Account<'info, ThesisFeed>>,
}

#[derive(Accounts)]
pub struct CancelOrder<'info> {
    #[account(seeds = [THESIS_MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, ThesisMarket>>,
    #[account(mut, seeds = [THESIS_BOOK_SEED, market.key().as_ref()], bump = market.book_bump)]
    pub book: AccountLoader<'info, ThesisBook>,
    #[account(mut, seeds = [THESIS_VAULT_SEED, market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    /// CHECK: read in the handler, once the book has found the caller's order.
    /// The owner's position, read only after the book has found the caller's
    /// order, so R8's book refusals come first for every key, one with no
    /// position included; then R12's count, from this account. An order's
    /// owner always has one: create and place_order make it, and
    /// close_thesis_position closes it only once its owner rests no order.
    #[account(mut, seeds = [THESIS_POSITION_SEED, market.key().as_ref(), owner.key().as_ref()], bump)]
    pub position: UncheckedAccount<'info>,
    pub owner: Signer<'info>,
    #[account(
        mut,
        constraint = owner_token.owner == owner.key() @ EscrowError::WrongTokenAccounts,
        constraint = owner_token.mint == vault.mint @ EscrowError::InvalidMint,
    )]
    pub owner_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CancelThesisMarket<'info> {
    #[account(mut, seeds = [THESIS_MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, ThesisMarket>>,
    pub creator: Signer<'info>,
}

#[derive(Accounts)]
pub struct CloseOrders<'info> {
    #[account(seeds = [THESIS_MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, ThesisMarket>>,
    #[account(mut, seeds = [THESIS_BOOK_SEED, market.key().as_ref()], bump = market.book_bump)]
    pub book: AccountLoader<'info, ThesisBook>,
}

#[derive(Accounts)]
pub struct ResolveThesis<'info> {
    #[account(mut, seeds = [THESIS_MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, ThesisMarket>>,
    /// CHECK: a Pyth receiver PriceUpdateV2. Owner, discriminator, layout,
    /// verification, feed and the anchor pin are checked in the handler.
    pub price_update: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct AdminVoidThesis<'info> {
    #[account(seeds = [THESIS_CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ThesisConfig>>,
    #[account(mut, seeds = [THESIS_MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, ThesisMarket>>,
    #[account(address = config.override_authority @ EscrowError::Unauthorized)]
    pub override_authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct PayPosition<'info> {
    #[account(seeds = [THESIS_MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, ThesisMarket>>,
    #[account(mut, seeds = [THESIS_VAULT_SEED, market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        seeds = [THESIS_POSITION_SEED, market.key().as_ref(), position.owner.as_ref()],
        bump = position.bump,
        has_one = market,
    )]
    pub position: Box<Account<'info, ThesisPosition>>,
    /// The owner's associated USDC account, and no other: anyone may send these
    /// pays, so where the owner's money lands is not the sender's to choose.
    #[account(
        mut,
        constraint = to.mint == vault.mint @ EscrowError::InvalidMint,
        constraint = is_payee_ata(&to.key(), &to.owner, &position.owner, &vault.mint) @ EscrowError::WrongTokenAccounts,
    )]
    pub to: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct DistributeThesisFee<'info> {
    #[account(seeds = [THESIS_CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ThesisConfig>>,
    #[account(mut, seeds = [THESIS_MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, ThesisMarket>>,
    #[account(mut, seeds = [THESIS_VAULT_SEED, market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    /// Sigma's leg: config.treasury. The author's and the creator's: their
    /// associated USDC account, and no other (checked in the handler).
    #[account(mut, constraint = to.mint == vault.mint @ EscrowError::InvalidMint)]
    pub to: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CloseThesisBook<'info> {
    #[account(seeds = [THESIS_MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, ThesisMarket>>,
    #[account(mut, seeds = [THESIS_BOOK_SEED, market.key().as_ref()], bump = market.book_bump, close = rent_payer)]
    pub book: AccountLoader<'info, ThesisBook>,
    /// CHECK: receives the book's rent; must be the market's recorded payer.
    #[account(mut, address = market.rent_payer @ EscrowError::Unauthorized)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseThesisPosition<'info> {
    #[account(mut, seeds = [THESIS_MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, ThesisMarket>>,
    /// CHECK: read in the handler.
    /// The market's book, ["thesis_book", market]: the position's owner must
    /// rest no order in it. Once close_thesis_book has run it holds no data,
    /// and no order.
    #[account(seeds = [THESIS_BOOK_SEED, market.key().as_ref()], bump = market.book_bump)]
    pub book: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [THESIS_POSITION_SEED, market.key().as_ref(), position.owner.as_ref()],
        bump = position.bump,
        has_one = market,
        close = rent_payer,
    )]
    pub position: Box<Account<'info, ThesisPosition>>,
    /// CHECK: only receives lamports, at the address checked here.
    /// Receives the position's rent: its recorded payer, and no other.
    #[account(mut, address = position.rent_payer @ EscrowError::Unauthorized)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseThesisMarket<'info> {
    #[account(seeds = [THESIS_CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ThesisConfig>>,
    #[account(mut, seeds = [THESIS_MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump, close = rent_payer)]
    pub market: Box<Account<'info, ThesisMarket>>,
    /// CHECK: read in the handler.
    /// The market's book, ["thesis_book", market]: it must be closed already
    /// (close_thesis_book), so it holds no data.
    #[account(seeds = [THESIS_BOOK_SEED, market.key().as_ref()], bump = market.book_bump)]
    pub book: UncheckedAccount<'info>,
    #[account(mut, seeds = [THESIS_VAULT_SEED, market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    /// Sigma's USDC account, config.treasury: whatever the vault still holds
    /// goes here.
    #[account(
        mut,
        address = config.treasury @ EscrowError::WrongFeeRecipient,
        constraint = treasury.mint == vault.mint @ EscrowError::InvalidMint,
    )]
    pub treasury: Box<Account<'info, TokenAccount>>,
    /// CHECK: only receives lamports, at the address checked here.
    /// Receives the vault's and the market's rent: the market's recorded
    /// payer, and no other.
    #[account(mut, address = market.rent_payer @ EscrowError::Unauthorized)]
    pub rent_payer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pyth::{PriceFeedMessage, PriceUpdateV2};
    use bytemuck::Zeroable;

    #[test]
    fn the_book_fits_one_allocation() {
        assert_eq!(size_of::<ThesisBook>(), 840);
        assert_eq!(size_of::<Slot>(), 72);
        assert_eq!(ThesisBook::space(64), 10_064);
        assert!(ThesisBook::space(65) <= MAX_CREATED_ACCOUNT_BYTES);
        assert!(ThesisBook::space(66) > MAX_CREATED_ACCOUNT_BYTES);
    }

    #[test]
    fn the_retry_ladder() {
        let short: Vec<i64> = (0..30).filter_map(|i| rung_offset(true, i)).collect();
        let std: Vec<i64> = (0..30).filter_map(|i| rung_offset(false, i)).collect();
        assert_eq!(&short[..6], &[0, 30, 300, 900, 3_600, 7_200]);
        assert_eq!(&std[..5], &[0, 300, 900, 3_600, 7_200]);
        assert_eq!((short.len(), *short.last().unwrap()), (27, 82_800));
        assert_eq!((std.len(), *std.last().unwrap()), (26, 82_800));
        let r = 1_000_000;
        // The first rung strictly after an unusable print.
        assert_eq!(rung_after(false, r, r), Some(1));
        assert_eq!(rung_after(false, r, r + 299), Some(1));
        assert_eq!(rung_after(false, r, r + 300), Some(2));
        assert_eq!(rung_after(true, r, r + 5), Some(1));
        assert_eq!(rung_after(true, r, r + 82_799), Some(26));
        assert_eq!(rung_after(true, r, r + 82_800), None);
    }

    fn update(price: i64, conf: u64, prev: i64, publish: i64, full: bool) -> PriceUpdateV2 {
        PriceUpdateV2 {
            write_authority: Pubkey::default(),
            verification_level: if full { VerificationLevel::Full } else { VerificationLevel::Partial { num_signatures: 5 } },
            price_message: PriceFeedMessage {
                feed_id: [7; 32],
                price,
                conf,
                exponent: -8,
                publish_time: publish,
                prev_publish_time: prev,
                ema_price: price,
                ema_conf: conf,
            },
            posted_slot: 1,
        }
    }

    fn code(r: Result<Evidence>) -> u32 {
        match r.unwrap_err() {
            anchor_lang::error::Error::AnchorError(e) => e.error_code_number,
            e => panic!("{e:?}"),
        }
    }

    #[test]
    fn evidence_is_the_crossing_print_before_the_mark() {
        let (r, feed) = (2_000_000_000, [7u8; 32]);
        let ok = evidence(&update(150_00000000, 1_000_000, r - 1, r, true), &feed, r, r, r + 5).unwrap();
        assert!(ok.usable);
        // conf over 50 bps, or a non-positive price: evidence, but unusable.
        assert!(!evidence(&update(100, 1, r - 1, r, true), &feed, r, r, r).unwrap().usable);
        assert!(!evidence(&update(0, 0, r - 1, r, true), &feed, r, r, r).unwrap().usable);
        let e = |u, anchor, now| code(evidence(&u, &feed, anchor, r, now));
        let base = 6000;
        assert_eq!(e(update(1, 0, r - 1, r, false), r, r), base + EscrowError::PartialVerification as u32);
        assert_eq!(code(evidence(&update(1, 0, r - 1, r, true), &[8; 32], r, r, r)), base + EscrowError::WrongPythFeed as u32);
        // Not the crossing print: it starts at or after the anchor, or ends before it.
        assert_eq!(e(update(1, 0, r, r + 1, true), r, r + 1), base + EscrowError::PriceNotPinned as u32);
        assert_eq!(e(update(1, 0, r - 2, r - 1, true), r, r), base + EscrowError::PriceNotPinned as u32);
        // Published at the 24-hour mark: no longer evidence.
        let mark = r + THESIS_OVERRIDE_AFTER_SECS;
        assert_eq!(e(update(1, 0, r - 1, mark, true), r, mark), base + EscrowError::PriceNotPinned as u32);
        assert!(evidence(&update(1, 0, r - 1, mark - 1, true), &feed, r, r, mark).is_ok());
        // Dated after the clock.
        assert_eq!(e(update(1, 0, r - 1, r + 9, true), r, r + 8), base + EscrowError::StalePrice as u32);
    }

    #[test]
    fn the_threshold_compares_exactly() {
        let t = 150 * 10u128.pow(18); // $150
        assert!(yes_holds(150_00000000, -8, Comparator::Gte, t).unwrap());
        assert!(!yes_holds(149_99999999, -8, Comparator::Gte, t).unwrap());
        assert!(yes_holds(150_00000000, -8, Comparator::Lte, t).unwrap());
        assert!(!yes_holds(150_00000001, -8, Comparator::Lte, t).unwrap());
        // The codebase's meme price, $0.0000002886, compares exactly; micro-USD floored it to 0.
        let meme = 288_600_000_000u128;
        assert!(yes_holds(2_886, -10, Comparator::Gte, meme).unwrap());
        assert!(!yes_holds(2_885, -10, Comparator::Gte, meme).unwrap());
        // Below 10^-18 USD the threshold side scales instead.
        assert!(!yes_holds(5, -20, Comparator::Gte, 1).unwrap());
        assert!(yes_holds(5, -20, Comparator::Lte, 1).unwrap());
        assert!(yes_holds(i64::MAX, 2, Comparator::Gte, u128::MAX).is_err());
    }

    #[test]
    fn config_checks() {
        let base = ThesisConfig {
            authority: Pubkey::default(),
            pending_authority: Pubkey::default(),
            override_authority: Pubkey::default(),
            pending_override: Pubkey::default(),
            treasury: Pubkey::default(),
            usdc_mint: Pubkey::default(),
            sigma_bps: 300,
            author_bps: 100,
            creator_bps: 100,
            min_seed: 100_000_000,
            max_seed: 10_000_000_000,
            min_trade: 1_000_000,
            side_cap: 64,
            fill_cap: 8,
            sells: true,
            paused: false,
            market_count: 0,
            bump: 0,
            rate_max: 30,
            rate_window: 60,
        };
        let code = |c: ThesisConfig| match check_config(&c) {
            Ok(()) => 0,
            Err(anchor_lang::error::Error::AnchorError(e)) => e.error_code_number,
            Err(e) => panic!("{e:?}"),
        };
        let bad = 6000 + EscrowError::BadThesisConfig as u32;
        assert_eq!(code(base.clone()), 0);
        assert_eq!(code(ThesisConfig { sigma_bps: 0, author_bps: 0, creator_bps: 0, ..base.clone() }), bad);
        assert_eq!(code(ThesisConfig { sigma_bps: 900, ..base.clone() }), 6000 + EscrowError::FeeTooHigh as u32);
        assert_eq!(code(ThesisConfig { side_cap: 65, ..base.clone() }), bad);
        assert_eq!(code(ThesisConfig { fill_cap: 0, ..base.clone() }), bad);
        assert_eq!(code(ThesisConfig { min_seed: 0, max_seed: 0, ..base.clone() }), bad);
        assert_eq!(code(ThesisConfig { min_seed: 1, max_seed: 0, ..base.clone() }), 0);
        assert_eq!(code(ThesisConfig { min_seed: 200, max_seed: 100, ..base.clone() }), bad);
        // The third decision: min_trade's $1 compiled floor, and R12's bounds,
        // each edge in and one past it out.
        assert_eq!(code(ThesisConfig { min_trade: book::MIN_TRADE_FLOOR - 1, ..base.clone() }), bad);
        assert_eq!(code(ThesisConfig { min_trade: 0, ..base.clone() }), bad);
        for (rate_max, ok) in [(0, false), (1, true), (1_000, true), (1_001, false)] {
            assert_eq!(code(ThesisConfig { rate_max, ..base.clone() }), if ok { 0 } else { bad }, "rate_max {rate_max}");
        }
        for (rate_window, ok) in [(0, false), (1, true), (3_600, true), (3_601, false)] {
            assert_eq!(code(ThesisConfig { rate_window, ..base.clone() }), if ok { 0 } else { bad }, "rate_window {rate_window}");
        }
        // The bounds are the engine's, which Market::new checks again at create.
        assert_eq!((book::MIN_TRADE_FLOOR, book::RATE_MAX_MIN, book::RATE_MAX_MAX), (1_000_000, 1, 1_000));
        assert_eq!((book::RATE_WINDOW_MIN, book::RATE_WINDOW_MAX), (1, 3_600));
    }

    #[test]
    fn appended_error_ordinals() {
        assert_eq!(EscrowError::NotUsdcMarket as u32, 29);
        assert_eq!(EscrowError::TradingClosed as u32, 30);
        assert_eq!(EscrowError::MakerAccountMismatch as u32, 42);
        assert_eq!(EscrowError::BookNotEmpty as u32, 51);
        assert_eq!(EscrowError::NullAuthor as u32, 52);
        assert_eq!(EscrowError::FeedNotAllowed as u32, 53);
        assert_eq!(EscrowError::FeedHalted as u32, 54);
        assert_eq!(EscrowError::RateLimited as u32, 55);
        assert_eq!(EscrowError::PositionNotEmpty as u32, 56);
        assert_eq!(EscrowError::PositionsOpen as u32, 57);
        assert_eq!(EscrowError::LegUnpaid as u32, 58);
        assert_eq!(EscrowError::BookOpen as u32, 59);
    }

    #[test]
    fn the_feed_allowlist() {
        let (key, feed) = (Pubkey::new_unique(), [7u8; 32]);
        let entry = |f: &ThesisFeed| {
            let mut data = Vec::new();
            f.try_serialize(&mut data).unwrap();
            data
        };
        let allowed = |owner: &Pubkey, mut data: Vec<u8>| {
            let mut lamports = 1u64;
            feed_allowed(&AccountInfo::new(&key, false, false, &mut lamports, &mut data, owner, false, 0), &feed)
        };
        let on = ThesisFeed { feed_id: feed, enabled: true, session: false, bump: 254 };
        assert!(allowed(&crate::ID, entry(&on)));
        assert!(allowed(&crate::ID, entry(&ThesisFeed { session: true, ..on })), "session hours are allowed too");
        assert!(!allowed(&crate::ID, entry(&ThesisFeed { enabled: false, ..on })), "disabled");
        assert!(!allowed(&crate::ID, entry(&ThesisFeed { feed_id: [8; 32], ..on })), "another feed's entry");
        assert!(!allowed(&anchor_lang::system_program::ID, Vec::new()), "never set: no account");
        assert!(!allowed(&Pubkey::new_unique(), entry(&on)), "not this program's");
        assert!(!allowed(&crate::ID, vec![0; 8 + ThesisFeed::INIT_SPACE]), "not a ThesisFeed");
    }

    #[test]
    fn payees_are_paid_only_to_their_associated_account() {
        let (payee, mint, other) = (Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique());
        let ata = get_associated_token_address(&payee, &mint);
        assert!(is_payee_ata(&ata, &payee, &payee, &mint));
        // Another account the payee owns, which anyone can create for it.
        assert!(!is_payee_ata(&Pubkey::new_unique(), &payee, &payee, &mint));
        // Its associated account for another mint; another key's for this one.
        assert!(!is_payee_ata(&get_associated_token_address(&payee, &other), &payee, &payee, &mint));
        assert!(!is_payee_ata(&get_associated_token_address(&other, &mint), &other, &payee, &mint));
        // Its address, once its owner has handed the account to another key.
        assert!(!is_payee_ata(&ata, &other, &payee, &mint));
    }

    #[test]
    fn positions_are_found_by_owner_in_any_order() {
        let market = Pubkey::new_unique();
        let (a, b, c, taker) = (Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique());
        let pos = |market: Pubkey, owner: Pubkey| {
            let mut data = Vec::new();
            ThesisPosition {
                market,
                owner,
                yes: 0,
                no: 0,
                paid_value: 0,
                rake_paid: 0,
                credit: 0,
                bump: 255,
                window_start: 0,
                window_count: 0,
                rent_payer: Pubkey::default(),
            }
            .try_serialize(&mut data)
            .unwrap();
            data
        };
        let dup = Pubkey::new_unique();
        // (key, program, writable, lamports, data)
        let mut store = vec![
            (Pubkey::new_unique(), anchor_lang::system_program::ID, true, 1u64, Vec::new()), // 0: no account
            (Pubkey::new_unique(), crate::ID, true, 1, pos(Pubkey::new_unique(), a)),        // 1: a's, another market
            (Pubkey::new_unique(), crate::ID, true, 1, pos(market, b)),                      // 2: b's
            (Pubkey::new_unique(), crate::ID, false, 1, pos(market, a)),                     // 3: a's, read-only
            (Pubkey::new_unique(), crate::ID, true, 1, pos(market, taker)),                  // 4: the taker's own
            (dup, crate::ID, true, 1, pos(market, a)),                                       // 5: a's
            (dup, crate::ID, true, 1, pos(market, a)),                                       // 6: a's again, same address
            (Pubkey::new_unique(), Pubkey::new_unique(), true, 1, pos(market, c)),           // 7: c's, another program's
        ];
        let rem: Vec<AccountInfo> = store
            .iter_mut()
            .map(|(key, program, writable, lamports, data)| AccountInfo::new(key, false, *writable, lamports, data, program, false, 0))
            .collect();
        let taker_position = *rem[4].key;
        // One share of each maker's resting YES bid at 50¢, filled.
        let fill = |maker: Pubkey| book::Fill {
            maker_id: 2,
            maker,
            maker_kind: Kind::BuyYes,
            fill_type: book::FillType::Mint,
            x: 50,
            qty: 1_000_000,
            maker_value: 500_000,
            maker_rake: 25_000,
            maker_legs: book::Legs::default(),
            taker_value: 500_000,
            taker_rake: 25_000,
            taker_legs: book::Legs::default(),
            maker_left: 0,
        };
        let placed = |makers: &[Pubkey], evicted: Option<Pubkey>| book::Placed {
            id: 9,
            fills: makers.iter().map(|m| fill(*m)).collect(),
            pulled: 0,
            proceeds: 0,
            shares_in: 0,
            rested: 0,
            lock: 0,
            outcome: book::Outcome::Filled,
            evicted: evicted.map(|owner| book::Returned { id: 3, owner, kind: Kind::BuyYes, price: 40, left: 1_000_000, lock: 420_000 }),
            window: book::Window::default(),
        };
        let book_them = |rem: &[AccountInfo], p: book::Placed| book_parties(rem, &market, &taker_position, &taker, &p);
        let yes = |ai: &AccountInfo| ThesisPosition::try_deserialize(&mut &ai.try_borrow_data().unwrap()[..]).unwrap().yes;
        let mismatch = |r: Result<()>| match r.unwrap_err() {
            anchor_lang::error::Error::AnchorError(e) => assert_eq!(e.error_code_number, 6000 + EscrowError::MakerAccountMismatch as u32),
            e => panic!("{e:?}"),
        };
        // In any order, extras ignored: a's fill lands on its first writable
        // position in this market (5), the same address named again (6) is
        // skipped, and b's lands on 2. Nothing else is written.
        book_them(&rem, placed(&[b, a], None)).unwrap();
        assert_eq!([1, 2, 3, 4, 5, 6].map(|j| yes(&rem[j])), [0, 1_000_000, 0, 0, 1_000_000, 0]);
        book_them(&rem, placed(&[a, b], None)).unwrap();
        assert_eq!([2, 5, 6].map(|j| yes(&rem[j])), [2_000_000, 2_000_000, 0]);
        // Missing: never named, or only as another program's account.
        mismatch(book_them(&rem, placed(&[a, c], None)));
        // Only read-only, or another market's: not found.
        mismatch(book_them(&rem[..4], placed(&[a], None)));
        // The taker's own position is never taken for another party.
        mismatch(book_them(&rem, placed(&[taker], None)));
        // Another key's eviction must land too; the taker's own is booked in
        // memory by the caller, so it needs no account.
        mismatch(book_them(&rem[..2], placed(&[], Some(b))));
        book_them(&rem[..2], placed(&[], Some(taker))).unwrap();
        // An account the instruction already holds is skipped, not an error.
        let held = rem[2].try_borrow_mut_data().unwrap();
        book_them(&rem, placed(&[a], None)).unwrap();
        mismatch(book_them(&rem, placed(&[b], None)));
        drop(held);
    }

    /// place_order's own bookkeeping (book_parties over position accounts)
    /// leaves every position exactly as the engine's reference does: here a
    /// maker filled twice that is also the eviction victim, named twice, in a
    /// shuffled list with the taker's own position and an extra.
    #[test]
    fn place_books_each_party_once_as_the_engine_does() {
        use crate::book::testkit::{key, Cfg, Sim, SHARE, USD};
        let order = |kind, price, shares: u64| NewOrder { kind, price, qty: shares * SHARE, tif: Tif::Gtc };
        // Keys: 0 the author, who creates; 1 K; 2 M; 3 the taker. side_cap 3.
        let (mut s, _) = Sim::create(Cfg { side_cap: 3, ..Cfg::DEFAULT }, 4, 0, 0, 105 * USD, 50).unwrap();
        s.place(1, order(Kind::BuyYes, 46, 10)).unwrap(); // K's bid at x 46, the worst
        s.place(2, order(Kind::BuyYes, 48, 10)).unwrap(); // the bids are full: 50, 48, 46
        s.place(1, order(Kind::BuyNo, 45, 10)).unwrap(); // K's ask at x 55
        s.place(2, order(Kind::BuyNo, 44, 10)).unwrap(); // M's at 56
        s.place(1, order(Kind::BuyNo, 43, 10)).unwrap(); // K's at 57
        let taker_order = order(Kind::BuyYes, 57, 40);
        let mut want = s.clone();
        let reference = want.place(3, taker_order).unwrap();
        assert_eq!((reference.fills.len(), reference.evicted.map(|e| e.owner)), (3, Some(key(1))));

        let market = Pubkey::new_unique();
        let account = |k: usize| {
            let mut a = ThesisPosition {
                market,
                owner: key(k),
                yes: 0,
                no: 0,
                paid_value: 0,
                rake_paid: 0,
                credit: 0,
                bump: 255,
                window_start: 0,
                window_count: 0,
                rent_payer: Pubkey::new_unique(),
            };
            a.store(&s.pos[k]);
            let mut data = Vec::new();
            a.try_serialize(&mut data).unwrap();
            data
        };
        let keys: Vec<Pubkey> = (0..4).map(|_| Pubkey::new_unique()).collect();
        let (mut lamports, mut data) = (vec![1u64; 4], vec![account(3), account(2), account(0), account(1)]);
        let infos: Vec<AccountInfo> = keys
            .iter()
            .zip(lamports.iter_mut())
            .zip(data.iter_mut())
            .map(|((k, l), d)| AccountInfo::new(k, false, true, l, d, &crate::ID, false, 0))
            .collect();
        // The taker's own position, M's, the author's (an extra), then K's twice.
        let rem = vec![infos[0].clone(), infos[1].clone(), infos[2].clone(), infos[3].clone(), infos[3].clone()];

        let (mut m, mut book) = (s.m, s.book.clone());
        let mut view = book.view();
        let plan = book::plan(&m, &view, key(3), &s.pos[3], taker_order, true, 0).unwrap();
        let placed = book::apply(&mut m, &mut view, &plan).unwrap();
        assert_eq!(placed, reference);
        let mut taker = s.pos[3];
        taker.take(taker_order.kind, &placed).unwrap();
        book_parties(&rem, &market, &keys[0], &key(3), &placed).unwrap();

        let read = |ai: &AccountInfo| ThesisPosition::try_deserialize(&mut &ai.try_borrow_data().unwrap()[..]).unwrap().engine();
        // Whole positions, R12's windows included: the account keeps them.
        assert_eq!(read(&rem[3]), want.pos[1], "K: two fills and its evicted bid");
        assert_eq!(read(&rem[1]), want.pos[2], "M: one fill");
        assert_eq!(read(&rem[2]), s.pos[0], "an extra is untouched");
        assert_eq!(read(&rem[0]), s.pos[3], "the taker's own account is the caller's to write");
        assert_eq!((want.pos[1].window, want.pos[2].window), (s.pos[1].window, s.pos[2].window), "fills and evictions count for no maker");
        assert_eq!((s.pos[1].window.count, s.pos[2].window.count), (3, 2), "the makers' windows are real ones");
        assert_eq!(taker, want.pos[3]);
        // A fill that would land on no position is refused, never skipped:
        // here K's account is missing.
        let code = match book_parties(&rem[..3], &market, &keys[0], &key(3), &placed).unwrap_err() {
            anchor_lang::error::Error::AnchorError(e) => e.error_code_number,
            e => panic!("{e:?}"),
        };
        assert_eq!(code, 6000 + EscrowError::MakerAccountMismatch as u32);
    }

    fn err_code(r: Result<()>) -> u32 {
        match r {
            Ok(()) => 0,
            Err(anchor_lang::error::Error::AnchorError(e)) => e.error_code_number,
            Err(e) => panic!("{e:?}"),
        }
    }

    fn position(owner: Pubkey) -> ThesisPosition {
        ThesisPosition {
            market: Pubkey::new_unique(),
            owner,
            yes: 0,
            no: 0,
            paid_value: 0,
            rake_paid: 0,
            credit: 0,
            bump: 255,
            window_start: 0,
            window_count: 0,
            rent_payer: Pubkey::new_unique(),
        }
    }

    /// The account holds the engine's whole position, R12's window included,
    /// and a claim (a default position stored) empties it.
    #[test]
    fn the_position_account_keeps_the_engine_position() {
        let mut a = position(Pubkey::new_unique());
        assert!(a.is_empty());
        let p = book::Position {
            yes: 1,
            no: 2,
            paid_value: 3,
            rake_paid: 4,
            credit: 5,
            window: book::Window { start: 1_700_000_123, count: 29 },
        };
        a.store(&p);
        assert_eq!(a.engine(), p);
        assert_eq!((a.window_start, a.window_count), (1_700_000_123, 29));
        // Any one of the five money fields makes it non-empty; the window does
        // not. (Whether it can close is R10's payout: see
        // a_position_closes_once_r10_owes_it_nothing.)
        for f in 0..5 {
            let mut q = position(a.owner);
            q.window_count = 7;
            assert!(q.is_empty());
            match f {
                0 => q.yes = 1,
                1 => q.no = 1,
                2 => q.paid_value = 1,
                3 => q.rake_paid = 1,
                _ => q.credit = 1,
            }
            assert!(!q.is_empty(), "field {f}");
        }
        a.store(&book::Position::default());
        assert!(a.is_empty());
    }

    /// close_thesis_position reads the book, which may already be closed, for
    /// an order of the position's owner.
    #[test]
    fn a_closed_or_foreign_book_and_an_owner_s_resting_order() {
        let (a, b) = (Pubkey::new_unique(), Pubkey::new_unique());
        // An 8-byte-aligned ThesisBook of side_cap 2: the discriminator, the
        // head, then 4 slots; slot 3 rests a's order.
        let space = ThesisBook::space(2);
        let mut words = vec![0u64; space.div_ceil(8)];
        let data: &mut [u8] = &mut bytemuck::cast_slice_mut::<u64, u8>(&mut words)[..space];
        data[..8].copy_from_slice(ThesisBook::DISCRIMINATOR);
        let head_len = size_of::<ThesisBook>();
        {
            let tb: &mut ThesisBook = bytemuck::from_bytes_mut(&mut data[8..8 + head_len]);
            tb.head.side_cap = 2;
        }
        {
            let slots: &mut [Slot] = bytemuck::cast_slice_mut(&mut data[8 + head_len..]);
            slots[3].owner = a;
            slots[3].kind = Kind::BuyNo.code();
            // An emptied slot keeps no owner that counts.
            slots[1].owner = b;
        }
        let key = Pubkey::new_unique();
        let rests = |program: &Pubkey, data: &mut [u8], who: &Pubkey| -> Result<bool> {
            let mut lamports = 1u64;
            rests_in_book(&AccountInfo::new(&key, false, false, &mut lamports, data, program, false, 0), who)
        };
        assert!(rests(&crate::ID, data, &a).unwrap());
        assert!(!rests(&crate::ID, data, &b).unwrap(), "b's slot is empty");
        // Closed by close_thesis_book: no data, so no order (whoever owns it).
        assert!(!rests(&anchor_lang::system_program::ID, &mut [], &a).unwrap());
        let corrupt = 6000 + EscrowError::BookCorrupt as u32;
        let code = |r: Result<bool>| err_code(r.map(|_| ()));
        assert_eq!(code(rests(&Pubkey::new_unique(), data, &a)), corrupt, "not this program's");
        data[0] ^= 1;
        assert_eq!(code(rests(&crate::ID, data, &a)), corrupt, "not a ThesisBook");
        data[0] ^= 1;
        assert_eq!(code(rests(&crate::ID, &mut data[..space - 1], &a)), corrupt, "cut short");
        assert!(rests(&crate::ID, data, &a).unwrap(), "unchanged by the reads");
        assert!(owner_rests(&[Slot { owner: a, kind: 1, ..Slot::zeroed() }], &a));
        assert!(!owner_rests(&[Slot { owner: a, kind: 0, ..Slot::zeroed() }], &a));
    }

    /// close_thesis_market refuses, in order, until nothing is owed: an open
    /// market, an open book, an open position, then any leg with something in
    /// it unpaid. A leg of 0 needs no payment.
    #[test]
    fn the_market_closes_only_when_nothing_is_owed() {
        let ok = ThesisMarket {
            id: 7,
            author: Pubkey::new_unique(),
            creator: Pubkey::new_unique(),
            rent_payer: Pubkey::new_unique(),
            feed_id: [7; 32],
            comparator: Comparator::Gte,
            threshold_e18: 1,
            entry_e18: 1,
            created_at: 0,
            closes_at: 1,
            resolves_at: 2,
            resolved_at: 3,
            status: MarketStatus::Resolved,
            winning_side: WinningSide::Yes,
            void_reason: 0,
            anchor_index: 0,
            rake_bps: 500,
            author_bps: 100,
            creator_bps: 100,
            min_trade: 1_000_000,
            side_cap: 64,
            fill_cap: 8,
            sells: true,
            sets: 9,
            leg_sigma: 30,
            leg_author: 10,
            leg_creator: 10,
            any_fill: true,
            any_transfer: false,
            next_id: 9,
            paid_sigma: true,
            paid_author: true,
            paid_creator: true,
            settle_price: 1,
            settle_expo: -8,
            settle_publish_time: 2,
            bump: 255,
            book_bump: 255,
            vault_bump: 255,
            rate_max: 30,
            rate_window: 60,
            open_positions: 0,
        };
        let code = |m: ThesisMarket, book_closed: bool| err_code(check_market_closable(&m, book_closed));
        let e = |x: EscrowError| 6000 + x as u32;
        assert_eq!(code(ok.clone(), true), 0);
        assert_eq!(code(ThesisMarket { status: MarketStatus::Voided, ..ok.clone() }, true), 0, "a void, its legs paid");
        // Each refusal, and the order: every later one is broken too.
        let all_bad = ThesisMarket { status: MarketStatus::Open, open_positions: 2, paid_author: false, ..ok.clone() };
        assert_eq!(code(all_bad.clone(), false), e(EscrowError::NotResolved));
        let settled = ThesisMarket { status: MarketStatus::Voided, ..all_bad };
        assert_eq!(code(settled.clone(), false), e(EscrowError::BookOpen));
        assert_eq!(code(settled.clone(), true), e(EscrowError::PositionsOpen));
        assert_eq!(code(ThesisMarket { open_positions: 0, ..settled }, true), e(EscrowError::LegUnpaid));
        for leg in 0..3 {
            let mut m = ok.clone();
            match leg {
                0 => m.paid_sigma = false,
                1 => m.paid_author = false,
                _ => m.paid_creator = false,
            }
            assert_eq!(code(m.clone(), true), e(EscrowError::LegUnpaid), "leg {leg} unpaid");
            match leg {
                0 => m.leg_sigma = 0,
                1 => m.leg_author = 0,
                _ => m.leg_creator = 0,
            }
            assert_eq!(code(m, true), 0, "leg {leg} of 0, never distributed");
        }
        // cancel_market's void: no fill, so no legs, and none was distributed.
        let cancelled = ThesisMarket {
            status: MarketStatus::Voided,
            void_reason: VOID_REASON_CANCELLED,
            leg_sigma: 0,
            leg_author: 0,
            leg_creator: 0,
            paid_sigma: false,
            paid_author: false,
            paid_creator: false,
            ..ok
        };
        assert_eq!(code(cancelled, true), 0);
    }

    /* ── the second build round (2026-12-12): the events within the log
    limit, the crank's batch, and the close of a position owed nothing ── */

    /// One event's log line: "Program data: " and the event's bytes (its
    /// discriminator, then its fields), in base64, as emit! logs them.
    fn log_line(e: &impl anchor_lang::Event) -> usize {
        "Program data: ".len() + 4 * e.data().len().div_ceil(3)
    }

    /// Solana item 5: every instruction's logs fit under Solana's 10,000-byte
    /// limit at its worst case, place_order at fill_cap 32 with an eviction
    /// and close_orders at its 32-order batch. Borsh writes these events at a
    /// fixed size, so a line's length does not depend on the values.
    #[test]
    fn the_order_events_fit_the_log_limit() {
        // A message that would take the transaction's log to 10,000 bytes or
        // more is dropped, so the whole log must stay under it.
        const LOG_LIMIT: usize = 10_000;
        // Every other line such a transaction logs, with room to spare: the
        // program's invoke, "Instruction: …", consumed and success lines; the
        // USDC transfer's four CPI lines; a new position's system-program CPIs
        // (up to three); two compute-budget instructions. Under 1,100 bytes
        // when counted line by line; see the localnet suite's LOG-BYTES lines.
        const OTHER_LINES: usize = 1_500;
        let k = Pubkey::new_unique();
        let m = u64::MAX;
        let placed = OrderPlaced {
            market: k,
            id: m,
            owner: k,
            kind: 3,
            price: 99,
            qty: m,
            ioc: true,
            pulled: m,
            proceeds: m,
            rested: m,
            lock: m,
            outcome: 4,
            fills: book::FILL_CAP_MAX,
        };
        let filled = Filled {
            market: k,
            maker_id: m,
            maker: k,
            fill_type: 3,
            x: 99,
            qty: m,
            maker_left: m,
            maker_value: m,
            maker_rake: m,
            taker_value: m,
            taker_rake: m,
        };
        let ended = OrderEnded { market: k, id: m, owner: k, reason: book::EndReason::Evicted as u8, left: m, lock: m };
        assert_eq!([log_line(&placed), log_line(&filled), log_line(&ended)], [182, 190, 146]);
        // place_order: OrderPlaced, a Filled per fill, the victim's OrderEnded.
        let place = log_line(&placed) + book::FILL_CAP_MAX as usize * log_line(&filled) + log_line(&ended);
        // close_orders: an OrderEnded per order given back, at most 32.
        let close = CLOSE_ORDERS_MAX as usize * log_line(&ended);
        assert_eq!((place, close), (6_408, 4_672));
        assert!(place + OTHER_LINES < LOG_LIMIT, "place_order at fill_cap 32 with an eviction");
        assert!(close + OTHER_LINES < LOG_LIMIT, "close_orders at 32");
        // Why the batch: two full sides in one call would not fit.
        assert!(2 * book::SIDE_CAP_MAX as usize * log_line(&ended) > LOG_LIMIT);
        assert!(CLOSE_ORDERS_MAX as u16 <= 2 * book::SIDE_CAP_MAX);
        // Before the second round a Filled repeated the taker's id and key
        // (230 bytes a line), and each maker a fill emptied had its own
        // OrderEnded: 32 such fills alone logged 32 × (230 + 146) = 12,032.
    }

    fn settled(status: MarketStatus, winning_side: WinningSide, any_transfer: bool) -> ThesisMarket {
        ThesisMarket {
            id: 7,
            author: Pubkey::new_unique(),
            creator: Pubkey::new_unique(),
            rent_payer: Pubkey::new_unique(),
            feed_id: [7; 32],
            comparator: Comparator::Gte,
            threshold_e18: 1,
            entry_e18: 1,
            created_at: 0,
            closes_at: 1,
            resolves_at: 2,
            resolved_at: 3,
            status,
            winning_side,
            void_reason: 0,
            anchor_index: 0,
            rake_bps: 500,
            author_bps: 100,
            creator_bps: 100,
            min_trade: 1_000_000,
            side_cap: 64,
            fill_cap: 8,
            sells: true,
            sets: 9,
            leg_sigma: 30,
            leg_author: 10,
            leg_creator: 10,
            any_fill: true,
            any_transfer,
            next_id: 9,
            paid_sigma: false,
            paid_author: false,
            paid_creator: false,
            settle_price: 1,
            settle_expo: -8,
            settle_publish_time: 2,
            bump: 255,
            book_bump: 255,
            vault_bump: 255,
            rate_max: 30,
            rate_window: 60,
            open_positions: 3,
        }
    }

    /// Solana item 9 (second round): close_thesis_position takes a settled
    /// position that R10 owes nothing, by the claim's own book::payout, with
    /// no claim first: empty, or holding only what its ending pays 0 for. A
    /// position owed anything, a unit of credit included, waits for its claim.
    #[test]
    fn a_position_closes_once_r10_owes_it_nothing() {
        let e = |x: EscrowError| 6000 + x as u32;
        let owner = Pubkey::new_unique();
        // (yes, no, paid_value, rake_paid, credit)
        let pos = |yes: u64, no: u64, paid_value: u64, rake_paid: u64, credit: u64| ThesisPosition {
            yes,
            no,
            paid_value,
            rake_paid,
            credit,
            ..position(owner)
        };
        let lot = book::LOT;
        let check = |m: &ThesisMarket, p: &ThesisPosition| err_code(position_owes_nothing(m, p));
        let yes_won = settled(MarketStatus::Resolved, WinningSide::Yes, true);
        let no_won = settled(MarketStatus::Resolved, WinningSide::No, true);
        let refund = settled(MarketStatus::Voided, WinningSide::None, false);
        let half = settled(MarketStatus::Voided, WinningSide::None, true);
        let empty = pos(0, 0, 0, 0, 0);
        // Losing shares only: 2 NO bought at 40¢ with its 5%, or 2 YES.
        let lost_no = pos(0, 200 * lot, 800_000, 40_000, 0);
        let lost_yes = pos(200 * lot, 0, 800_000, 40_000, 0);
        for m in [&yes_won, &no_won, &refund, &half] {
            assert_eq!(check(m, &empty), 0, "an empty position closes on every ending");
            // A unit of credit is owed on every ending.
            assert_eq!(check(m, &pos(0, 0, 0, 0, 1)), e(EscrowError::PositionNotEmpty));
        }
        // Resolved: losing shares close as they are; one winning lot, or any
        // credit beside the losing shares, waits for the claim.
        assert_eq!(check(&yes_won, &lost_no), 0);
        assert_eq!(check(&no_won, &lost_yes), 0);
        assert_eq!(check(&yes_won, &lost_yes), e(EscrowError::PositionNotEmpty));
        assert_eq!(check(&no_won, &lost_no), e(EscrowError::PositionNotEmpty));
        assert_eq!(check(&yes_won, &pos(lot, 200 * lot, 800_000, 40_000, 0)), e(EscrowError::PositionNotEmpty));
        assert_eq!(check(&yes_won, &ThesisPosition { credit: 1, ..lost_no.clone() }), e(EscrowError::PositionNotEmpty));
        // A void after a transfer pays 50¢ a share: no share and no credit is
        // owed nothing, whatever it paid (it sold everything); one lot is owed.
        assert_eq!(check(&half, &pos(0, 0, 800_000, 40_000, 0)), 0);
        assert_eq!(check(&half, &pos(lot, 0, 0, 0, 0)), e(EscrowError::PositionNotEmpty));
        assert_eq!(check(&half, &lost_no), e(EscrowError::PositionNotEmpty));
        // A refund-mode void pays back each fill's value: owed while it bought.
        assert_eq!(check(&refund, &lost_no), e(EscrowError::PositionNotEmpty));
        assert_eq!(check(&refund, &pos(0, 0, 1, 0, 0)), e(EscrowError::PositionNotEmpty));
        // Each figure is exactly the claim's: the claim would pay `owed`.
        for (m, p) in [(&yes_won, &lost_no), (&half, &pos(0, 0, 800_000, 40_000, 0)), (&refund, &lost_no), (&no_won, &lost_no)] {
            let owed = book::payout(&m.engine(), &p.engine()).unwrap();
            assert_eq!(check(m, p) == 0, owed == 0, "{owed}");
        }
        // An open market closes nothing, an empty position included.
        let open = settled(MarketStatus::Open, WinningSide::None, false);
        assert_eq!(check(&open, &empty), e(EscrowError::NotResolved));
        assert_eq!(check(&open, &lost_no), e(EscrowError::NotResolved));
    }
}
