// Pinned profile communities — the up-to-two chips a user shows under their
// bio, behind the profile's ＋ picker and the community room's Pin to
// Profile item.
//
// GET returns the picker's `options` (every community the viewer has joined)
// and their current `pinned` mints, read back from ProfilePinnedCommunity.
// PUT is the single writer: it replaces the viewer's whole selection.
//
// The user is ALWAYS the session's (requireUser) — nothing in a request names
// whose profile it changes. You can only pin a community you are currently a
// member of, at most two, and only rows of this deployment's Robinhood
// network (the same filter every community reader carries).
//
// Where the pin table is not provisioned (P2021 / P2022 / P1014) GET answers
// `provisioned: false` with an empty selection and PUT answers 503
// NOT_PROVISIONED — the picker says "not saved" and the room offers no item,
// so nothing reports a pin that did not happen.
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import {
  MAX_PINNED_COMMUNITIES,
  PINNABLE_COMMUNITY_SELECT,
  isPinTableMissing,
  readPinnedCommunities,
  toPinnableCommunity,
} from "@/lib/profile/pinnedCommunities";

export async function GET() {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const [memberships, pins] = await Promise.all([
    prisma.communityMembership.findMany({
      // ⚠️ THE ROBINHOOD NETWORK FILTER, THROUGH THE COMMUNITY'S LAUNCH. One
      // database serves both Robinhood networks (src/lib/launchpad/
      // evmNetwork.ts), so a membership of a testnet community would offer a
      // production profile a chip for a token whose contract has no code on
      // mainnet. The directory (discovery.ts) filters the same way;
      // scripts/verify-robinhood-network.ts §4 scans communityMembership
      // .findMany for it since 2026-10-17.
      where: {
        userId: me.id,
        community: { launch: { OR: [...ROBINHOOD_NETWORK_FILTER.OR] } },
      },
      orderBy: { createdAt: "desc" },
      select: { community: { select: PINNABLE_COMMUNITY_SELECT } },
    }),
    readPinnedCommunities(me.id).then(
      (rows) => ({ provisioned: true, mints: rows.map((r) => r.mint) }),
      (err: unknown) => {
        if (!isPinTableMissing(err)) throw err;
        return { provisioned: false, mints: [] as string[] };
      }
    ),
  ]);

  const options = memberships
    // A membership whose launch row vanished is not something the user can
    // pin, so it is dropped rather than rendered as a blank chip.
    .filter((m) => m.community?.launch?.mint)
    .map((m) => {
      // creatorId stays server-side — the picker renders the handle alone.
      const { creatorId: _creatorId, ...option } = toPinnableCommunity(m.community);
      return option;
    });

  return NextResponse.json({
    options,
    pinned: pins.mints,
    provisioned: pins.provisioned,
    max: MAX_PINNED_COMMUNITIES,
  });
}

const PutSchema = z.object({
  mints: z.array(z.string().min(1)).max(MAX_PINNED_COMMUNITIES),
});

export async function PUT(req: Request) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: z.infer<typeof PutSchema>;
  try {
    body = PutSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Order is the profile order; a repeated mint keeps its first slot.
  const mints = [...new Set(body.mints)];

  // Every mint must be a community of this network the viewer belongs to
  // right now. One row per mint comes back (Community.launchId is unique),
  // so a short answer means at least one pick is not theirs to feature.
  const communities =
    mints.length > 0
      ? await prisma.community.findMany({
          where: {
            launch: { mint: { in: mints }, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
            members: { some: { userId: me.id } },
          },
          select: { id: true, launch: { select: { mint: true } } },
        })
      : [];
  if (communities.length !== mints.length) {
    return NextResponse.json({ error: "NOT_A_MEMBER" }, { status: 403 });
  }
  const idByMint = new Map(communities.map((c) => [c.launch.mint, c.id]));

  try {
    await prisma.$transaction([
      // Replace the selection this network can see. Rows of the OTHER
      // Robinhood network share this database and stay put, so pinning on
      // beta never clears a production pin.
      prisma.profilePinnedCommunity.deleteMany({
        where: {
          userId: me.id,
          community: { launch: { OR: [...ROBINHOOD_NETWORK_FILTER.OR] } },
        },
      }),
      prisma.profilePinnedCommunity.createMany({
        data: mints.map((mint, position) => ({
          userId: me.id,
          communityId: idByMint.get(mint)!,
          position,
        })),
        // Two overlapping saves of the same pick race on (userId,
        // communityId); the read caps at two either way.
        skipDuplicates: true,
      }),
    ]);
  } catch (err) {
    if (!isPinTableMissing(err)) throw err;
    return NextResponse.json(
      {
        error: "NOT_PROVISIONED",
        message: "Pinned communities aren't available in this database yet.",
      },
      { status: 503 }
    );
  }

  return NextResponse.json({
    pinned: mints,
    provisioned: true,
    max: MAX_PINNED_COMMUNITIES,
  });
}
