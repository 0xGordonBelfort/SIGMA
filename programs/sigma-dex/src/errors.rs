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
    // ── Cashback (docs/TOKEN_CONTRACTS_SPEC.md §1.1) — APPENDED (6026) ──
    #[msg("an account posing as this launch's ['cashback', mint] config does not derive from its stored bump: pass the real config or none")]
    CashbackConfigMismatch,
    // 6027.
    #[msg("a Cashback swap must present the launch's referral state: pass ['referral', mint] in the remaining accounts (and, when it names a partner, pay that partner) — leaving it out would hand the partner's slice to the trader")]
    CashbackReferralProofMissing,
}
