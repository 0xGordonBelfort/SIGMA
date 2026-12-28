import "server-only";

// Every open thesis market, on every token, for the phone homepage's Thesis tab
// (founder, 2026-12-25: "the first eyeline will go filter button, Tokens,
// perps, Thesis"). Each is the thesis it stands on with its market on it, the
// row a token's own page has (byToken), so a list and a page draw one thing.
//
// THE LISTS (the same day: "add highest volume and following tabs after
// trending and newest"; "Trending can be based on highest [volume] in the past
// 6 hours"):
//   trending   what has traded most in the past 6 hours, then the rest by all
//              they ever have
//   newest     the last one opened first
//   volume     by all it ever traded, the desktop board's own order
//   following  on a thesis by somebody the viewer follows, newest first
//   ending     the next to close first
//   saved      the viewer's own, by the star on a market's page
//
// A market past its close takes no trades, so it leaves the lists there, as it
// leaves the desktop's board (lib/predictions/getOpenMarkets). One whose thesis
// the viewer may not see is not shown to them.

import type { Prisma } from "@prisma/client";
import { simBetExclusion } from "@/lib/predictions/getOpenMarkets";
import { prisma } from "@/lib/prisma";
import { thesesById } from "./byToken";
import { readMarketNote, thesisMarketNote, type MarketList } from "./market";
import type { TokenThesis } from "./tokenTheses";

const LIMIT = 50;
/** Looked through for the theses of people the viewer follows. */
const REACH = 500;
const TRENDING_MS = 6 * 3_600_000;

type Order = Prisma.PredictionMarketOrderByWithRelationInput[];
const NEWEST: Order = [{ createdAt: "desc" }];
const VOLUME: Order = [{ volumeUsdc: "desc" }, { createdAt: "desc" }];

const open = (): Prisma.PredictionMarketWhereInput => ({
  status: "OPEN",
  engine: "AMM",
  escrowAddress: null,
  tokenMint: { not: null },
  closesAt: { gt: new Date() },
  description: { startsWith: thesisMarketNote("") },
});

const read = (orderBy: Order, only: Prisma.PredictionMarketWhereInput = {}, take = LIMIT) =>
  prisma.predictionMarket.findMany({ where: { ...open(), ...only }, orderBy, take, select: { id: true, description: true } });
type Row = Awaited<ReturnType<typeof read>>[number];
const one = (ref: string) => read(NEWEST, { OR: [{ id: ref }, { slug: ref }] }, 1);

const thesisOf = (m: { description: string | null } | null) => readMarketNote(m?.description)?.thesis ?? null;

async function trending(demo: boolean): Promise<Row[]> {
  const lately = await prisma.predictionBet.groupBy({
    by: ["marketId"],
    where: { market: open(), createdAt: { gte: new Date(Date.now() - TRENDING_MS) }, ...simBetExclusion(demo) },
    _sum: { stakeUsdc: true },
    orderBy: { _sum: { stakeUsdc: "desc" } },
    take: LIMIT,
  });
  const place = new Map(lately.map((b, i) => [b.marketId, i]));
  const ids = [...place.keys()];
  const [hot, rest] = await Promise.all([
    ids.length ? read(VOLUME, { id: { in: ids } }) : [],
    ids.length < LIMIT ? read(VOLUME, { id: { notIn: ids } }, LIMIT - ids.length) : [],
  ]);
  return [...hot.sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0)), ...rest];
}

async function following(viewerId: string): Promise<Row[]> {
  const [markets, follows] = await Promise.all([
    read(NEWEST, {}, REACH),
    prisma.follow.findMany({ where: { followerId: viewerId }, select: { followingId: true }, take: 2_000 }),
  ]);
  if (markets.length === 0 || follows.length === 0) return [];
  const theirs = await prisma.callout.findMany({
    where: { id: { in: markets.flatMap((m) => thesisOf(m) ?? []) }, userId: { in: follows.map((f) => f.followingId) } },
    select: { id: true },
  });
  const by = new Set<string | null>(theirs.map((t) => t.id));
  return markets.filter((m) => by.has(thesisOf(m))).slice(0, LIMIT);
}

const LISTS: Record<MarketList, (viewerId: string | null, demo: boolean) => Promise<Row[]> | Row[]> = {
  trending: (_, demo) => trending(demo),
  newest: () => read(NEWEST),
  volume: () => read(VOLUME),
  following: (viewerId) => (viewerId ? following(viewerId) : []),
  ending: () => read([{ closesAt: "asc" }]),
  saved: (viewerId) => (viewerId ? read(VOLUME, { engagements: { some: { userId: viewerId, kind: "BOOKMARK" } } }) : []),
};

/** The theses of these markets, in the order the markets come in. */
async function thesesOf(markets: readonly { description: string | null }[], viewerId: string | null, demo: boolean): Promise<TokenThesis[]> {
  const ids = [...new Set(markets.flatMap((m) => thesisOf(m) ?? []))];
  if (ids.length === 0) return [];
  const theses = new Map((await thesesById(ids, viewerId, demo)).map((t) => [t.id, t]));
  return ids.flatMap((id) => {
    const t = theses.get(id);
    return t?.market ? [t] : [];
  });
}

export const openThesisMarkets = async (list: MarketList, viewerId: string | null, demo = false): Promise<TokenThesis[]> =>
  thesesOf(await LISTS[list](viewerId, demo), viewerId, demo);

/** One of them, by its id or its slug: what a shared link names. None once it
 *  has closed. */
export const openThesisMarket = async (ref: string, viewerId: string | null, demo = false): Promise<TokenThesis[]> =>
  thesesOf(await one(ref), viewerId, demo);

/** The post the thesis under one of them is in. Whether the reader may open it is
 *  the caller's to ask. */
export async function postOfMarket(ref: string): Promise<string | null> {
  const [market = null] = await one(ref);
  const id = thesisOf(market);
  const thesis = id === null ? null : await prisma.callout.findUnique({ where: { id }, select: { postId: true } });
  return thesis?.postId ?? null;
}
