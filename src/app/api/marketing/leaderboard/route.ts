// GET /api/marketing/leaderboard?ticker|hashtag&limit&q — the X engagement board.
//
// Public and unauthenticated by design ("Leaderboards are public by design" is
// the panel's own disabled-toggle tooltip). The viewer's session, when there
// is one, only adds the `me` row. All ranking, filtering and the 60 s cache
// live in src/lib/marketing/leaderboard.ts; this file parses, clamps and
// rate-limits.
//
// `limit` is clamped to the sizes the boards offer (10 | 20 | 50 | 100) — not
// bounded from above with Math.min, which the diamond board's route
// documents as the way a negative or NaN limit slips into a slice.
// `refreshesAt` is the next 7 PM Eastern so the panel's "refreshes at" line
// is computed once, server-side, from the same gate the cron uses.
//
// With a ticker the body also carries `threshold` (the campaign's wallet
// target) and `participants` (live count of wallets with points > 0) for the
// "Participants n / threshold wallets" line; without one, `campaigns` lists
// the same pair per registered campaign (spec §5/§6). Both come from
// fetchXLeaderboard and pass through untouched.
//
// `?hashtag=` (2026-10-17, docs/pre-launch-marketing-2026-10-17.md §3.5)
// names a campaign by its key beside `?ticker=`, additively; either one
// reaches the campaign's own scorer (GrindScore for a hashtag campaign,
// XEngagementScore for a legacy ticker row), and the counts go through the
// poll's mode planner. A hashtag wins when both are sent.
//
// `?open=1` is the boards with a picker (the phone's and /leaderboard's): `open`
// lists the coins whose posts are being counted, and `x` is the viewer's own X
// link, by /api/x/me's rule. `&first=1`, where no campaign is named, answers
// with the first of those coins.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { normalizeTicker } from "@/lib/marketing/campaigns";
import { normalizeHashtag } from "@/lib/marketing/hashtag";
import { nextSevenPmEastern } from "@/lib/marketing/eastern";
import { clampLeaderboardLimit, fetchXLeaderboard, type XLeaderboardAnswer } from "@/lib/marketing/leaderboard";
import { isXOAuthConfigured } from "@/lib/marketing/x/oauth";
import { isXTokenCryptoConfigured } from "@/lib/marketing/x/tokenCrypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Longest username or handle either side allows; anything past it cannot
 *  prefix-match a row, so it is trimmed rather than rejected. */
const MAX_QUERY_CHARS = 40;

async function xLinkOf(userId: string): Promise<XLeaderboardAnswer["x"]> {
  const row = await prisma.xAccount.findUnique({ where: { userId }, select: { handle: true, revokedAt: true } });
  const connected = !!row && !row.revokedAt;
  return { connected, handle: connected ? row.handle : null, configured: isXOAuthConfigured() && isXTokenCryptoConfigured() };
}

export async function GET(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  // Per-source only: `ticker` and `q` are caller-chosen, so keying a bucket on
  // either would let one client 429 a board for everyone else (the lesson
  // /api/launchpad/whitelist/proof records). Best-effort per instance.
  const gate = await rateLimit(`marketing:leaderboard:ip:${ip}`, { max: 120, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { searchParams } = new URL(req.url);
  const rawTicker = searchParams.get("ticker")?.trim() ?? "";
  const ticker = rawTicker ? normalizeTicker(rawTicker) : null;
  if (rawTicker && !ticker) {
    return NextResponse.json({ error: "BAD_TICKER" }, { status: 400 });
  }
  const rawHashtag = searchParams.get("hashtag")?.trim() ?? "";
  const hashtag = rawHashtag ? normalizeHashtag(rawHashtag) : null;
  if (rawHashtag && !hashtag) {
    return NextResponse.json({ error: "BAD_HASHTAG" }, { status: 400 });
  }
  const limit = clampLeaderboardLimit(searchParams.get("limit"));
  const q = (searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY_CHARS) || null;
  const open = searchParams.get("open") === "1";
  const first = searchParams.get("first") === "1";

  const me = await getCurrentUser();
  const now = new Date();

  try {
    const [board, x] = await Promise.all([
      fetchXLeaderboard({ ticker, hashtag, limit, q, viewerUserId: me?.id ?? null, open, first }),
      open && me ? xLinkOf(me.id) : undefined,
    ]);
    const answer: XLeaderboardAnswer = {
      ...board,
      ...(x ? { x } : {}),
      ticker: board.campaign?.ticker ?? ticker,
      hashtag: board.campaign?.hashtag ?? hashtag,
      limit,
      q,
      viewer: me ? { userId: me.id, username: me.username } : null,
      refreshesAt: nextSevenPmEastern(now).toISOString(),
    };
    return NextResponse.json(answer);
  } catch (err) {
    console.error("[marketing/leaderboard] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
