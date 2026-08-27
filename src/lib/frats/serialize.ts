// Server-side Frat serializer — the wire shape the /api/frats routes
// return. Deliberately NOT the client FratVM: art fields (artSeed/motif/
// hue) are procedural and derived client-side by the adapter in
// lib/frats/store.ts (fratFromServer), exactly like the demo cohort
// derives its own. Keeping paint out of the API keeps this module
// importable from route handlers without dragging client code in.

import type { Prisma } from "@prisma/client";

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
};

export type SerializedFrat = {
  id: string;
  name: string;
  tagline: string;
  imageUrl: string | null;
  bannerUrl: string | null;
  creatorHandle: string;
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
    })),
  };
}
