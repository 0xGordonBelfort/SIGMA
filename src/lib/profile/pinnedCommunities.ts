// Pinned profile communities — the up-to-two community chips a user shows
// under their bio (ProfilePinnedCommunity, item 9).
//
// PUT /api/me/communities is the single writer. Everything that READS a pin
// set goes through readPinnedCommunities below — the picker (GET), the
// profile strip, the room's Pin to Profile item AND the writer itself (which
// re-reads the current set under a per-user lock before applying a change) —
// so none of them can disagree about which communities a user has pinned.
//
// A community is pinnable while its launch is of this deployment's Robinhood
// network and did not FAIL (the directory's own rule, discovery.ts): a
// FAILED launch never existed on chain and is hidden from the feed, so it is
// never offered, accepted, or shown as a chip.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { MAX_PINNED_COMMUNITIES } from "@/lib/profile/pinCap";

// The profile row is built for exactly two chips side by side. The cap is
// enforced in the writer (Postgres cannot cap rows per user as a column
// constraint) and again on every read below.
export { MAX_PINNED_COMMUNITIES };

/** The launch-status half of "pinnable" — every pin reader and the writer's
 *  membership check spread it into their `launch` filter beside the literal
 *  Robinhood network filter (scripts/verify-robinhood-network.ts §4 reads
 *  each where for ROBINHOOD_NETWORK_FILTER by name, so the network half
 *  stays written out at every site). */
export const PINNABLE_LAUNCH_STATUS = {
  status: { not: "FAILED" as const },
} satisfies Prisma.TokenLaunchWhereInput;

/** One community as the picker and the profile chips render it. */
export interface PinnableCommunity {
  mint: string;
  name: string;
  ticker: string | null;
  imageUrl: string | null;
  memberCount: number;
  /** The launch creator's Sigma account — null when the launch wallet never
   *  resolved to one (no badges to look up). */
  creatorId: string | null;
  creatorHandle: string;
}

/** The Community fields every PinnableCommunity is built from. */
export const PINNABLE_COMMUNITY_SELECT = {
  memberCount: true,
  launch: {
    select: {
      mint: true,
      name: true,
      ticker: true,
      imageUrl: true,
      // createdBy is nullable — a launch whose wallet never resolved to a
      // Sigma account has no @handle to show.
      createdBy: { select: { id: true, username: true } },
    },
  },
} satisfies Prisma.CommunitySelect;

export function toPinnableCommunity(
  c: Prisma.CommunityGetPayload<{ select: typeof PINNABLE_COMMUNITY_SELECT }>
): PinnableCommunity {
  return {
    mint: c.launch.mint,
    name: c.launch.name,
    ticker: c.launch.ticker ?? null,
    imageUrl: c.launch.imageUrl ?? null,
    memberCount: c.memberCount,
    creatorId: c.launch.createdBy?.id ?? null,
    creatorHandle: c.launch.createdBy?.username ?? "unknown",
  };
}

/**
 * The user's pinned communities, in profile order, at most two.
 *
 * A pin shows only while the user is still a member, so leaving a community
 * drops its chip without the leave route touching this table. The Robinhood
 * network filter rides the launch relation, as every community reader's does:
 * one database serves both Robinhood networks, so a testnet community pinned
 * on beta never shows on production.
 *
 * `db` is the client to read through — the writer passes its transaction so
 * the set it changes is the one committed right now, read with this exact
 * filter.
 *
 * Throws what Prisma throws; callers decide what isPinTableMissing means for
 * them.
 */
export async function readPinnedCommunities(
  userId: string,
  db: Prisma.TransactionClient = prisma
): Promise<PinnableCommunity[]> {
  const rows = await db.profilePinnedCommunity.findMany({
    where: {
      userId,
      community: {
        members: { some: { userId } },
        launch: { ...PINNABLE_LAUNCH_STATUS, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
      },
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    take: MAX_PINNED_COMMUNITIES,
    select: { community: { select: PINNABLE_COMMUNITY_SELECT } },
  });
  return rows.map((r) => toPinnableCommunity(r.community));
}

/** P2021 = table missing, P2022 = column missing, P1014 = the model's
 *  underlying table is gone: the pin table is not provisioned in this
 *  database. Anything else is a real fault and keeps bubbling up. */
export function isPinTableMissing(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    (err.code === "P2021" || err.code === "P2022" || err.code === "P1014")
  );
}
