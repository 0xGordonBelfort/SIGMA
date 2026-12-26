// GET /api/users/[username]/book
//
// What a profile on a phone lists of somebody: what they hold, what they closed,
// what they bought and sold, what they launched (lib/profile/book.ts).
//
// ⚠️ THE SAME ROWS FOR EVERYBODY, the person themself included: what is on a chain
// is anybody's to see (founder, 2026-10-09). The perps alone go by the reader, as
// the Perps page's own list of holders does: a private account's are for the people
// who follow it, and a block closes them both ways. Do not add anything here that
// is one reader's alone: their cash is GET /api/me/history, and nobody's margin is
// anywhere in it.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { viewerMayOpenPost } from "@/lib/posts";
import { prisma } from "@/lib/prisma";
import { profileBook } from "@/lib/profile/book";
import { withoutPerps } from "@/lib/profile/bookMath";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 90, windowMs: 60_000 };

export async function GET(_req: Request, { params }: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const gate = await rateLimit(`profile-book:${me.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const user = await prisma.user.findUnique({ where: { username: (await params).username.toLowerCase() }, select: { id: true } });
    if (!user) return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
    // Answers no when it cannot be sure.
    const follows = await viewerMayOpenPost(user.id, me.id);
    const book = await profileBook(user.id);
    return NextResponse.json(follows ? book : withoutPerps(book), { headers: { "cache-control": "private, no-store" } });
  } catch (err) {
    console.warn("[/api/users/book]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
