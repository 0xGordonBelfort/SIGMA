// GET /api/callouts/by-market?market=<id> — the REAL callers of a
// prediction market.
//
// The MARKET sibling of /api/callouts/by-mint. POST /api/callouts has
// accepted MARKET subjects since the callout system shipped, but nothing
// ever read them back — the semi modal's Callouts tab could only show the
// current session's own optimistic rows (plus a labelled sample cohort on
// demo markets). This route closes the loop.
//
// Honest field boundaries — what a MARKET Callout row CAN say:
//   REAL  · who called (User relation → handle, display name, avatar)
//         · when (createdAt), their thesis (quote), hearts (heartCount)
//         · the side + the side's price at call time (marketSide /
//           marketPriceCents — persisted since 2026-08-24; rows from
//           before come back with side: null and the UI renders them
//           without a side chip rather than guessing)
//   ABSENT· stake. A call is not a bet — no wager is recorded with it,
//           so stakeUsd is always null here and the row omits the badge.
//
// Unauthenticated by design (same stance as by-mint): it returns only
// what any viewer of the market's Callouts tab is meant to see, and
// nothing private (no balances, no user ids).
//
// Demo markets never reach this route — their ids ("demo-market-…") are
// local-only fixtures and the tab short-circuits to its sample cohort.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 24;

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const market = (searchParams.get("market") ?? "").trim();
  // PredictionMarket ids are cuids; anything shaped wildly differently is
  // a bad request, not an empty result. Kept loose on purpose (cuid v1/v2
  // differ) — length + charset is enough to bounce garbage and fixtures.
  if (!/^[a-z0-9-]{8,64}$/i.test(market)) {
    return NextResponse.json(
      { error: "BAD_MARKET", message: "?market= must be a market id." },
      { status: 400 }
    );
  }
  const requested = Number(searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Math.max(
    1,
    Math.min(MAX_LIMIT, Number.isFinite(requested) ? requested : DEFAULT_LIMIT)
  );

  // Served by the same [subjectKind, subjectId, createdAt] index by-mint
  // added — MARKET rows key subjectId to the PredictionMarket id.
  const rows = await prisma.callout
    .findMany({
      where: { subjectKind: "MARKET", subjectId: market },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        createdAt: true,
        quote: true,
        heartCount: true,
        marketSide: true,
        marketPriceCents: true,
        subjectName: true,
        user: {
          select: {
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
      },
    })
    .catch(() => []);

  const callouts = rows.map((r) => ({
    id: r.id,
    handle: r.user.username,
    name: r.user.displayName ?? r.user.username,
    avatarUrl: r.user.avatarUrl,
    calledAt: r.createdAt.toISOString(),
    side: r.marketSide === "YES" || r.marketSide === "NO" ? r.marketSide : null,
    priceCents:
      r.marketPriceCents != null &&
      r.marketPriceCents >= 1 &&
      r.marketPriceCents <= 99
        ? r.marketPriceCents
        : null,
    quote: r.quote,
    heartCount: r.heartCount,
    subjectName: r.subjectName,
  }));

  return NextResponse.json({ market, count: callouts.length, callouts });
}
