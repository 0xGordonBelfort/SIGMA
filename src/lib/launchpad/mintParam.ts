/**
 * Is this `[mint]` path param a market identity Sigma can serve?
 *
 * ── WHY THIS EXISTS ──
 * `mint` is the row's identity ACROSS CHAINS: a base58 SPL mint on Solana, the
 * ERC-20 contract address on Robinhood. Four by-mint routes each hard-coded a
 * base58 test, and base58's alphabet excludes `0`, so every `0x…` address
 * failed with BAD_MINT — every Robinhood launch was unreachable through the
 * routes that serve its page, chart, trades and holders.
 *
 * One definition instead of four copies, because the next chain added is
 * otherwise four more places to forget.
 */

/** Solana mint: base58, 32-44 chars. Excludes 0 O I l by construction. */
const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** EVM contract address, the market identity on Robinhood. */
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function isValidMintParam(mint: string | null | undefined): boolean {
  if (!mint) return false;
  return BASE58_MINT.test(mint) || EVM_ADDRESS.test(mint);
}

/** True for an EVM-shaped identity. Callers that must branch on chain should
 *  prefer the row's own `chain` column; this is for the pre-lookup guard. */
export function isEvmMintParam(mint: string): boolean {
  return EVM_ADDRESS.test(mint);
}

/** The stored form of a `[mint]` path param. Robinhood addresses are recorded
 *  LOWERCASE (evm/record), but the address a creator is shown, copies and sees
 *  on every explorer is EIP-55 checksummed (mixed case) — so an EVM-shaped
 *  param is lowercased before any by-mint lookup. Base58 is case-sensitive and
 *  passes through untouched; so does anything that is not EVM-shaped. */
export function normalizeMintParam(mint: string): string {
  return EVM_ADDRESS.test(mint) ? mint.toLowerCase() : mint;
}
