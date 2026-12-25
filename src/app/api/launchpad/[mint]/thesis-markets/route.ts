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
//          bet runs, inside the create's own serializable transaction. A
//          market seeded on one thesis names it (`thesis`), one open market a
//          thesis: that is what turns the thesis's money sign green. It keeps
//          the price it is decided on (the thesis's own target, or the one
//          sent with it), and with neither it does not open. Its row
//          carries the founder's rates (lib/thesis/fee) and every buy pays
//          them, the seed first. Any
//          signed-in user may post (a regular thesis is text; a thesis
//          MARKET is money behind it, open to everyone).
//
// The reader is getThesisMarketCards (src/lib/predictions/getOpenMarkets.ts)
// — the prediction feed's own card shape with `thesis` set, so every surface
// (this modal, the DEX's Thesis Markets tab, the live room's deck, the
// timeline's discovery slots) draws the SAME card and bet flow, rebranded
// (founder correction 2026-10-23: "rebrand, don't rebuild").
//
// A thesis market is SCOPED TO ITS TOKEN PAGE. It is user-created without
// the admin approval a suggested market goes through, so every site-wide
// open-market read (the /prediction-markets feed, the home feed's discovery
// cards, the live cards) excludes rows with a tokenMint — the market is
// reachable from the token it is about, and from its own /prediction-
// markets/<slug> page, nowhere else (review 2026-10-23). The mint must name
// a token Sigma knows (a launch or an indexed pair) or another asset a thesis
// can be about (a registry stock, a listed perp: see knownToken): a demo
// fixture mint can never seed a real market.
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
  placePaperBet,
  recentPaperBetCount,
  serializableTransaction,
} from "@/lib/prediction-markets/paperBet";
import { resolveExternalToken, splitMint } from "@/lib/communities/externalCommunity";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { resolveThesisAsset } from "@/lib/thesis/assets";
import { safeDecodeURIComponent } from "@/lib/safeDecode";
import { getThesisMarketCards } from "@/lib/predictions/getOpenMarkets";
import { THESIS_FEE_ROW } from "@/lib/thesis/fee";
import { THESIS_SEED_MIN_USD, thesisMarketMint, thesisMarketNote } from "@/lib/thesis/market";
import { MAX_TARGET_USD } from "@/lib/thesis/math";
import { getDemoMode } from "@/lib/demoModeServer";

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
 *  given, since that is what the page's GET asks for.
 *
 *  And, since 2026-12-23, anything else a THESIS can be about (founder: "You
 *  should always be able to add a market to any thesis"; his 2026-12-07 list,
 *  item 1: "Anyone can click a blue add-market icon on any thesis"):
 *    • a registry stock, under the `chain:address` its thesis is keyed by
 *      (lib/thesis/postTradeAssets) — the registry's own tokens only;
 *    • a perp, under `perp:<COIN>` — a coin the main venue lists, asked of
 *      the same resolver Create Thesis asks (lib/thesis/assets).
 *  And since 2026-12-24 a thesis can be about any token on the board, on any
 *  of the six chains (lib/thesis/assets), so a market on one is too: an
 *  indexed pair, above. */
async function knownToken(mint: string): Promise<boolean> {
  const launch = await prisma.tokenLaunch.findUnique({ where: { mint }, select: { id: true } });
  if (launch) return true;
  if ((await resolveExternalToken(mint)) !== null) return true;
  const { chain, address } = splitMint(mint);
  if (chain === "perp") return (await resolveThesisAsset("PERP", address)) !== null;
  return chain !== null && stockTokenFor(chain, address) !== null;
}

/** The key the token's markets are filed under. A stock's theses are filed
 *  under its lower-case address on Base and Robinhood (lib/thesis/assets), and
 *  the registry the pages read has some in mixed case: any case is the one
 *  stock. Everything else is filed as it is asked for. */
function filedUnder(mint: string): string {
  const { chain, address } = splitMint(mint);
  const stock = stockTokenFor(chain, address);
  return !stock || stock.chain === "solana" ? mint : mint.toLowerCase();
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ mint: string }> }
) {
  const { mint: raw } = await params;
  const mint = filedUnder(safeDecodeURIComponent(raw));
  const markets = await getThesisMarketCards({ mint, demo: await getDemoMode() });
  return NextResponse.json({ markets });
}

const CreateSchema = z.object({
  question: z.string().trim().min(QUESTION_MIN).max(QUESTION_MAX),
  side: z.enum(["YES", "NO"]),
  /** The seed: $100 at the least, whatever screen or script sends it. */
  stakeUsdc: z.number().min(THESIS_SEED_MIN_USD).max(MAX_STAKE_USDC),
  /** How long the market stays open: 1 hour to 30 days, default 3 days. */
  closesInHours: z.number().min(1).max(720).default(72),
  /** The thesis it is seeded on (its own id, or its post's): what turns that
   *  thesis's money sign green. Absent for a market about the token alone. */
  thesis: z
    .string()
    .regex(/^[a-z0-9]{8,40}$/i)
    .optional(),
  /** The price it is decided on, for a thesis with no target of its own: picked
   *  by whoever seeds the market. A thesis's own target always stands. */
  targetUsd: z.number().positive().max(MAX_TARGET_USD).optional(),
});

/** Thrown inside the create when the thesis already has an open market. */
class ThesisHasMarket extends Error {
  constructor(readonly marketId: string) {
    super("THESIS_HAS_MARKET");
  }
}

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
  const gate = await rateLimit(`thesis-market:${user.id}`, SOCIAL_LIMITS.postCreate);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { mint: raw } = await params;
  const mint = filedUnder(safeDecodeURIComponent(raw));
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
  // A market on a thesis: the thesis must be there, and be about this token.
  let on: { thesis: string; targetUsd: number } | null = null;
  if (body.thesis) {
    const thesis = await prisma.callout.findFirst({
      where: { OR: [{ id: body.thesis }, { postId: body.thesis }] },
      select: { id: true, subjectId: true, targetPriceUsd: true },
    });
    if (!thesis || thesisMarketMint(thesis.subjectId) !== mint) {
      return NextResponse.json({ error: "THESIS_NOT_FOUND" }, { status: 404 });
    }
    // What it is decided on: nobody in a market without one could know what
    // they are betting on.
    const targetUsd = Number(thesis.targetPriceUsd) || body.targetUsd;
    if (!targetUsd) {
      return NextResponse.json({ error: "TARGET_NEEDED" }, { status: 400 });
    }
    on = { thesis: thesis.id, targetUsd };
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
      // One open market a thesis. Asked inside the transaction, so of two
      // people seeding at once only one opens it.
      const already = on
        ? await tx.predictionMarket.findFirst({
            where: { tokenMint: mint, status: "OPEN", closesAt: { gt: new Date(now) }, description: { startsWith: thesisMarketNote(on.thesis) } },
            select: { id: true },
          })
        : null;
      if (already) throw new ThesisHasMarket(already.id);
      const market = await tx.predictionMarket.create({
        data: {
          slug: slugFor(body.question),
          question: body.question,
          // Which thesis it is about, by id, and what it is decided on
          // (lib/thesis/market.ts).
          description: on ? thesisMarketNote(on.thesis, on.targetUsd) : null,
          category: "CRYPTO",
          status: "OPEN",
          engine: "AMM",
          closesAt,
          resolvesAt,
          createdById: user.id,
          tokenMint: mint,
          ...THESIS_FEE_ROW,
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
      if (err instanceof ThesisHasMarket) {
        return NextResponse.json({ error: err.message, marketId: err.marketId }, { status: 409 });
      }
      const slugTaken =
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
      if (!slugTaken || attempt >= SLUG_ATTEMPTS) throw err;
    }
  }

  // The new market auto-shares to the timeline by being NEW: the For You
  // feed's discovery slots lead with the newest thesis markets
  // (src/lib/feed/scoring.ts fetchDiscoveryMarkets) — the same market card
  // and bet flow the feed already has, rebranded. Nothing to write here.
  const markets = await getThesisMarketCards({ mint, demo: await getDemoMode() });
  return NextResponse.json({ ok: true, marketId: result.id, markets });
}
