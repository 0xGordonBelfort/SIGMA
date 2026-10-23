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
// The reader is src/lib/thesisMarkets/list.ts — one for every surface (the
// DEX's Thesis Markets tab and the live room's deck read the global
// /api/thesis-markets). A new market auto-shares to the timeline (POST).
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
import { listThesisMarkets, thesisMarketShareBody } from "@/lib/thesisMarkets/list";

export const dynamic = "force-dynamic";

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
  const markets = await listThesisMarkets({ mint, viewerId });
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

  // AUTO-SHARE TO THE TIMELINE (founder correction 2026-10-23): the new
  // market is a post from its poster, the card under it the market itself
  // (quotedMarketId). Best effort — a share that fails never fails the
  // market that already exists.
  let shared = false;
  try {
    const [row] = await listThesisMarkets({ ids: [result.id], viewerId: user.id });
    await prisma.post.create({
      data: {
        authorId: user.id,
        body: thesisMarketShareBody({ ticker: row?.token?.ticker ?? null, side: body.side, stakeUsdc: stake }),
        type: "TEXT",
        quotedMarketId: result.id,
      },
      select: { id: true },
    });
    shared = true;
  } catch (err) {
    console.error("[thesis-markets] timeline share failed:", err instanceof Error ? err.message : err);
  }
  const markets = await listThesisMarkets({ mint, viewerId: user.id });
  return NextResponse.json({ ok: true, marketId: result.id, shared, markets });
}
