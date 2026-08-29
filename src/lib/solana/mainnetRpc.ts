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

/**
 * The endpoint the SIDECAR watchers should connect to.
 *
 * Different rule from mainnetRpcUrl() on purpose. The supervisor
 * (scripts/ops/run-sidecars.sh) hands the watchers a MAINNET endpoint through
 * SOLANA_MAINNET_RPC_URL, which is why that name is consulted FIRST here — it
 * can only ever mean mainnet. SOLANA_RPC_URL is read LAST (it means "whatever
 * this checkout points at", which is devnet by design), so a standalone run
 * that inherits the devnet value still reaches it and is caught loudly by
 * assertSolanaCluster at boot.
 *
 * ── WHY THIS IS NOT A `??` CHAIN ──
 * `??` falls through on null/undefined ONLY. The supervisor exported the
 * override unconditionally, so with SOLANA_MAINNET_RPC_URL unset the watchers
 * received SOLANA_RPC_URL="" — an empty string, which is not nullish. It
 * therefore won the chain, never reached the working public-mainnet default,
 * and `new Connection("")` threw at boot. Both money-path watchers then
 * crash-looped under supervise() forever, which meant REAL deposits that had
 * landed on chain were never credited and locked balances were never released.
 * Empty and unset must mean the same thing here.
 */
export function watcherSolanaRpcUrl(): string {
  // ⚠️ MAINNET VARIABLES FIRST. This used to read SOLANA_RPC_URL first, and
  // that was wrong in the one configuration that actually ships.
  //
  // scripts/ops/run-sidecars.sh does `set -a; source .env; set +a`, which
  // EXPORTS every variable in .env into the supervisor's own environment — and
  // .env pins SOLANA_RPC_URL to DEVNET for the app's DEX. Children therefore
  // INHERIT the devnet value whether or not the supervisor adds an explicit
  // override to their env. Reading it first meant the watchers resolved devnet,
  // assertSolanaCluster threw FATAL, and supervise() restarted them forever.
  //
  // Preferring the unambiguous mainnet names removes that: SOLANA_MAINNET_RPC_URL
  // can only ever mean mainnet, whereas SOLANA_RPC_URL means "whatever this
  // checkout points at", which is devnet by design. SOLANA_RPC_URL is still
  // honoured after them so an operator can point a watcher at a specific
  // endpoint — and if that value is devnet, assertSolanaCluster still refuses
  // loudly at boot rather than scanning the wrong chain.
  for (const candidate of [
    process.env.SOLANA_MAINNET_RPC_URL,
    process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL,
    process.env.SOLANA_RPC_URL,
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL,
  ]) {
    if (candidate && candidate.trim()) return candidate.trim();
  }
  return mainnetRpcUrl();
}
