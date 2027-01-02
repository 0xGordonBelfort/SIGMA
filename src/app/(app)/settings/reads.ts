// What both of the page's layouts ask the database for. A desktop is handed the two at once
// (rewards/phone/TwoLayouts), so each of these is one read a request.

import { cache } from "react";
import type { OtherAccount } from "@/components/settings/phone/OtherAccounts";
import { prisma } from "@/lib/prisma";
import type { OwnedOrg } from "./SubscriptionsPanel";
import type { ReminderRow } from "./useNotifSettings";

/** Orgs the viewer OWNS — they pay $99 base + $9/seat. Each row carries its current ACTIVE
 *  team-member list. */
export const ownedOrgsOf = cache(async (userId: string): Promise<OwnedOrg[]> => {
  const rows = await prisma.organization.findMany({
    where: { ownerId: userId },
    include: {
      members: {
        where: { status: "ACTIVE" },
        include: {
          user: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatarUrl: true,
            },
          },
        },
        orderBy: { addedAt: "desc" },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((o) => ({
    id: o.id,
    slug: o.slug,
    name: o.name,
    badgeUrl: o.badgeUrl,
    status: o.status,
    currentPeriodEndIso: o.currentPeriodEnd
      ? o.currentPeriodEnd.toISOString()
      : null,
    members: o.members.map((m) => ({
      id: m.id,
      userId: m.user.id,
      username: m.user.username,
      displayName: m.user.displayName,
      avatarUrl: m.user.avatarUrl,
      addedAtIso: m.addedAt.toISOString(),
    })),
  }));
});

/** Per-followee notification preferences ("reminders"): whose posts ring for the viewer. */
export const remindersOf = cache(async (userId: string): Promise<ReminderRow[]> => {
  const rows = await prisma.follow.findMany({
    where: {
      followerId: userId,
      notifyOn: { in: ["POSTS", "POSTS_AND_REPLIES"] },
    },
    include: {
      following: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return rows.map((r) => ({
    id: r.following.id,
    username: r.following.username,
    displayName: r.following.displayName,
    avatarUrl: r.following.avatarUrl,
    notifyOn: r.notifyOn as "POSTS" | "POSTS_AND_REPLIES",
  }));
});

/** Their other accounts on Sigma (the ones they switch to), with the wallet Sigma made for each. An
 *  address that somebody typed into a profile is not one that money is sent to. */
export const otherAccountsOf = cache(async (userId: string): Promise<OtherAccount[]> => {
  const rows = await prisma.linkedAccount.findMany({
    where: { ownerId: userId, NOT: { linkedUserId: userId } },
    orderBy: { lastUsedAt: "desc" },
    // Never the whole row: it holds the key to the other account's session.
    select: { linked: { select: { username: true, displayName: true, avatarUrl: true, embeddedWalletAddress: true } } },
  });
  return rows.map(({ linked: { embeddedWalletAddress, ...who } }) => ({ ...who, wallet: embeddedWalletAddress }));
});

/** The X account linked to them, for the phone's Connect apps drawer. */
export const xHandleOf = cache(async (userId: string): Promise<string | null> => {
  const linked = await prisma.xAccount.findUnique({
    where: { userId },
    select: { handle: true, revokedAt: true },
  });
  return linked && !linked.revokedAt ? linked.handle : null;
});
