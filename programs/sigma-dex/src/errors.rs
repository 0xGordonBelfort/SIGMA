use anchor_lang::prelude::*;

#[error_code]
pub enum DexError {
    #[msg("Program is paused")]
    Paused,
    #[msg("Fee bps exceed the safety cap")]
    FeeTooHigh,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Pool already initialized")]
    PoolExists,
    #[msg("Empty pool / zero reserves")]
    EmptyPool,
    #[msg("Pool already has reserves/liquidity — cannot seed a non-empty pool")]
    PoolNotEmpty,
    #[msg("Pool has not graduated — liquidity can only be added post-graduation")]
    NotGraduated,
    #[msg("Token mint still has a mint authority — supply is not fixed")]
    MintAuthorityNotRevoked,
    #[msg("Token mint has a freeze authority — the pool vault could be frozen")]
    FreezeAuthoritySet,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Swap would produce zero output")]
    ZeroOutput,
    #[msg("Slippage: output below the minimum requested")]
    SlippageExceeded,
    #[msg("Slippage: token input above the max provided")]
    ExcessTokenInput,
    #[msg("Insufficient liquidity")]
    InsufficientLiquidity,
    #[msg("Insufficient LP balance")]
    InsufficientLp,
    #[msg("Wrong token accounts / mint")]
    WrongTokenAccounts,
    #[msg("Treasury must be set (non-default) before fees can be charged")]
    TreasuryNotSet,
    #[msg("Creator fee account missing or does not match the pool creator")]
    BadCreatorAccount,
    #[msg("Debit would drop the pool below rent-exemption")]
    BelowRentExempt,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("mint carries a Token-2022 transfer fee: a fee-on-transfer token makes the pool's stored reserves disagree with the vault's real balance on every trade")]
    MintHasTransferFee,
    #[msg("mint carries a Token-2022 transfer hook: a hook can be installed or changed later and would make every swap revert")]
    MintHasTransferHook,
    #[msg("this pool is quote-denominated: pass its pool_quote_vault")]
    QuoteVaultMissing,
    #[msg("referrer quote account is not owned by the referrer")]
    BadReferrerAccount,
    // ── Gold (docs/TOKEN_CONTRACTS_SPEC.md §3) — APPENDED ──
    #[msg("this pool's mint is Gold: pass its gold config and gold vault (the hook's accounts) with the swap")]
    GoldAccountsMissing,
    #[msg("a Gold pool is SOL-denominated in this release: a quote-denominated Gold pool is not supported")]
    GoldQuotePoolUnsupported,
    // ── The per-launch fee split (docs/fee-split-pivot-2026-10-11.md §6.4) —
    //    APPENDED after 6025. 6026 was taken for one commit by a launch kind
    //    the pivot scrapped before it was ever deployed; the pivot freed it. ──
    #[msg("this launch pays a team cut: pass the team wallet's system-owned, writable account (remaining accounts or the referrer slot) with the swap")]
    TeamWalletMissing,
    #[msg("an account posing as this launch's ['split', mint] record does not derive from its stored bump: pass the real record or none")]
    SplitConfigMismatch,
    // 6028.
    #[msg("this pool's mint is a split launch: pass its ['split', mint] record with the swap — omitting it would route the creator leg around the locked split")]
    SplitMissing,
    // ── Review M-2 (2026-11-01) — APPENDED. ──
    #[msg("quote mint has an issuer power over holders (mint/freeze authority, permanent delegate, non-transferable or default-frozen accounts)")]
    QuoteMintHasAuthority,
    // ── Recipient fee vaults (review 2026-11-01) — APPENDED. 6030.. ──
    #[msg("pass the recipient's ['fee_vault', recipient] PDA (this program) writable in the remaining accounts")]
    FeeVaultMissing,
    #[msg("nothing above the rent-exempt floor to claim from this fee vault")]
    FeeVaultEmpty,
    #[msg("this sell's proceeds cannot cover the one-time rent top-up of a fresh fee vault")]
    FeeVaultTopUpExceedsProceeds,
    // ── init_pool idempotency (review 2026-11-01) — APPENDED. ──
    #[msg("a pre-existing pool token account is not a clean vault for this pool (mint, owner, program, delegate or close authority)")]
    PoolTokenAccountTampered,
    // ── Reserve-derived fee tier (2026-11-15) — APPENDED. 6034. ──
    #[msg("the fee tier is computed on every swap from the pool's own reserves and the mint's supply: it cannot be set, and no stored flag prices a trade")]
    TierIsReserveDerived,
}
