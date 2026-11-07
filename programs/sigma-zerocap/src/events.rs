use anchor_lang::prelude::*;

/// `record_grant`: the grant row and vault exist; the launchpad mints `amount`
/// into the vault in the same instruction. Carries the whole rule the grant
/// was stamped with, so the indexer never has to read the config as it stood
/// then. The window and band are APPENDED: an older decoder still reads the
/// first four fields at the same bytes.
#[event]
pub struct ZeroCapGranted {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub amount: u64,
    pub unlock_fdv_lamports: u64,
    pub unlock_window_seconds: i64,
    pub challenge_band_bps: u16,
}

/// `claim`: the vault's whole balance moved to the creator's ATA.
#[event]
pub struct ZeroCapClaimed {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub amount: u64,
}

/// `initialize_config` and `set_unlock`: the rule new grants will be stamped
/// with. Existing grants keep theirs. Window and band APPENDED.
#[event]
pub struct ZeroCapUnlockSet {
    pub unlock_fdv_lamports: u64,
    pub unlock_window_seconds: i64,
    pub challenge_band_bps: u16,
}

/// `set_authority`: the key that may retune the unlock from now on.
#[event]
pub struct ZeroCapAuthoritySet {
    pub authority: Pubkey,
}

/// `arm`: the hold started at `armed_at` with the curve at `fdv_lamports`
/// (≥ the unlock). The crank watches for this to start challenging.
#[event]
pub struct ZeroCapArmed {
    pub mint: Pubkey,
    pub fdv_lamports: u64,
    pub armed_at: i64,
}

/// `challenge`: the curve fell to `fdv_lamports`, below
/// `challenge_level_lamports`; the hold is reset and must be re-armed.
#[event]
pub struct ZeroCapChallenged {
    pub mint: Pubkey,
    pub fdv_lamports: u64,
    pub challenge_level_lamports: u64,
}
