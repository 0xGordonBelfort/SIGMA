// GET /api/rooms/[roomKey]/bans — the room owner's list of LIVE bans (RoomBan
// rows with liftedAt null), for the Unban control. Owner only: anyone else,
// signed in, gets 403 NOT_ADMIN. Unban itself is the messages PATCH
// ({action:"unban", userId}), which sets liftedAt — a ban row is never
// deleted, so a lifted one simply stops appearing here.
//
// The room answers exactly as the messages route does before ownership is
// asked: 400 BAD_ROOM_KEY, 401 UNAUTHORIZED, 404 NOT_FOUND for a room with no
// entity, 409 CHAT_DISABLED for a community whose creator turned chat off.
// Market (m-) and pre-sale (p-) comments have no owner and no bans: 403.
// The scope is canonical (lib/rooms/roomKey banScope), so sq-<id> and s-<id>
// list the same bans.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { banScope, parseRoomKey, type RoomRef } from "@/lib/rooms/roomKey";
import { canonicalRoomRef, findExternalCommunity } from "@/lib/communities/externalCommunity";
import { safeDecodeURIComponent } from "@/lib/safeDecode";

export const dynamic = "force-dynamic";

const LIST_MAX = 500;

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

/** The room's owner — the same one the messages route's resolveAccess names
 *  (community = launch creator, frat = creator, collection = creator). */
async function roomOwner(
  ref: RoomRef
): Promise<{ found: false } | { found: true; chatOff: boolean; ownerId: string | null }> {
  if (ref.kind === "market" || ref.kind === "presale") {
    return { found: true, chatOff: false, ownerId: null };
  }
  if (ref.kind === "collection") {
    const row = await prisma.collection.findUnique({
      where: { id: ref.collectionId },
      select: { createdById: true },
    });
    return row ? { found: true, chatOff: false, ownerId: row.createdById } : { found: false };
  }
  if (ref.kind === "frat") {
    const row = await prisma.frat.findUnique({
      where: { id: ref.fratId },
      select: { creatorId: true },
    });
    return row ? { found: true, chatOff: false, ownerId: row.creatorId } : { found: false };
  }
  const row = await prisma.community.findFirst({
    where: { launch: { mint: ref.mint } },
    select: { chatEnabled: true, launch: { select: { createdById: true } } },
  });
  if (row) return { found: true, chatOff: !row.chatEnabled, ownerId: row.launch.createdById };
  // An external community (beta item 21): open room, its creator moderates.
  const external = await findExternalCommunity(ref.mint);
  return external ? { found: true, chatOff: false, ownerId: external.createdById } : { found: false };
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ roomKey: string }> }
) {
  const { roomKey } = await params;
  const parsed = parseRoomKey(safeDecodeURIComponent(roomKey));
  if (!parsed) return bad("BAD_ROOM_KEY");
  const ref = await canonicalRoomRef(parsed);

  let user;
  try {
    user = await requireUser();
  } catch {
    return bad("UNAUTHORIZED", 401);
  }

  const rl = await rateLimit(`rooms:bans:${user.id}`, { max: 30, windowMs: 60 * 1000 });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  const owner = await roomOwner(ref);
  if (!owner.found) return bad("NOT_FOUND", 404);
  if (owner.chatOff) return bad("CHAT_DISABLED", 409);
  const scope = banScope(ref);
  if (!scope || owner.ownerId === null || owner.ownerId !== user.id) {
    return bad("NOT_ADMIN", 403);
  }

  const rows = await prisma.roomBan.findMany({
    where: { scope, liftedAt: null },
    orderBy: { createdAt: "desc" },
    take: LIST_MAX,
    select: {
      userId: true,
      reason: true,
      createdAt: true,
      user: { select: { username: true, displayName: true, avatarUrl: true } },
    },
  });

  return NextResponse.json({
    ok: true,
    bans: rows.map((b) => ({
      userId: b.userId,
      handle: b.user.username,
      displayName: b.user.displayName || b.user.username,
      avatarUrl: b.user.avatarUrl,
      reason: b.reason,
      createdAt: b.createdAt.toISOString(),
    })),
  });
}
