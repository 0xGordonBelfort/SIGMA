// GET /api/perps/theses?coin=BTC — the theses posted about a perps market,
// for the chart's "Thesis bubbles" overlay (founder, 2026-11-29: the meme
// chart's callout bubbles, on the perps chart, default off).
//
// THERE IS NO PERPS THESIS OBJECT. A callout's subject is a launchpad token
// (TOKEN, a mint) or a prediction market (MARKET), nothing else
// (prisma CalloutSubjectKind), and POST /api/callouts accepts only those. The
// one stored link between a thesis and a perps coin is a market's Pyth feed:
// the binary PRICE markets the prediction escrow settles on that coin's feed
// (CreatePredictionComposer PRICE_ASSETS offers BTC and SOL), and the callouts
// posted on those markets (a side and the caller's quote). So this answers
// both, newest first, as bubble rows:
//   • "market": someone posted the market (its question is the thesis);
//   • "callout": someone called a side on one of those markets.
// Only the escrow create mirror writes a feed id
// (api/predictions/escrow/markets), and the composer that signs those markets
// is mounted only in dev previews today, so in production this list stays
// empty until theses get a perps subject. A coin with no feed here has no
// theses (an empty list, not an error). When callouts and thesis markets
// become one concept, this is the one place the chart's source changes.
//
// Read-only and unauthenticated, like GET /api/callouts/by-mint and
// /by-market: only what any viewer of those markets may see. Markets awaiting
// moderation (SUGGESTED) or rejected never appear. Real rows only — no demo
// fixtures.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import type { PerpThesis } from "@/features/perps/thesisBubbles";

export const dynamic = "force-dynamic";

/** The Pyth feeds the prediction escrow's price markets use, by perps coin
 *  (CreatePredictionComposer PRICE_ASSETS, mainnet ids, 0x dropped). */
const PERP_FEEDS: Readonly<Record<string, string>> = {
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
};
/** Markets anyone may see (not SUGGESTED, not REJECTED). */
const VISIBLE = ["OPEN", "CLOSED", "PROPOSED", "DISPUTED", "RESOLVED"] as const;
const MAX_MARKETS = 50;
const MAX_CALLOUTS = 100;
const MAX_ITEMS = 120;

export async function GET(req: Request) {
  const coin = (new URL(req.url).searchParams.get("coin") ?? "").trim();
  if (!/^[A-Za-z0-9:]{1,41}$/.test(coin)) {
    return NextResponse.json({ error: "BAD_COIN", message: "?coin= must be a perps market." }, { status: 400 });
  }
  const feed = PERP_FEEDS[coin.toUpperCase()];
  if (!feed) return NextResponse.json({ coin, items: [] satisfies PerpThesis[] });

  const markets = await prisma.predictionMarket
    .findMany({
      where: {
        status: { in: [...VISIBLE] },
        OR: [
          { pythFeedId: { equals: feed, mode: "insensitive" } },
          { pythFeedId: { equals: `0x${feed}`, mode: "insensitive" } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: MAX_MARKETS,
      select: {
        id: true,
        slug: true,
        question: true,
        status: true,
        engine: true,
        createdAt: true,
        createdBy: { select: { username: true, displayName: true, avatarUrl: true } },
      },
    })
    .catch(() => []);
  if (markets.length === 0) return NextResponse.json({ coin, items: [] satisfies PerpThesis[] });

  const byId = new Map(markets.map((m) => [m.id, m]));
  const callouts = await prisma.callout
    .findMany({
      where: { subjectKind: "MARKET", subjectId: { in: markets.map((m) => m.id) } },
      orderBy: { createdAt: "desc" },
      take: MAX_CALLOUTS,
      select: {
        id: true,
        subjectId: true,
        createdAt: true,
        quote: true,
        marketSide: true,
        marketPriceCents: true,
        user: { select: { username: true, displayName: true, avatarUrl: true } },
      },
    })
    .catch(() => []);

  const marketOf = (m: (typeof markets)[number]) => ({ slug: m.slug, question: m.question, status: m.status });
  const items: PerpThesis[] = [
    ...markets.map((m): PerpThesis => ({
      id: `market:${m.id}`,
      kind: "market",
      at: m.createdAt.toISOString(),
      handle: m.createdBy.username,
      name: m.createdBy.displayName ?? m.createdBy.username,
      avatarUrl: m.createdBy.avatarUrl,
      side: null,
      priceCents: null,
      quote: null,
      market: marketOf(m),
    })),
    ...callouts.flatMap((c): PerpThesis[] => {
      const m = byId.get(c.subjectId);
      if (!m) return [];
      const side: PerpThesis["side"] = c.marketSide === "YES" ? "YES" : c.marketSide === "NO" ? "NO" : null;
      // A pari-mutuel (escrow) market has no per-side price: its outcome rows
      // keep their 0.5 seed (the bets mirror writes pools only), so the cents a
      // call recorded there are not a price, and are not shown.
      const priced = m.engine === "AMM" && c.marketPriceCents != null && c.marketPriceCents >= 1 && c.marketPriceCents <= 99;
      return [
        {
          id: `callout:${c.id}`,
          kind: "callout",
          at: c.createdAt.toISOString(),
          handle: c.user.username,
          name: c.user.displayName ?? c.user.username,
          avatarUrl: c.user.avatarUrl,
          side,
          priceCents: priced ? c.marketPriceCents : null,
          quote: c.quote,
          market: marketOf(m),
        },
      ];
    }),
  ]
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, MAX_ITEMS);

  return NextResponse.json({ coin, items }, { headers: { "cache-control": "no-store" } });
}
