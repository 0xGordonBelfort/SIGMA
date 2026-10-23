// Thesis markets on a token (founder 2026-10-23, beta item 26): binary
// yes/no conviction bets posted against a token from the trading modal.
//
//   GET  → the OPEN paper markets about this mint: question, the poster,
//          the poster's opening side and size (their earliest bet), the
//          current odds (the Yes outcome's price), pool depth, the outcome
//          ids a buy needs
//   POST → create one: the poster writes the question, picks a side and a
//          stake, and the market opens with that stake as its first
//          position — the same paper-bet step POST /api/prediction-markets/
//          bet runs, inside the create's own serializable transaction. Any
//          signed-in user may post (a regular thesis is text; a thesis
//          MARKET is money behind it, open to everyone).
//
// A thesis market is SCOPED TO ITS TOKEN PAGE. It is user-created without
// the admin approval a suggested market goes through, so every site-wide
// open-market read (the /prediction-markets feed, the home feed's discovery
// cards, the live cards) excludes rows with a tokenMint — the market is
// reachable from the token it is about, and from its own /prediction-
// markets/<slug> page, nowhere else (review 2026-10-23). The mint must name
// a token Sigma knows (a launch or an indexed pair): a demo fixture mint
// can never seed a real market.
//
// Paper (AMM) markets only — an on-chain parimutuel market is created
// elsewhere and never through here.
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import {
  BET_LIMIT_PER_HOUR,
  MAX_STAKE_USDC,
  MIN_STAKE_USDC,
  placePaperBet,
  recentPaperBetCount,
  serializableTransaction,
} from "@/lib/prediction-markets/paperBet";
import { resolveExternalToken } from "@/lib/communities/externalCommunity";
import { safeDecodeURIComponent } from "@/lib/safeDecode";

export const dynamic = "force-dynamic";

const LIST_LIMIT = 20;
const QUESTION_MIN = 15;
const QUESTION_MAX = 200;
/** A slug collision (6 random chars) is replayed, like a serialization
 *  conflict, rather than 500ing the poster. */
const SLUG_ATTEMPTS = 3;

function slugFor(question: string): string {
  const base =
    question
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "thesis";
  return `${base}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface ThesisMarketRow {
  id: string;
  slug: string;
  question: string;
  poster: { username: string; displayName: string | null; avatarUrl: string | null };
  /** The poster's opening position — their earliest bet on this market. */
  opening: { side: "YES" | "NO"; stakeUsdc: number } | null;
  /** The Yes outcome's current price, 0..1 — "the current odds". */
  yesPrice: number;
  /** Pool depth: every stake that has gone in, in USD. */
  poolUsdc: number;
  betCount: number;
  closesAt: string;
  outcomes: { yes: string; no: string };
  /** The viewer's own open stake, by side (so a card can say "you hold"). */
  mine: { yesUsdc: number; noUsdc: number } | null;
}

function sideOf(label: string): "YES" | "NO" {
  return label.toLowerCase() === "yes" ? "YES" : "NO";
}

async function listMarkets(mint: string, viewerId: string | null): Promise<ThesisMarketRow[]> {
  const rows = await prisma.predictionMarket.findMany({
    where: { tokenMint: mint, status: "OPEN", engine: "AMM", escrowAddress: null },
    orderBy: [{ volumeUsdc: "desc" }, { createdAt: "desc" }],
    take: LIST_LIMIT,
    include: {
      outcomes: { orderBy: { order: "asc" }, select: { id: true, label: true, currentPrice: true } },
      createdBy: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
    },
  });
  if (rows.length === 0) return [];
  const ids = rows.map((m) => m.id);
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
      where: { marketId: { in: ids }, userId: viewerId, status: "OPEN" },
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
  return rows.map((m) => {
    const yes = m.outcomes.find((o) => sideOf(o.label) === "YES") ?? m.outcomes[0];
    const no = m.outcomes.find((o) => sideOf(o.label) === "NO") ?? m.outcomes[1];
    return {
      id: m.id,
      slug: m.slug,
      question: m.question,
      poster: {
        username: m.createdBy.username,
        displayName: m.createdBy.displayName,
        avatarUrl: m.createdBy.avatarUrl,
      },
      opening: byMarket.get(m.id) ?? null,
      yesPrice: yes ? Number(yes.currentPrice) : 0.5,
      poolUsdc: Number(m.volumeUsdc),
      betCount: m.betCount,
      closesAt: m.closesAt.toISOString(),
      outcomes: { yes: yes?.id ?? "", no: no?.id ?? "" },
      mine: viewerId ? (mineBy.get(m.id) ?? { yesUsdc: 0, noUsdc: 0 }) : null,
    };
  });
}

/** The token a market may be about: a Sigma launch (its mint) or an indexed
 *  pair (its "chain:address", or a bare address that resolves to one). The
 *  stored tokenMint is the form the token page reads under — the mint as
 *  given, since that is what the page's GET asks for. */
async function knownToken(mint: string): Promise<boolean> {
  const launch = await prisma.tokenLaunch.findUnique({ where: { mint }, select: { id: true } });
  if (launch) return true;
  return (await resolveExternalToken(mint)) !== null;
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ mint: string }> }
) {
  const { mint: raw } = await params;
  const mint = safeDecodeURIComponent(raw);
  let viewerId: string | null = null;
  try {
    viewerId = (await requireUser()).id;
  } catch {
    viewerId = null;
  }
  const markets = await listMarkets(mint, viewerId);
  return NextResponse.json({ markets });
}

const CreateSchema = z.object({
  question: z.string().trim().min(QUESTION_MIN).max(QUESTION_MAX),
  side: z.enum(["YES", "NO"]),
  stakeUsdc: z.number().min(MIN_STAKE_USDC).max(MAX_STAKE_USDC),
  /** How long the market stays open: 1 hour to 30 days, default 3 days. */
  closesInHours: z.number().min(1).max(720).default(72),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ mint: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const gate = rateLimit(`thesis-market:${user.id}`, SOCIAL_LIMITS.postCreate);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { mint: raw } = await params;
  const mint = safeDecodeURIComponent(raw);
  if (!mint || mint.length > 128) {
    return NextResponse.json({ error: "INVALID_MINT" }, { status: 400 });
  }
  let body: z.infer<typeof CreateSchema>;
  try {
    body = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "VALIDATION" }, { status: 400 });
  }
  if (!(await knownToken(mint))) {
    return NextResponse.json({ error: "TOKEN_NOT_FOUND" }, { status: 404 });
  }
  // The opening position is a paper bet: it counts against the bet route's
  // hourly allowance like any other.
  if ((await recentPaperBetCount(user.id)) >= BET_LIMIT_PER_HOUR) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: `Paper-bet limit reached (${BET_LIMIT_PER_HOUR}/hour). Try again in a bit.`,
        retryAfterMinutes: 60,
      },
      { status: 429 }
    );
  }
  const stake = Math.round(body.stakeUsdc * 100) / 100;
  const now = Date.now();
  const closesAt = new Date(now + body.closesInHours * 3_600_000);
  // Resolution a day after close — the market's own clock, like suggest.
  const resolvesAt = new Date(closesAt.getTime() + 24 * 3_600_000);

  const create = () =>
    serializableTransaction(async (tx) => {
      const market = await tx.predictionMarket.create({
        data: {
          slug: slugFor(body.question),
          question: body.question,
          description: null,
          category: "CRYPTO",
          status: "OPEN",
          engine: "AMM",
          closesAt,
          resolvesAt,
          createdById: user.id,
          tokenMint: mint,
          outcomes: {
            create: [
              { label: "Yes", order: 0, currentPrice: new Prisma.Decimal(0.5) },
              { label: "No", order: 1, currentPrice: new Prisma.Decimal(0.5) },
            ],
          },
        },
        include: { outcomes: { orderBy: { order: "asc" }, select: { id: true, label: true } } },
      });
      const outcome = market.outcomes.find((o) => o.label === (body.side === "YES" ? "Yes" : "No"));
      if (!outcome) throw new Error("outcome missing");
      // The poster's opening position — the pool's seed.
      const bet = await placePaperBet(tx, {
        marketId: market.id,
        outcomeId: outcome.id,
        userId: user.id,
        stake,
      });
      if (bet.kind !== "ok") throw new Error(bet.code);
      return { id: market.id };
    });
  let result: { id: string } | null = null;
  for (let attempt = 1; result === null; attempt++) {
    try {
      result = await create();
    } catch (err) {
      const slugTaken =
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
      if (!slugTaken || attempt >= SLUG_ATTEMPTS) throw err;
    }
  }

  const markets = await listMarkets(mint, user.id);
  return NextResponse.json({ ok: true, marketId: result.id, markets });
}
