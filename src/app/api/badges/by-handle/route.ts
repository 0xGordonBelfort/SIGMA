// Batched badge lookup by @handle → UserBadge[] (real source of truth).
//
// Resolves a list of @handles to User ids, then reuses the app's real
// `getBadgesForUsers` (lib/badges.ts) so any client surface can hydrate the same
// gold-check / delta / matrix badges the rest of the app shows. Used by the
// trade-view holders/trades table to render real badges next to @handles when a
// handle resolves to a real user. Badges are public info; no auth required,
// so it is limited per address. A table or a room asks once for many handles:
// two calls a second is far above either.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBadgesForUsers } from "@/lib/badges";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import type { UserBadge } from "@/components/org/BadgeIcon";

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`badges:by-handle:${ip}`, { max: 120, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  let handles: unknown;
  try {
    ({ handles } = await req.json());
  } catch {
    return NextResponse.json({ badges: {} });
  }
  if (!Array.isArray(handles) || handles.length === 0) {
    return NextResponse.json({ badges: {} });
  }

  // Normalise → unique lowercased usernames, capped to keep the query bounded.
  const usernames = Array.from(
    new Set(
      handles
        .filter((h): h is string => typeof h === "string")
        .map((h) => h.trim().toLowerCase())
        .filter((h) => h.length > 0)
    )
  ).slice(0, 100);
  if (usernames.length === 0) {
    return NextResponse.json({ badges: {} });
  }

  const users = await prisma.user.findMany({
    where: { username: { in: usernames } },
    select: { id: true, username: true },
  });
  if (users.length === 0) {
    return NextResponse.json({ badges: {} });
  }

  const badgeMap = await getBadgesForUsers(users.map((u) => u.id));

  // Only include handles that actually have badges, so callers can fall back to
  // their own default when a handle is absent from the response.
  const badges: Record<string, UserBadge[]> = {};
  for (const u of users) {
    const b = badgeMap.get(u.id) ?? [];
    if (b.length > 0) badges[u.username.toLowerCase()] = b;
  }
  return NextResponse.json({ badges });
}
