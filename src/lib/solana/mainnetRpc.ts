// The ONE mainnet Solana endpoint resolver for money paths.
//
// ── WHY THIS FILE EXISTS ──
// .env pins SOLANA_RPC_URL to DEVNET for the app's own launchpad and DEX, and
// that is correct — flipping it to mainnet fixes the money paths by breaking
// the DEX. So every mainnet-only path grew its own resolver, and they drifted:
// some put SOLANA_MAINNET_RPC_URL first and then FELL BACK to the devnet
// variable, others did not. Five separate copies, four subtly different.
//
// That drift is not cosmetic. It produced two live defects on the same day:
//
//   1. Solana withdrawals were BUILT AND BROADCAST against devnet, so a
//      mainnet USDC exit went to a chain where the user's token account does
//      not exist.
//
//   2. Worse, because it was invisible: the two sides of a comparison
//      disagreed. Intent transactions had lastValidBlockHeight stamped from a
//      DEVNET getLatestBlockhash (~477,000,000) while the release gate read
//      MAINNET head (~420,000,000). `420M <= 477M` is permanently true, so
//      "is this transaction still landable?" answered YES forever and the
//      lock could never be released. Fixing only the reader turned a gate that
//      always released into one that never did.
//
// A devnet blockhash on a transaction destined for mainnet is itself fatal:
// the broadcast fails with "Blockhash not found". There is no configuration in
// which devnet is the right answer for these callers.
//
// ── THE RULE ──
// NO SOLANA_RPC_URL FALLBACK. Mainnet variables only, then the public mainnet
// endpoint — rate-limited but CORRECT, and every caller here is expected to
// fail closed on an RPC error rather than treat one as data.

/**
 * Mainnet Solana RPC. Never devnet, whatever SOLANA_RPC_URL says.
 *
 * Callers: the USD ledger's custody reads, both cross-chain rails, the intent
 * release gate, the withdrawal build/broadcast pair, and the in-house
 * aggregator's pool reads. All of them move or account for REAL money whose
 * Solana leg is mainnet Circle USDC (src/lib/ledger/assets.ts).
 */
export function mainnetRpcUrl(): string {
  return (
    process.env.SOLANA_MAINNET_RPC_URL ??
    process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL ??
    "https://api.mainnet-beta.solana.com"
  );
}

/** True when a dedicated endpoint is configured rather than the public one. */
export function hasDedicatedMainnetRpc(): boolean {
  return Boolean(
    process.env.SOLANA_MAINNET_RPC_URL ?? process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL
  );
}
