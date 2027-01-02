// Server-side Frat serializer — the wire shape the /api/frats routes
// return. Deliberately NOT the client FratVM: art fields (artSeed/motif/
// hue) are procedural and derived client-side by the adapter in
// lib/frats/store.ts (fratFromServer), exactly like the demo cohort
// derives its own. Keeping paint out of the API keeps this module
// importable from route handlers without dragging client code in.

import type { Prisma } from "@prisma/client";
import type { UserBadge } from "@/components/org/BadgeIcon";

export type FratWithMembers = Prisma.FratGetPayload<{
  include: {
    members: {
      include: {
        user: {
          select: { username: true; displayName: true; avatarUrl: true };
        };
      };
    };
  };
}>;

export type SerializedFratMember = {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  founder: boolean;
  /** The registered account behind this row, when the handle resolved to one.
   *  IDENTITY LIVES HERE, NOT IN `handle`: FratMember.handle is written once at
   *  roster time and never rewritten, so a member who renames themselves keeps
   *  a stale handle forever. Anything deciding who someone IS must compare this. */
  userId: string | null;
  /** That account's name today: what their profile is found by. */
  username: string | null;
  /** What they wear beside their name, where it was asked for (./badges). */
  badges?: UserBadge[];
};

export type SerializedFrat = {
  id: string;
  name: string;
  tagline: string;
  imageUrl: string | null;
  bannerUrl: string | null;
  creatorHandle: string;
  /** The frat's owner, by id. `creatorHandle` is the FOUNDER row's frozen
   *  handle and drifts the moment that person renames; this is Frat.creatorId,
   *  which is also what every server-side admin check uses. */
  creatorId: string;
  subscriberGated: boolean;
  payoutsEnabled: boolean;
  linkedMint: string | null;
  ageDays: number;
  createdAt: string;
  members: SerializedFratMember[];
};

export function serializeFrat(f: FratWithMembers): SerializedFrat {
  const founderRow = f.members.find((m) => m.role === "FOUNDER");
  return {
    id: f.id,
    name: f.name,
    tagline: f.tagline ?? "",
    imageUrl: f.imageUrl,
    bannerUrl: f.bannerUrl,
    creatorHandle: founderRow?.handle ?? "",
    creatorId: f.creatorId,
    subscriberGated: f.subscriberGated,
    payoutsEnabled: f.payoutsEnabled,
    linkedMint: f.linkedMint,
    ageDays: Math.max(
      0,
      Math.floor((Date.now() - f.createdAt.getTime()) / 86_400_000)
    ),
    createdAt: f.createdAt.toISOString(),
    members: f.members.map((m) => ({
      handle: m.handle,
      // Registered accounts render their live identity; unresolved
      // handles (demo cast / pre-signup teammates) fall back to the
      // handle itself so rows never render blank.
      displayName: m.user?.displayName || m.user?.username || m.handle,
      avatarUrl: m.user?.avatarUrl ?? null,
      founder: m.role === "FOUNDER",
      userId: m.userId,
      username: m.user?.username ?? null,
    })),
  };
}
