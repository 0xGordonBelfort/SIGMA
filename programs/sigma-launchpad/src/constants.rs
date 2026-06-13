//! Sigma launchpad constants — PDA seeds + pump.fun-style curve defaults.
//! These curve params are the DEFAULTS baked into `Config` at init; the
//! authority can override them via `update_config`.

/// PDA seeds (match the client: src/lib/solana/programs.ts).
pub const CONFIG_SEED: &[u8] = b"config";
pub const MARKET_SEED: &[u8] = b"market";
pub const VAULT_SEED: &[u8] = b"vault";
pub const CONTRIBUTION_SEED: &[u8] = b"contribution";

/// SPL token: 1,000,000,000 supply at 6 decimals.
pub const TOKEN_DECIMALS: u8 = 6;
pub const TOTAL_SUPPLY: u64 = 1_000_000_000 * 1_000_000; // 1e9 * 1e6

/// pump.fun bonding-curve defaults (base units).
/// Virtual reserves seed the constant-product price at launch.
pub const INIT_VIRTUAL_SOL: u64 = 30 * 1_000_000_000; // 30 SOL in lamports
pub const INIT_VIRTUAL_TOKEN: u64 = 1_073_000_000 * 1_000_000; // 1.073B tokens
/// Tokens sold along the curve; the remainder is reserved for the LP.
pub const CURVE_TOKENS: u64 = 793_100_000 * 1_000_000; // 793.1M
pub const LP_RESERVED_TOKENS: u64 = TOTAL_SUPPLY - CURVE_TOKENS; // ~206.9M

/// Graduation: the SOL-completion point of the curve (~$69K FDV at a reference
/// SOL price). On-chain can't read USD, so we graduate on real SOL collected —
/// exactly like pump.fun.
pub const GRADUATION_SOL_THRESHOLD: u64 = 85 * 1_000_000_000; // ~85 SOL

/// Fixed-raise presale hard cap.
pub const PRESALE_FIXED_TARGET_LAMPORTS: u64 = 1_000 * 1_000_000_000; // 1,000 SOL

/// Fees (bps). MIRRORS the master revenue model in
/// `src/lib/launchpad/fees.ts` — keep the two in lockstep.
///
/// BONDING CURVE / PRESALE — total 1.30% (130 bps):
///   ├─ Creator   0.45% ( 45 bps)
///   ├─ Referral  0.15% ( 15 bps)
///   └─ House     0.70% ( 70 bps)
/// On an unreferred trade the referral share stays with the House. The
/// per-recipient split distribution (separate transfers) is future work;
/// today the program charges the total and routes it to platform_treasury.
pub const BPS_DENOMINATOR: u64 = 10_000;
pub const TRADE_FEE_BPS: u16 = 130; // 1.30% total bonding-curve trading fee
pub const CREATOR_FEE_BPS: u16 = 45; // 0.45% → token creator
pub const REFERRAL_FEE_BPS: u16 = 15; // 0.15% → referrer (else House)
pub const HOUSE_FEE_BPS: u16 = 70; // 0.70% → House (Sigma)
pub const GRADUATION_FEE_BPS: u16 = 0; // optional fee skimmed at graduation
pub const MAX_FEE_BPS: u16 = 500; // safety cap on configurable fees

/// Min trade so dust can't spam the curve.
pub const MIN_BUY_LAMPORTS: u64 = 1_000_000; // 0.001 SOL
