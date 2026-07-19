// Batch wallet → Sigma identity resolution.
//
// The holders, trades and callouts tables all render "wallet + @handle + badges"
// rows, and each row's wallet may belong to a Sigma user or to nobody. Existing
// code only ever resolved ONE wallet at a time (src/lib/communities/gate.ts,
// src/lib/points.ts, src/lib/feed/scoring.ts), which would be N+1 across a table.
//
// A Solana wallet can sit in either of two columns on User — `embeddedWalletAddress`
// (the Privy-managed Sigma Wallet, the primary) or `walletAddress` (the legacy
// external wallet kept for pre-Privy accounts). Both are @unique. The other
// address columns (bitcoin/ethereum/dogecoin) are display-only for other chains
// and are deliberately NOT searched.
//
// Unresolved wallets are simply absent from the returned map — callers render the
// truncated address instead of inventing a handle.

import { prisma } from "@/lib/prisma";

export interface WalletIdentity {
  userId: string;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** User.greenDiamonds — the real spendable diamond balance. */
  diamonds: number;
}

/**
 * Resolve many wallet addresses to Sigma identities in ONE query.
 * @returns map keyed by wallet address; missing key = no Sigma user owns it.
 */
/** Hard cap on one batch. Callers page their tables well below this; an
 *  unbounded `{ in: [...] }` built from client-supplied input would be a cheap
 *  way to make Postgres do arbitrary work. Mirrors the /api/badges/by-handle
 *  cap. */
const MAX_WALLETS = 200;
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function resolveWalletIdentities(
  wallets: string[]
): Promise<Map<string, WalletIdentity>> {
  const out = new Map<string, WalletIdentity>();
  // Validate before querying: anything that isn't a base58 address cannot match
  // a wallet column, so it's pure query weight.
  const unique = [...new Set(wallets.filter((w) => w && BASE58_RE.test(w)))].slice(
    0,
    MAX_WALLETS
  );
  if (unique.length === 0) return out;

  const users = await prisma.user
    .findMany({
      where: {
        OR: [
          { embeddedWalletAddress: { in: unique } },
          { walletAddress: { in: unique } },
        ],
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        greenDiamonds: true,
        embeddedWalletAddress: true,
        walletAddress: true,
      },
    })
    .catch(() => []);

  for (const u of users) {
    const identity: WalletIdentity = {
      userId: u.id,
      handle: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      // Number()-wrapped: BigInt post-migration; identities are JSON-serialized.
      diamonds: Number(u.greenDiamonds),
    };
    // A user may match on either column; index both so lookups by whichever
    // address the trade was signed with succeed.
    for (const addr of [u.embeddedWalletAddress, u.walletAddress]) {
      if (addr && unique.includes(addr)) out.set(addr, identity);
    }
  }
  return out;
}
