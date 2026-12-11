// Which Wallet rows the USD ledger is a claim over.
//
// The USD balance is a ledger claim over USDC sitting in a wallet Sigma's app
// signs for: the user's Privy embedded wallet (or, if the gas layer ever lands
// on 4337, its smart account). A wallet the user LINKED from outside, such as
// Phantom, Backpack or MetaMask proven by a signature
// (src/lib/wallets/externalLink.ts), is provider EXTERNAL. It proves the
// wallet belongs to this account. It is not custody: the user can move its
// funds at any moment without Sigma seeing an outflow.
//
// So every money path that reads Wallet rows to decide where funds sit, whom a
// transfer credits, or which wallet sends, filters with LEDGER_WALLET_WHERE:
//
//   • scripts/usdc-deposit-watcher.ts: a transfer INTO a linked wallet is not
//     a deposit. The watcher sees inflows only, so crediting one would book a
//     balance that the next outflow, invisible to it, never debits. Moving the
//     same USDC back and forth between two linked wallets would credit it again
//     every time.
//   • src/lib/ledger/reconcile.ts and /api/ledger/custody: custody is what the
//     ledger can lean on, so a linked wallet's balance is not counted.
//   • src/lib/wallets/resolve.ts resolveWallet(): the withdrawal source, the
//     intent sender and recipient and the referral wallet are never a linked
//     wallet.
//   • /api/positions: fills land in the ledger wallet, never a linked one.
//
// Identity reads (token gates, the EVM launch record, collectibles, the
// royalty creator check, the payout-address attestation in /api/me) keep
// reading every row: a proven linked wallet IS the user's for those.
//
// scripts/verify-wallet-link.ts pins each fenced site, so a new money reader
// that forgets the filter has to be added there on purpose.

/** Spread into a `prisma.wallet` where clause on every money path. */
export const LEDGER_WALLET_WHERE = { provider: { not: "EXTERNAL" } } as const;

/** The deposit watcher's lease row (scripts/usdc-deposit-watcher.ts). */
export const DEPOSIT_WATCHER_LEASE_NAME = "usdc-deposit-watcher";

/**
 * Leads the lease holder of every deposit watcher that applies
 * LEDGER_WALLET_WHERE. An older watcher credits every Wallet row, linked ones
 * included, so the link route refuses to write an EXTERNAL row while a live
 * lease is held by a watcher without this mark. Restarting the watcher from
 * a build that has the fence lifts the refusal on its next lease renewal.
 */
export const DEPOSIT_WATCHER_FENCE_MARK = "xf1-";

/**
 * Whether a deposit watcher lease, as read from the WatcherLease row, belongs
 * to a running watcher that would credit linked wallets. Null (never ran) and
 * expired leases are not running watchers.
 */
export function unfencedWatcherIsLive(
  lease: { holder: string; expiresAt: Date } | null,
  now: Date
): boolean {
  if (!lease) return false;
  if (lease.expiresAt.getTime() <= now.getTime()) return false;
  return !lease.holder.startsWith(DEPOSIT_WATCHER_FENCE_MARK);
}
