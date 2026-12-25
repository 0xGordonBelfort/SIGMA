// GET /api/prediction-markets/[slug]/book
//
// A thesis market in one read, for its page on a phone (components/token/phone/
// MarketPage): where it stands, every price it has stood at, its trades, who
// holds which side, and what of it is the viewer's own (who they follow in it,
// whether they saved it, which trades are theirs).
//
// The activity, traders and chart routes each have a part of this for the
// desktop's panels; a phone's page opens on all of it at once.
//
// Thesis markets only (a market about a token). Read-only. A signed-out reader
// gets all but their own part. The people are shown as those routes show them,
// less anybody the viewer has blocked or who has blocked them.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { blockedAuthorIdsFor } from "@/lib/posts";
import { simBetExclusion } from "@/lib/predictions/getOpenMarkets";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { readMarketNote, type MarketBookAnswer, type MarketSide } from "@/lib/thesis/market";
import { historyOf, holdsOf, tradesOf, type BetRow } from "@/lib/thesis/marketBook";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 120, windowMs: 60_000 };
/** Bets read, newest first (the traders route's own bound), and how many of
 *  them the answer lists. */
const MAX_BETS = 5_000;
const MAX_TRADES = 200;
const MAX_HOLDS = 1_000;
const PRIVATE = { "cache-control": "private, no-store" };
/** Not public: waiting for a look, or turned down. */
const HIDDEN = new Set(["SUGGESTED", "REJECTED"]);

const sideOf = (label: string): MarketSide => (label.toLowerCase() === "yes" ? "Yes" : "No");

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const viewer = await getCurrentUser().catch(() => null);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`pm:book:${viewer?.id ?? ip}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const row = await prisma.predictionMarket.findUnique({
      where: { slug },
      select: {
        id: true,
        slug: true,
        question: true,
        description: true,
        status: true,
        tokenMint: true,
        createdAt: true,
        closesAt: true,
        volumeUsdc: true,
        outcomes: { select: { id: true, label: true, currentPrice: true }, orderBy: { order: "asc" } },
      },
    });
    if (!row || !row.tokenMint || HIDDEN.has(row.status)) {
      return NextResponse.json({ error: "MARKET_NOT_FOUND" }, { status: 404, headers: PRIVATE });
    }
    const yes = row.outcomes.find((o) => sideOf(o.label) === "Yes");
    const [bets, prices, blocked, saved] = await Promise.all([
      prisma.predictionBet.findMany({
        // A bet mirrored from the chain counts in its own coin, not dollars.
        where: { marketId: row.id, depositTxHash: null, ...simBetExclusion(await getDemoMode()) },
        orderBy: { createdAt: "desc" },
        take: MAX_BETS,
        select: {
          id: true,
          userId: true,
          outcomeId: true,
          stakeUsdc: true,
          priceAtBet: true,
          shares: true,
          createdAt: true,
          user: { select: { username: true, avatarUrl: true } },
        },
      }),
      yes
        ? prisma.predictionPriceSnapshot.findMany({
            where: { marketId: row.id, outcomeId: yes.id },
            orderBy: { capturedAt: "desc" },
            take: MAX_BETS,
            select: { price: true, capturedAt: true },
          })
        : [],
      viewer ? blockedAuthorIdsFor(viewer.id) : [],
      viewer
        ? prisma.marketEngagement.findFirst({ where: { marketId: row.id, userId: viewer.id, kind: "BOOKMARK" }, select: { id: true } })
        : null,
    ]);
    const people = [...new Set(bets.map((b) => b.userId))];
    const follows =
      viewer && people.length > 0
        ? await prisma.follow.findMany({ where: { followerId: viewer.id, followingId: { in: people } }, select: { followingId: true } })
        : [];
    const followed = new Set(follows.map((f) => f.followingId));
    const away = new Set(blocked);
    const sides = new Map(row.outcomes.map((o) => [o.id, sideOf(o.label)]));
    const shown = bets.filter((b) => !away.has(b.userId));
    const rows: BetRow[] = shown.map((b) => ({
      id: b.id,
      handle: b.user.username,
      avatarUrl: b.user.avatarUrl,
      side: sides.get(b.outcomeId) ?? "No",
      usd: Number(b.stakeUsdc),
      price: Number(b.priceAtBet),
      shares: Number(b.shares),
      at: b.createdAt.getTime(),
    }));
    const openedAt = row.createdAt.getTime();
    const answer: MarketBookAnswer = {
      market: {
        id: row.id,
        slug: row.slug,
        question: row.question,
        targetUsd: readMarketNote(row.description)?.targetUsd ?? null,
        closesAt: row.closesAt.getTime(),
        volumeUsd: Number(row.volumeUsdc),
        traders: people.length,
        sides: row.outcomes
          .map((o) => ({ id: o.id, label: sideOf(o.label), price: Number(o.currentPrice) }))
          .sort((a, b) => (a.label === b.label ? 0 : a.label === "Yes" ? -1 : 1)),
      },
      openedAt,
      history: historyOf(
        openedAt,
        prices.map((o) => ({ t: o.capturedAt.getTime(), yes: Number(o.price) }))
      ),
      trades: tradesOf(rows.slice(0, MAX_TRADES)),
      holds: holdsOf(rows).slice(0, MAX_HOLDS),
      following: [...new Set(shown.filter((b) => followed.has(b.userId)).map((b) => b.user.username))],
      starred: viewer ? saved !== null : null,
      mine: viewer ? bets.filter((b) => b.userId === viewer.id).map((b) => b.id) : [],
    };
    return NextResponse.json(answer, { headers: PRIVATE });
  } catch (e) {
    console.warn(`[/api/prediction-markets/${slug}/book]`, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
