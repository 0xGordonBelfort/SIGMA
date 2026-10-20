// Pinned profile communities — the up-to-two chips a user shows under their
// bio, behind the profile's ＋ picker and the community room's Pin to
// Profile item.
//
// GET returns the picker's `options` (every community the viewer has joined)
// and their current `pinned` mints, read back from ProfilePinnedCommunity.
// PUT is the single writer, and takes one of two bodies:
//   { mints: [...] }  the profile picker's explicit whole selection
//   { add: mint } / { remove: mint }  the room's one-tap Pin to Profile — a
//       CHANGE, applied by the server to the set committed right now
// Every PUT runs in one interactive transaction behind a per-user advisory
// lock and re-reads the current pins (readPinnedCommunities, the readers'
// own filter) before it writes, so a change never rebuilds the set from a
// stale client snapshot: pinning in a second tab adds to the first tab's pin
// instead of silently replacing it, and a one-tap add onto a full set is
// refused (409 CAP_REACHED) instead of evicting a pin.
//
// The user is ALWAYS the session's (requireUser) — nothing in a request names
// whose profile it changes. You can only pin a community you are currently a
// member of, at most two, only rows of this deployment's Robinhood network
// (the same filter every community reader carries), and never a FAILED
// launch (the directory hides those too).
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
  PINNABLE_LAUNCH_STATUS,
  isPinTableMissing,
  readPinnedCommunities,
  toPinnableCommunity,
} from "@/lib/profile/pinnedCommunities";
import { pinCapWord } from "@/lib/profile/pinCap";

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
      // A FAILED launch is not offered either: it never existed on chain
      // and the directory hides it (PINNABLE_LAUNCH_STATUS).
      where: {
        userId: me.id,
        community: {
          launch: { ...PINNABLE_LAUNCH_STATUS, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
        },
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

const PutSchema = z.union([
  // The profile picker: the whole selection, in profile order.
  z.object({ mints: z.array(z.string().min(1)).max(MAX_PINNED_COMMUNITIES) }).strict(),
  // The room's one-tap item: one change against the committed set.
  z.object({ add: z.string().min(1) }).strict(),
  z.object({ remove: z.string().min(1) }).strict(),
]);

const capMessage = () =>
  `You can pin up to ${pinCapWord(MAX_PINNED_COMMUNITIES)} communities — unpin one from your profile first`;

type PutOutcome =
  | { ok: true; pinned: string[] }
  | { ok: false; code: "NOT_A_MEMBER" }
  | { ok: false; code: "CAP_REACHED"; pinned: string[] };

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

  const change = body;
  let outcome: PutOutcome;
  try {
    outcome = await prisma.$transaction(async (tx): Promise<PutOutcome> => {
      // Every pin write of this user queues here, so the re-read below
      // observes every committed sibling (two tabs, the picker on another
      // device). pg_advisory_XACT_lock, not the session variant:
      // DATABASE_URL points at PgBouncer in transaction-pooling mode, where
      // a session lock would outlive this transaction on a connection that
      // is handed to someone else. Namespaced so pinning never queues behind
      // another route's per-user lock.
      const lockKey = `profile:pins:${me.id}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      // The set committed right now, read with the readers' own filter
      // (member, this network, not FAILED, capped at two).
      const current = (await readPinnedCommunities(me.id, tx)).map((c) => c.mint);

      let next: string[];
      if ("mints" in change) {
        // Order is the profile order; a repeated mint keeps its first slot.
        next = [...new Set(change.mints)];
      } else if ("add" in change) {
        if (current.includes(change.add)) {
          // Already pinned — nothing to change, and nothing to refuse.
          return { ok: true, pinned: current };
        }
        // A one-tap add never evicts another pin to make room: the viewer
        // picks which one goes, from their profile.
        if (current.length >= MAX_PINNED_COMMUNITIES) {
          return { ok: false, code: "CAP_REACHED", pinned: current };
        }
        next = [...current, change.add];
      } else {
        const gone = change.remove;
        // Not pinned (already removed elsewhere) — the set already says so.
        if (!current.includes(gone)) return { ok: true, pinned: current };
        next = current.filter((m) => m !== gone);
      }

      // Every mint must be a community of this network the viewer belongs
      // to right now (and not a FAILED launch). One row per mint comes back
      // (Community.launchId is unique), so a short answer means at least one
      // pick is not theirs to feature. For a one-tap change the kept mints
      // came from the re-read above, so only the added mint can fail here.
      const communities =
        next.length > 0
          ? await tx.community.findMany({
              where: {
                launch: {
                  mint: { in: next },
                  ...PINNABLE_LAUNCH_STATUS,
                  OR: [...ROBINHOOD_NETWORK_FILTER.OR],
                },
                members: { some: { userId: me.id } },
              },
              select: { id: true, launch: { select: { mint: true } } },
            })
          : [];
      if (communities.length !== next.length) {
        return { ok: false, code: "NOT_A_MEMBER" };
      }
      const idByMint = new Map(communities.map((c) => [c.launch.mint, c.id]));

      // Replace the selection this network can see. Rows of the OTHER
      // Robinhood network share this database and stay put, so pinning on
      // beta never clears a production pin.
      await tx.profilePinnedCommunity.deleteMany({
        where: {
          userId: me.id,
          community: { launch: { OR: [...ROBINHOOD_NETWORK_FILTER.OR] } },
        },
      });
      if (next.length > 0) {
        await tx.profilePinnedCommunity.createMany({
          data: next.map((mint, position) => ({
            userId: me.id,
            communityId: idByMint.get(mint)!,
            position,
          })),
          // The lock serializes this user's writes; the unique key on
          // (userId, communityId) stays the in-DB backstop.
          skipDuplicates: true,
        });
      }

      // What the profile will now show — read back, not echoed.
      return {
        ok: true,
        pinned: (await readPinnedCommunities(me.id, tx)).map((c) => c.mint),
      };
    });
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

  if (!outcome.ok) {
    if (outcome.code === "CAP_REACHED") {
      return NextResponse.json(
        {
          error: "CAP_REACHED",
          message: capMessage(),
          pinned: outcome.pinned,
          max: MAX_PINNED_COMMUNITIES,
        },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "NOT_A_MEMBER" }, { status: 403 });
  }

  return NextResponse.json({
    pinned: outcome.pinned,
    provisioned: true,
    max: MAX_PINNED_COMMUNITIES,
  });
}
