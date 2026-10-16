// Building a MarketIdentity — the counterparty shown on every marketplace row.
//
// ⚠️ THIS IS THE NAVIGATION CONTRACT. The founder's rule is that every profile
// picture and every @handle on the platform navigates to that user's profile.
// `href` is computed here, once, so no renderer has to re-derive a URL and no
// surface can forget. It is NULL when the wallet belongs to nobody we know,
// and a null href means the row renders a truncated address with NO anchor —
// not a link that goes nowhere.
//
// Most of a real NFT cap table is unresolvable: a mint can land in a wallet we
// have never seen, and Mint.ownerWallet records it as a raw address precisely
// so the catalog has no hole. resolveWalletIdentities' contract matches —
// "unresolved wallets are simply absent from the returned map" — so the
// unresolved case is the normal one, not an error.

import "server-only";

import { prisma } from "@/lib/prisma";
import { getBadgesForUsers } from "@/lib/badges";
import { resolveWalletIdentities, type WalletIdentity } from "@/lib/launchpad/resolveWallets";
import type { UserBadge } from "@/components/org/BadgeIcon";
import type { MarketIdentity } from "./types";

/** `/profile/<handle>` — the one place this URL is spelled for marketplace
 *  surfaces. Matches the app's existing convention (src/lib/terminal/source.ts
 *  `profile: (handle) => \`/profile/${handle}\``). */
export function profileHref(handle: string | null | undefined): string | null {
  return handle ? `/profile/${handle}` : null;
}

/** Shorten an address for display: first 4 and last 4. */
export function shortWallet(addr: string | null | undefined): string {
  if (!addr) return "—";
  return addr.length <= 10 ? addr : `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

/** THE gold check, derived the way the badge row derives it.
 *
 *  ⚠️ There is NO `User.verified` column. Verification on Sigma is not a
 *  boolean a user carries — it is bought, and it arrives as a BADGE with
 *  `goldCheck: true`: the founder entry, or an org the user OWNS (the $99
 *  base subscription buys the check for the org and its owner). Paid $9
 *  member seats get the amber Δ and NO check.
 *
 *  So `verified` must be read off the badge payload rather than stored
 *  alongside it, or the check and the badges beside it could disagree. */
export function isVerified(badges: UserBadge[] | undefined): boolean {
  return !!badges?.some((b) => b.goldCheck);
}

/** An identity for a wallet nobody has claimed. */
export function anonymousIdentity(wallet: string | null): MarketIdentity {
  return {
    handle: null,
    displayName: null,
    avatarUrl: null,
    wallet,
    verified: false,
    badges: [],
    href: null,
  };
}

/**
 * Resolve many wallets to navigable identities in two queries total.
 *
 * One batch for wallet → user (resolveWalletIdentities), one for the badge
 * payloads, then assembled in memory. Badges are decoration: a badge outage
 * returns identities with empty badge arrays rather than failing the table,
 * which is the rule getCollections already follows.
 */
export async function identitiesForWallets(
  wallets: (string | null | undefined)[]
): Promise<Map<string, MarketIdentity>> {
  const clean = [...new Set(wallets.filter((w): w is string => !!w))];
  const out = new Map<string, MarketIdentity>();
  if (clean.length === 0) return out;

  let resolved = new Map<string, WalletIdentity>();
  try {
    resolved = await resolveWalletIdentities(clean);
  } catch {
    // Chain of fallbacks ends here: every wallet renders as an address.
  }

  const userIds = [...new Set([...resolved.values()].map((r) => r.userId))];
  let badges = new Map<string, UserBadge[]>();
  if (userIds.length > 0) {
    try {
      badges = await getBadgesForUsers(userIds);
    } catch {
      /* decoration only */
    }
  }

  for (const w of clean) {
    const hit = resolved.get(w);
    if (!hit) {
      out.set(w, anonymousIdentity(w));
      continue;
    }
    out.set(w, {
      handle: hit.handle,
      displayName: hit.displayName,
      avatarUrl: hit.avatarUrl,
      wallet: w,
      verified: isVerified(badges.get(hit.userId)),
      badges: badges.get(hit.userId) ?? [],
      href: profileHref(hit.handle),
    });
  }
  return out;
}

/** An identity straight from a User row, for rows keyed by user rather than
 *  wallet (a collection's creator, an auction bidder, an offer's bidder). */
export async function identityForUser(userId: string): Promise<MarketIdentity | null> {
  const u = await prisma.user
    .findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        embeddedWalletAddress: true,
        walletAddress: true,
      },
    })
    .catch(() => null);
  if (!u) return null;
  let badges: UserBadge[] = [];
  try {
    badges = (await getBadgesForUsers([u.id])).get(u.id) ?? [];
  } catch {
    /* decoration only */
  }
  return {
    handle: u.username,
    displayName: u.displayName,
    avatarUrl: u.avatarUrl,
    wallet: u.embeddedWalletAddress ?? u.walletAddress ?? null,
    verified: isVerified(badges),
    badges,
    href: profileHref(u.username),
  };
}

/** Batch form of identityForUser. */
export async function identitiesForUsers(
  userIds: string[]
): Promise<Map<string, MarketIdentity>> {
  const ids = [...new Set(userIds.filter(Boolean))].slice(0, 200);
  const out = new Map<string, MarketIdentity>();
  if (ids.length === 0) return out;

  const [users, badges] = await Promise.all([
    prisma.user
      .findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          embeddedWalletAddress: true,
          walletAddress: true,
        },
      })
      .catch(() => []),
    getBadgesForUsers(ids).catch(() => new Map<string, UserBadge[]>()),
  ]);

  for (const u of users) {
    out.set(u.id, {
      handle: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      wallet: u.embeddedWalletAddress ?? u.walletAddress ?? null,
      verified: isVerified(badges.get(u.id)),
      badges: badges.get(u.id) ?? [],
      href: profileHref(u.username),
    });
  }
  return out;
}
