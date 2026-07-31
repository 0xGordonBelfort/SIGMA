// Featured (pinned) profile communities — the up-to-two chips a user shows
// under their bio, and the picker behind the profile's ＋ control.
//
// GET returns REAL data: every community the viewer has actually joined
// (CommunityMembership, indexed on userId), shaped exactly like the
// ProfileCommunity chips already rendered by ProfileCommunities.
//
// PUT deliberately DOES NOT PERSIST. There is nowhere to put the selection:
// the schema has Community and CommunityMembership but NO pinned/featured
// relation, and the profile page's `promotedCommunities` is still a
// DEMO_MODE fixture array (src/app/(app)/profile/[username]/page.tsx). Adding
// that column is a migration, and the database is frozen pending founder
// approval. So PUT validates the request fully — shape, the two-item cap, and
// that the viewer is genuinely a member of every mint they picked — and then
// answers 503 NOT_PROVISIONED instead of pretending it saved. The picker
// surfaces that verbatim; nothing in the UI reports a pin that did not happen.
//
// When the migration lands, the only change here is swapping the 503 for the
// write. Everything above it is the real contract.
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/** Profile chips cap at two — the row is built for exactly two side by side.
 *  NOT exported: an App Router route module may only export route handlers and
 *  the known config keys, and Next's generated route type turns any other
 *  value export into a build error. Clients read the cap off the GET response
 *  (`max`) rather than importing it. */
const MAX_PINNED_COMMUNITIES = 2;

interface MeCommunityOption {
  mint: string;
  name: string;
  ticker: string | null;
  imageUrl: string | null;
  memberCount: number;
  creatorHandle: string;
}

export async function GET() {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const memberships = await prisma.communityMembership.findMany({
    where: { userId: me.id },
    orderBy: { createdAt: "desc" },
    select: {
      community: {
        select: {
          memberCount: true,
          launch: {
            select: {
              mint: true,
              name: true,
              ticker: true,
              imageUrl: true,
              // createdBy is nullable — a launch whose wallet never resolved
              // to a Sigma account has no @handle to show.
              createdBy: { select: { username: true } },
            },
          },
        },
      },
    },
  });

  const options: MeCommunityOption[] = memberships
    // A membership whose launch row vanished is not something the user can
    // feature, so it is dropped rather than rendered as a blank chip.
    .filter((m) => m.community?.launch?.mint)
    .map((m) => ({
      mint: m.community.launch.mint,
      name: m.community.launch.name,
      ticker: m.community.launch.ticker ?? null,
      imageUrl: m.community.launch.imageUrl ?? null,
      memberCount: m.community.memberCount,
      creatorHandle: m.community.launch.createdBy?.username ?? "unknown",
    }));

  return NextResponse.json({
    options,
    // Current selection is unreadable until the pin column exists. Empty is
    // the honest answer — NOT a guess at which two to show.
    pinned: [] as string[],
    provisioned: false,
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

  const mints = [...new Set(body.mints)];
  if (mints.length > MAX_PINNED_COMMUNITIES) {
    return NextResponse.json({ error: "TOO_MANY" }, { status: 400 });
  }

  // Validate membership even though nothing is stored — the rule that you can
  // only feature a community you belong to is part of the contract, and
  // wiring it now means the migration flips one branch rather than adding a
  // gate someone has to remember.
  if (mints.length > 0) {
    const owned = await prisma.communityMembership.count({
      where: { userId: me.id, community: { launch: { mint: { in: mints } } } },
    });
    if (owned !== mints.length) {
      return NextResponse.json({ error: "NOT_A_MEMBER" }, { status: 403 });
    }
  }

  // Everything checks out; there is simply nowhere to write it yet.
  return NextResponse.json(
    {
      error: "NOT_PROVISIONED",
      message:
        "Featured communities need a pinned-community column that has not been migrated yet.",
      validated: mints,
    },
    { status: 503 }
  );
}
