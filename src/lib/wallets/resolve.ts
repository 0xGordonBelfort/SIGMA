import "server-only";

// Server-side wallet resolution — the seam that lets ~127 call sites migrate
// off User.embeddedWalletAddress one at a time instead of in one deploy.
//
// MIGRATION CONTRACT
// During phases 3-5 this UNIONS the new Wallet table with the legacy columns,
// preferring Wallet. That is deliberate, not defensive sloppiness: if the
// backfill missed a user, a Wallet-only read would silently return null, and a
// null wallet address does not throw anywhere in this codebase — it just drops
// the user out of diamond accrual, bounty payouts, super chats, whitelist
// checks and referral attribution, with nothing in any log. The union is
// removed only after the reconcile query in 002-wallet-backfill.sql returns
// zero for a full release cycle.

import { prisma } from "@/lib/prisma";
import {
  caip2For,
  canonicalAddress,
  chainForCaip2,
  type SigmaChain,
} from "@/lib/wallets/chains";
import { LEDGER_WALLET_WHERE } from "@/lib/wallets/custody";

/** Ordering used when a user somehow holds several wallets on one chain.
 *
 *  In application code, NOT as a SQL `ORDER BY provider`: Postgres sorts an
 *  enum by DECLARATION order, so a SQL sort would silently change meaning if
 *  anyone reorders the enum in schema.prisma. Getting this backwards repoints
 *  payouts, so it is pinned here explicitly. */
const PROVIDER_RANK: Record<string, number> = {
  SMART_ACCOUNT: 0, // if 4337 is in play, the smart account is what holds funds
  PRIVY_EMBEDDED: 1,
  EXTERNAL: 2,
};

export type ResolvedWallet = {
  address: string;
  chain: SigmaChain;
  provider: string;
  isPrimary: boolean;
  /** True when this came from the legacy User columns, not the Wallet table. */
  legacy: boolean;
};

/**
 * The address Sigma should use for this user on this chain, or null.
 */
export async function resolveWallet(
  userId: string,
  chain: SigmaChain
): Promise<ResolvedWallet | null> {
  // LEDGER_WALLET_WHERE: every caller is a money path (the withdrawal source,
  // the intent sender and recipient, the referral wallet), and a wallet the
  // user linked from outside is never one. Without it a linked MetaMask would
  // win whenever the chain had no primary yet. See src/lib/wallets/custody.ts.
  const rows = await prisma.wallet.findMany({
    where: { ...LEDGER_WALLET_WHERE, userId, caip2: caip2For(chain) },
  });

  if (rows.length > 0) {
    const best = [...rows].sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      const rank =
        (PROVIDER_RANK[a.provider] ?? 99) - (PROVIDER_RANK[b.provider] ?? 99);
      if (rank !== 0) return rank;
      return a.createdAt.getTime() - b.createdAt.getTime();
    })[0];
    return {
      address: best.address,
      chain,
      provider: best.provider,
      isPrimary: best.isPrimary,
      legacy: false,
    };
  }

  // Legacy fallback — Solana only, because the legacy columns only ever held
  // Solana addresses. An EVM chain with no Wallet row genuinely has no address.
  if (chain !== "solana") return null;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { embeddedWalletAddress: true, walletAddress: true },
  });
  // A legacy column can hold a LINKED wallet: Change wallet address may pair
  // a proven Phantom as the payout address, and /api/me mirrors it into
  // embeddedWalletAddress. That pairing redirects payouts; it must not make
  // the linked wallet a money-path sender through this fallback, so a column
  // that names one of the user's EXTERNAL rows is skipped.
  const linked = new Set(
    (
      await prisma.wallet.findMany({
        where: { userId, caip2: caip2For(chain), provider: "EXTERNAL" },
        select: { address: true },
      })
    ).map((w) => w.address)
  );
  const embedded =
    user?.embeddedWalletAddress && !linked.has(user.embeddedWalletAddress)
      ? user.embeddedWalletAddress
      : null;
  const external =
    user?.walletAddress && !linked.has(user.walletAddress) ? user.walletAddress : null;
  const legacyAddress = embedded || external;
  if (!legacyAddress) return null;

  return {
    address: legacyAddress,
    chain: "solana",
    provider: embedded ? "PRIVY_EMBEDDED" : "EXTERNAL",
    isPrimary: true,
    legacy: true,
  };
}

/** Every chain this user has an address on. */
export async function resolveAllWallets(
  userId: string
): Promise<ResolvedWallet[]> {
  const rows = await prisma.wallet.findMany({ where: { userId } });
  const out: ResolvedWallet[] = [];
  for (const r of rows) {
    const chain = chainForCaip2(r.caip2);
    if (!chain) continue; // a chain we no longer support; ignore rather than throw
    out.push({
      address: r.address,
      chain,
      provider: r.provider,
      isPrimary: r.isPrimary,
      legacy: false,
    });
  }
  if (!out.some((w) => w.chain === "solana")) {
    const sol = await resolveWallet(userId, "solana");
    if (sol) out.push(sol);
  }
  return out;
}

/**
 * Reverse lookup: which user owns this address on this chain.
 *
 * Canonicalises before querying — an EVM address is stored lowercase, so a
 * caller passing the checksummed display form would otherwise match nothing
 * and silently fail to attribute a deposit or a payout.
 */
export async function resolveUserIdByAddress(
  chain: SigmaChain,
  address: string
): Promise<string | null> {
  const canonical = canonicalAddress(chain, address);
  const row = await prisma.wallet.findUnique({
    where: { caip2_address: { caip2: caip2For(chain), address: canonical } },
    select: { userId: true },
  });
  if (row) return row.userId;

  if (chain !== "solana") return null;
  const user = await prisma.user.findFirst({
    where: {
      OR: [
        { embeddedWalletAddress: canonical },
        { walletAddress: canonical },
      ],
    },
    select: { id: true },
  });
  return user?.id ?? null;
}
