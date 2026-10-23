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
// Paper (AMM) markets only — an on-chain parimutuel market is created
// elsewhere and never through here.
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import {
  MAX_STAKE_USDC,
  MIN_STAKE_USDC,
  placePaperBet,
  serializableTransaction,
} from "@/lib/prediction-markets/paperBet";

export const dynamic = "force-dynamic";

const LIST_LIMIT = 20;
const QUESTION_MIN = 15;
const QUESTION_MAX = 200;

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
  // The poster's opening position: their earliest bet on their market.
  const openings = await prisma.predictionBet.findMany({
    where: { marketId: { in: ids }, status: "OPEN" },
    orderBy: { createdAt: "asc" },
    select: { marketId: true, userId: true, stakeUsdc: true, outcome: { select: { label: true } } },
  });
  const byMarket = new Map<string, { side: "YES" | "NO"; stakeUsdc: number }>();
  const mineBy = new Map<string, { yesUsdc: number; noUsdc: number }>();
  const creatorOf = new Map(rows.map((m) => [m.id, m.createdBy.id]));
  for (const b of openings) {
    const side: "YES" | "NO" = b.outcome.label.toLowerCase() === "yes" ? "YES" : "NO";
    if (!byMarket.has(b.marketId) && b.userId === creatorOf.get(b.marketId)) {
      byMarket.set(b.marketId, { side, stakeUsdc: Number(b.stakeUsdc) });
    }
    if (viewerId && b.userId === viewerId) {
      const cur = mineBy.get(b.marketId) ?? { yesUsdc: 0, noUsdc: 0 };
      if (side === "YES") cur.yesUsdc += Number(b.stakeUsdc);
      else cur.noUsdc += Number(b.stakeUsdc);
      mineBy.set(b.marketId, cur);
    }
  }
  return rows.map((m) => {
    const yes = m.outcomes.find((o) => o.label.toLowerCase() === "yes") ?? m.outcomes[0];
    const no = m.outcomes.find((o) => o.label.toLowerCase() === "no") ?? m.outcomes[1];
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

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ mint: string }> }
) {
  const { mint: raw } = await params;
  const mint = decodeURIComponent(raw);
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
  const mint = decodeURIComponent(raw);
  if (!mint || mint.length > 128) {
    return NextResponse.json({ error: "INVALID_MINT" }, { status: 400 });
  }
  let body: z.infer<typeof CreateSchema>;
  try {
    body = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "VALIDATION" }, { status: 400 });
  }
  const stake = Math.round(body.stakeUsdc * 100) / 100;
  const now = Date.now();
  const closesAt = new Date(now + body.closesInHours * 3_600_000);
  // Resolution a day after close — the market's own clock, like suggest.
  const resolvesAt = new Date(closesAt.getTime() + 24 * 3_600_000);

  const result = await serializableTransaction(async (tx) => {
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

  const markets = await listMarkets(mint, user.id);
  return NextResponse.json({ ok: true, marketId: result.id, markets });
}
