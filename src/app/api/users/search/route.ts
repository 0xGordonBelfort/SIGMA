// User search by username or displayName (case-insensitive prefix/contains).
//
// PUBLIC, and since the fee-split pivot also the PICKLIST behind the create
// form's team-wallet `@` mode (docs/fee-split-pivot-2026-10-11.md F6, §4 step
// 4), which adds a debounced caller per keystroke. Two rules follow:
//   • it returns NO wallets — pairing a handle with an address is the
//     enumeration surface the whitelist buy-gate had to stop exposing, and
//     that pairing stays behind the session-gated
//     /api/launchpad/referral/check?handle= (see its AUTH note);
//   • a per-IP ceiling, in check-handle's shape: a flood ceiling far above any
//     human aggregate (one picker emits ~40 requests/min at a 200 ms
//     debounce), not a tight quota, so an honest typist never sees a 429 while
//     a scripted walk of the user table is bounded.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { blockedAuthorIdsFor } from "@/lib/posts";

const SEARCH_LIMIT = { max: 300, windowMs: 60_000 };

export async function GET(req: Request) {
  const url = new URL(req.url);
  // Handles are [a-z0-9_] only, and every caller (the /search box whose
  // placeholder says "Search users by @ or name", the footer search, the DM
  // picker, the team-wallet `@` picker) forwards the raw input. A leading
  // `@` (or a ticker-style `$`) can never match a username, so strip it here
  // once rather than in each caller.
  const q = (url.searchParams.get("q") ?? "").trim().replace(/^[@$]+/, "").trim();
  // Clamp before Prisma sees it: `?limit=abc` reaches `take` as NaN (a
  // client-triggerable 500) and a negative one is read by Prisma as "from the
  // end", silently serving the last page as if it were the first. Same idiom
  // as posts/route.ts, where this was fixed and then never propagated.
  const rawLimit = Number(url.searchParams.get("limit") ?? 10);
  const limit = Math.min(
    20,
    Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 10)
  );
  if (q.length < 1) return NextResponse.json({ users: [] });

  const me = await getCurrentUser();

  // Bucket by user when we have one, else by client IP. `unknown` is the
  // shared fallback bucket for callers with no forwarded IP (local dev).
  const bucketKey = me
    ? `users:search:user:${me.id}`
    : `users:search:ip:${req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"}`;
  const gate = await rateLimit(bucketKey, SEARCH_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Accounts in a Block relation with the viewer (either direction) are not
  // offered: the block already refuses follows and DMs, so listing them in
  // the pickers only leads to a refused action.
  const blockedIds = me ? await blockedAuthorIdsFor(me.id) : [];
  const excludeIds = me ? [me.id, ...blockedIds] : [];

  const matchWhere = {
    AND: [
      excludeIds.length ? { id: { notIn: excludeIds } } : {},
      {
        OR: [
          { username: { contains: q, mode: "insensitive" as const } },
          { displayName: { contains: q, mode: "insensitive" as const } },
        ],
      },
    ],
  };
  const select = {
    id: true,
    username: true,
    displayName: true,
    bio: true,
    avatarUrl: true,
  } as const;

  // Rank exact handle, then handle prefix, then any other match. Plain
  // alphabetical `contains` let '@max' fall off a 10-row page behind
  // 'aamax', 'bigmax'… — in search, the DM picker and the team-wallet
  // picker alike. Two small indexed reads, merged and de-duplicated.
  const [prefixed, contained] = await Promise.all([
    prisma.user.findMany({
      where: {
        AND: [
          matchWhere,
          { username: { startsWith: q, mode: "insensitive" } },
        ],
      },
      select,
      take: limit,
      orderBy: [{ username: "asc" }],
    }),
    prisma.user.findMany({
      where: matchWhere,
      select,
      take: limit * 2,
      orderBy: [{ username: "asc" }],
    }),
  ]);
  const qLower = q.toLowerCase();
  const seen = new Set<string>();
  const users = [
    ...prefixed.filter((u) => u.username.toLowerCase() === qLower),
    ...prefixed,
    ...contained,
  ]
    .filter((u) => (seen.has(u.id) ? false : (seen.add(u.id), true)))
    .slice(0, limit);

  const badgeMap = await getBadgesForUsers(users.map((u) => u.id));
  const decorated = users.map((u) => ({
    ...u,
    badges: badgeMap.get(u.id) ?? [],
  }));

  return NextResponse.json({ users: decorated });
}
