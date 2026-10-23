// Thesis markets (founder 2026-10-23, beta item 26; correction 2026-10-23):
// binary yes/no conviction bets on a TOKEN. "Thesis markets are not
// prediction markets" — they live on PredictionMarket rows (engine AMM,
// tokenMint set) because that is the paper-bet engine, but they are their
// own surface: the token's trading modal, the DEX's Thesis Markets tab, the
// live room's Thesis Markets deck, the timeline post a new one auto-shares
// to. Never the site-wide prediction feed (every open-market read excludes
// tokenMint rows).
//
// ONE reader for every surface: a market, its poster, the poster's opening
// side and size, the live odds, pool depth, the viewer's own stakes, and
// the token it is about (a Sigma launch or an indexed pair).
import { prisma } from "@/lib/prisma";
import { splitMint } from "@/lib/communities/externalCommunity";

export interface ThesisMarketToken {
  mint: string;
  ticker: string;
  name: string;
  imageUrl: string | null;
  /** The pair's chain for an indexed token; null for a Sigma launch. */
  chain: string | null;
  sigma: boolean;
}

export interface ThesisMarketRow {
  id: string;
  slug: string;
  question: string;
  /** The token the market is about — the mint as the token page reads it. */
  tokenMint: string;
  /** Resolved identity, or null when neither a launch nor an indexed pair
   *  carries that mint any more (the card then shows the mint). */
  token: ThesisMarketToken | null;
  poster: { username: string; displayName: string | null; avatarUrl: string | null };
  /** The poster's opening position — their earliest bet on this market. */
  opening: { side: "YES" | "NO"; stakeUsdc: number } | null;
  /** The Yes outcome's current price, 0..1 — "the current odds". */
  yesPrice: number;
  /** Pool depth: every stake that has gone in, in USD. */
  poolUsdc: number;
  betCount: number;
  createdAt: string;
  closesAt: string;
  outcomes: { yes: string; no: string };
  /** The viewer's own open stake, by side (so a card can say "you hold"). */
  mine: { yesUsdc: number; noUsdc: number } | null;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function sideOf(label: string): "YES" | "NO" {
  return label.toLowerCase() === "yes" ? "YES" : "NO";
}

/** The token behind each mint: Sigma launches by mint, indexed pairs by
 *  chain:address (or a bare address, deepest pool). One query per kind. */
async function resolveTokens(mints: string[]): Promise<Map<string, ThesisMarketToken>> {
  const out = new Map<string, ThesisMarketToken>();
  const unique = [...new Set(mints)];
  if (unique.length === 0) return out;
  const launches = await prisma.tokenLaunch.findMany({
    where: { mint: { in: unique } },
    select: { mint: true, ticker: true, name: true, imageUrl: true },
  });
  for (const l of launches) {
    out.set(l.mint, { mint: l.mint, ticker: l.ticker, name: l.name, imageUrl: l.imageUrl, chain: null, sigma: true });
  }
  const rest = unique.filter((m) => !out.has(m));
  if (rest.length === 0) return out;
  const parts = rest.map((m) => ({ mint: m, ...splitMint(m) }));
  const tokens = await prisma.marketToken.findMany({
    where: {
      OR: parts.map((p) =>
        p.chain ? { chain: p.chain, tokenAddress: p.address } : { tokenAddress: p.address }
      ),
    },
    orderBy: { liquidityUsd: "desc" },
    select: { chain: true, tokenAddress: true, symbol: true, name: true, imageUrl: true },
  });
  for (const p of parts) {
    const t = tokens.find((x) => x.tokenAddress === p.address && (!p.chain || x.chain === p.chain));
    if (t) out.set(p.mint, { mint: p.mint, ticker: t.symbol, name: t.name, imageUrl: t.imageUrl, chain: t.chain, sigma: false });
  }
  return out;
}

/** OPEN paper thesis markets — about one token (`mint`), by id (`ids`), or
 *  every token (neither) — biggest pool first, then newest. */
export async function listThesisMarkets(opts: {
  mint?: string;
  ids?: string[];
  viewerId: string | null;
  limit?: number;
}): Promise<ThesisMarketRow[]> {
  const { mint, ids, viewerId } = opts;
  const take = Math.min(MAX_LIMIT, Math.max(1, opts.limit ?? DEFAULT_LIMIT));
  if (ids && ids.length === 0) return [];
  const rows = await prisma.predictionMarket.findMany({
    where: {
      status: "OPEN",
      engine: "AMM",
      escrowAddress: null,
      ...(mint ? { tokenMint: mint } : { tokenMint: { not: null } }),
      ...(ids ? { id: { in: ids } } : {}),
    },
    orderBy: [{ volumeUsdc: "desc" }, { createdAt: "desc" }],
    take: ids ? Math.min(MAX_LIMIT, ids.length) : take,
    include: {
      outcomes: { orderBy: { order: "asc" }, select: { id: true, label: true, currentPrice: true } },
      createdBy: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
    },
  });
  if (rows.length === 0) return [];
  const marketIds = rows.map((m) => m.id);
  const sideByOutcome = new Map<string, "YES" | "NO">();
  for (const m of rows) for (const o of m.outcomes) sideByOutcome.set(o.id, sideOf(o.label));

  // The poster's opening position: their earliest bet on their own market —
  // one row per market (distinct), never every bet the market has taken.
  const openings = await prisma.predictionBet.findMany({
    where: {
      status: "OPEN",
      OR: rows.map((m) => ({ marketId: m.id, userId: m.createdBy.id })),
    },
    orderBy: { createdAt: "asc" },
    distinct: ["marketId"],
    select: { marketId: true, outcomeId: true, stakeUsdc: true },
  });
  const byMarket = new Map<string, { side: "YES" | "NO"; stakeUsdc: number }>();
  for (const b of openings) {
    byMarket.set(b.marketId, {
      side: sideByOutcome.get(b.outcomeId) ?? "NO",
      stakeUsdc: Number(b.stakeUsdc),
    });
  }
  // The viewer's own stakes, summed in the database by side.
  const mineBy = new Map<string, { yesUsdc: number; noUsdc: number }>();
  if (viewerId) {
    const sums = await prisma.predictionBet.groupBy({
      by: ["marketId", "outcomeId"],
      where: { marketId: { in: marketIds }, userId: viewerId, status: "OPEN" },
      _sum: { stakeUsdc: true },
    });
    for (const s of sums) {
      const cur = mineBy.get(s.marketId) ?? { yesUsdc: 0, noUsdc: 0 };
      const usd = Number(s._sum.stakeUsdc ?? 0);
      if (sideByOutcome.get(s.outcomeId) === "YES") cur.yesUsdc += usd;
      else cur.noUsdc += usd;
      mineBy.set(s.marketId, cur);
    }
  }
  const tokens = await resolveTokens(rows.map((m) => m.tokenMint ?? "").filter(Boolean));
  return rows.map((m) => {
    const yes = m.outcomes.find((o) => sideOf(o.label) === "YES") ?? m.outcomes[0];
    const no = m.outcomes.find((o) => sideOf(o.label) === "NO") ?? m.outcomes[1];
    const tokenMint = m.tokenMint ?? "";
    return {
      id: m.id,
      slug: m.slug,
      question: m.question,
      tokenMint,
      token: tokens.get(tokenMint) ?? null,
      poster: {
        username: m.createdBy.username,
        displayName: m.createdBy.displayName,
        avatarUrl: m.createdBy.avatarUrl,
      },
      opening: byMarket.get(m.id) ?? null,
      yesPrice: yes ? Number(yes.currentPrice) : 0.5,
      poolUsdc: Number(m.volumeUsdc),
      betCount: m.betCount,
      createdAt: m.createdAt.toISOString(),
      closesAt: m.closesAt.toISOString(),
      outcomes: { yes: yes?.id ?? "", no: no?.id ?? "" },
      mine: viewerId ? (mineBy.get(m.id) ?? { yesUsdc: 0, noUsdc: 0 }) : null,
    };
  });
}

/** The timeline line a new market auto-shares with (correction 2026-10-23:
 *  "new thesis markets auto-share to the timeline"). The card under it
 *  carries the question and the odds; the line says what happened. */
export function thesisMarketShareBody(input: {
  ticker: string | null;
  side: "YES" | "NO";
  stakeUsdc: number;
}): string {
  const on = input.ticker ? ` on $${input.ticker}` : "";
  return `Opened a thesis market${on} — seeded ${input.side} with $${Math.round(input.stakeUsdc)}.`;
}
