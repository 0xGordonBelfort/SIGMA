// GET /api/conversations/unread-count — how many of the viewer's DM threads
// have an unread newest message (from the other person, newer than the viewer's
// read cursor). Drives the Messages nav badge, mirroring the notifications one.
//
// Auth posture deliberately mirrors /api/notifications/unread-count: an
// anonymous caller gets 200 {count: 0, authenticated: false}, NOT a 401. Both
// badges are mounted on every page including the no-auth preview routes, and
// two different failure shapes for the same widget only bought console noise.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ count: 0, authenticated: false });

  // Counted in Postgres, not in JS. This runs every 30s per client, and the
  // previous shape (findMany over EVERY participant row + a nested take:1
  // message per conversation, folded in JS) shipped one row per thread the
  // viewer is in on every tick. The LATERAL rides the
  // DirectMessage(conversationId, createdAt) index, so each thread's newest
  // message is a single-row backwards index scan and only the integer comes
  // back. Predicate is identical to the old fold: newest message exists, is
  // from someone else, and is newer than the read cursor (null = never read).
  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    SELECT COUNT(*)::int AS count
    FROM "ConversationParticipant" p
    JOIN LATERAL (
      SELECT m."senderId", m."createdAt"
      FROM "DirectMessage" m
      WHERE m."conversationId" = p."conversationId"
      ORDER BY m."createdAt" DESC
      LIMIT 1
    ) newest ON TRUE
    WHERE p."userId" = ${me.id}
      AND newest."senderId" <> ${me.id}
      AND (p."lastReadAt" IS NULL OR newest."createdAt" > p."lastReadAt")
  `;

  return NextResponse.json({ count: rows[0]?.count ?? 0, authenticated: true });
}
