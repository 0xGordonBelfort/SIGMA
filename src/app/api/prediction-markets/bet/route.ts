// POST /api/prediction-markets/bet
//
// PAPER TRADING ledger — this route is the play-money AMM for
// markets WITHOUT an escrowAddress. No funds are debited or paid
// out; "USDC" amounts are practice balances only. The response
// carries mode:"PAPER" so clients can't misread a fill as real.
// Markets WITH an escrowAddress (or engine PARIMUTUEL) settle
// on-chain through the /api/predictions/escrow/* mirror — this
// route ENFORCES that with a 409 NOT_A_PAPER_MARKET guard inside
// the transaction, so paper money can never touch a real market.
//
// Records a binary stake against a single outcome and recomputes
// both outcomes' currentPrice based on the new stake distribution.
// Single SERIALIZABLE transaction so the bet row, the per-outcome
// volume + price updates, and the market's volume + betCount
// aggregates land atomically (no half-applied bets on a mid-flight DB
// blip) AND concurrent bets on the same market can't lose each other's
// stake — see serializableTransaction.
//
// Pricing model (v1 — stake-ratio AMM with virtual liquidity seed):
//   new_price[i] = (real_volume[i] + L) / (total_real_volume + N*L)
// where L is a per-outcome virtual seed and N is the outcome count.
// L exists so the very first bet doesn't snap prices to 100/0 —
// with L = 500 and a single $20 Yes bet on a fresh market, Yes
// lands at ~51% rather than 100%. Clamped to [0.01, 0.99] to keep
// both sides always payable. When the LMSR / CPMM upgrade ships,
// only this route changes — the schema is stable.
//
// priceAtBet is FROZEN at the price the user saw when they clicked,
// before the bet itself moves the curve. shares = stake / priceAtBet,
// also frozen — payout math at resolution time becomes
// `payout = shares * 1.0` for winners, `0` for losers.

import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { supabaseAdmin } from "@/lib/supabase/server";

const MIN_STAKE_USDC = 1;
const MAX_STAKE_USDC = 10_000;
// Per-user bet cap (mirrors the /api/clips per-author hourly cap
// pattern — a DB count over the last hour, no extra limiter state).
// Generous: this is play money, so the cap only bounds runaway
// loops / scripted spam, not real usage.
const BET_LIMIT_PER_HOUR = 30;
const VIRTUAL_LIQUIDITY = 500; // Higher value = smoother price curve on small bets
const PRICE_MIN = 0.01;
const PRICE_MAX = 0.99;
// How many times a bet may be replayed after a serialization conflict.
const MAX_BET_ATTEMPTS = 3;

/**
 * Run `fn` as one SERIALIZABLE transaction, replaying it when Postgres
 * aborts it with a serialization conflict (Prisma P2034).
 *
 * The AMM below read-modify-writes each outcome: it reads volumeUsdc,
 * adds the stake in JS and writes the absolute result back. Prisma's
 * interactive transactions run at READ COMMITTED unless told otherwise,
 * so two concurrent bets on the same market both read the same starting
 * volume and one stake silently vanishes — from the outcome ledger AND
 * from the price derived off it — while the market-level { increment }
 * still counts both, drifting market.volumeUsdc away from the sum of its
 * outcomes permanently. SERIALIZABLE turns that lost update into an
 * abort instead; the losing bet is legitimate, so replay it against the
 * committed state rather than 500ing the user.
 */
async function serializableTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (err) {
      const conflict =
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2034";
      if (!conflict || attempt >= MAX_BET_ATTEMPTS) throw err;
    }
  }
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  const body = (raw ?? {}) as Record<string, unknown>;

  // ── Validation ───────────────────────────────────────────────
  const marketId =
    typeof body.marketId === "string" ? body.marketId : "";
  const outcomeId =
    typeof body.outcomeId === "string" ? body.outcomeId : "";
  const stakeRaw = body.stakeUsdc;
  const stake =
    typeof stakeRaw === "number"
      ? stakeRaw
      : typeof stakeRaw === "string"
        ? Number(stakeRaw)
        : NaN;

  if (!marketId || !outcomeId) {
    return NextResponse.json(
      {
        error: "VALIDATION",
        message: "marketId and outcomeId are required.",
      },
      { status: 400 }
    );
  }
  if (!Number.isFinite(stake)) {
    return NextResponse.json(
      { error: "VALIDATION", message: "stakeUsdc must be a number." },
      { status: 400 }
    );
  }
  if (stake < MIN_STAKE_USDC || stake > MAX_STAKE_USDC) {
    return NextResponse.json(
      {
        error: "VALIDATION",
        message: `Stake must be between $${MIN_STAKE_USDC} and $${MAX_STAKE_USDC}.`,
      },
      { status: 400 }
    );
  }

  // ── Rate limit gate ──────────────────────────────────────────
  // Anti-spam: cap paper bets per user per hour. Same shape as the
  // /api/clips creation cap — count the caller's rows in the last
  // hour and 429 past the threshold.
  try {
    const recentBets = await prisma.predictionBet.count({
      where: {
        userId: user.id,
        createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) },
        // Paper rows only — escrow-mirrored bets carry a
        // depositTxHash and must not burn down the play-money
        // allowance (real on-chain trading has no paper cap).
        depositTxHash: null,
      },
    });
    if (recentBets >= BET_LIMIT_PER_HOUR) {
      return NextResponse.json(
        {
          error: "RATE_LIMITED",
          message: `Paper-bet limit reached (${BET_LIMIT_PER_HOUR}/hour). Try again in a bit.`,
          retryAfterMinutes: 60,
        },
        { status: 429 }
      );
    }
  } catch (err) {
    console.error(
      "[prediction-markets/bet] rate-limit count failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "INTERNAL", message: "Failed to place bet." },
      { status: 500 }
    );
  }

  // ── Atomic bet placement ─────────────────────────────────────
  try {
    const result = await serializableTransaction(async (tx) => {
      const market = await tx.predictionMarket.findUnique({
        where: { id: marketId },
        include: { outcomes: true },
      });
      if (!market) return { kind: "error" as const, code: "MARKET_NOT_FOUND" };
      // Enforce the header contract: escrow (parimutuel) markets
      // settle on-chain via /api/predictions/escrow/* and must NEVER
      // take paper money — a paper bet here would inflate the real
      // market's volume, overwrite its outcome prices, and render
      // fake activity on a real-money surface.
      if (market.escrowAddress !== null || market.engine === "PARIMUTUEL")
        return { kind: "error" as const, code: "NOT_A_PAPER_MARKET" };
      if (market.status !== "OPEN")
        return { kind: "error" as const, code: "MARKET_CLOSED" };
      if (market.closesAt.getTime() <= Date.now())
        return { kind: "error" as const, code: "MARKET_PAST_CLOSE" };

      const chosen = market.outcomes.find((o) => o.id === outcomeId);
      if (!chosen)
        return { kind: "error" as const, code: "OUTCOME_NOT_FOUND" };

      // Freeze the user-facing price BEFORE the bet moves the curve.
      const priceAtBet = chosen.currentPrice;
      const priceNum = Number(priceAtBet);
      if (!Number.isFinite(priceNum) || priceNum <= 0) {
        return { kind: "error" as const, code: "PRICE_INVALID" };
      }
      const shares = stake / priceNum;

      // Compute the post-bet volumes (chosen +stake, others unchanged)
      // and derive new prices from the stake-ratio AMM with the
      // virtual-liquidity seed. Same formula for every outcome so
      // binary AND future multi-outcome markets share one code path.
      const newVolumes = market.outcomes.map((o) => ({
        id: o.id,
        volume:
          Number(o.volumeUsdc) + (o.id === outcomeId ? stake : 0),
      }));
      const denom = newVolumes.reduce(
        (sum, o) => sum + o.volume + VIRTUAL_LIQUIDITY,
        0
      );

      // Capture timestamp for ALL snapshots written in this
      // transaction so the chart's per-bet event lines up on a
      // single point in time across outcomes.
      const capturedAt = new Date();

      // Update every outcome (chosen gets +stake on volume; both get
      // the recomputed currentPrice). Sequential awaits, never
      // Promise.all: an interactive transaction is a single connection,
      // so parallel calls interleave statements on it. What actually
      // makes this read-modify-write safe is the SERIALIZABLE isolation
      // level — see serializableTransaction.
      const updatedOutcomes = [];
      for (const o of newVolumes) {
        // Stake-ratio AMM with virtual-liquidity seed — picked
        // deliberately for v1 because it's the simplest model that
        // (a) gives sensible prices on the very first bet, (b)
        // smoothly converges to the crowd's belief as real stake
        // accumulates, and (c) has zero off-chain state to
        // maintain. LMSR / CPMM are better long-term but require a
        // bookkeeping layer (b parameter / virtual reserves) that
        // isn't worth building before the trading surface has
        // shipped. Replace this block — not the schema — when the
        // upgrade lands.
        const rawPrice = (o.volume + VIRTUAL_LIQUIDITY) / denom;
        const clamped = Math.max(
          PRICE_MIN,
          Math.min(PRICE_MAX, rawPrice)
        );
        const updated = await tx.predictionOutcome.update({
          where: { id: o.id },
          data: {
            volumeUsdc: new Prisma.Decimal(o.volume),
            currentPrice: new Prisma.Decimal(clamped),
          },
        });
        updatedOutcomes.push(updated);

        // Snapshot row — drives the multi-line chart. Same
        // capturedAt across all outcomes for this bet so the
        // chart's per-event ticks line up across lines.
        await tx.predictionPriceSnapshot.create({
          data: {
            marketId,
            outcomeId: o.id,
            price: new Prisma.Decimal(clamped),
            volumeUsdc: new Prisma.Decimal(o.volume),
            capturedAt,
          },
        });
      }

      const bet = await tx.predictionBet.create({
        data: {
          marketId,
          outcomeId,
          userId: user.id,
          stakeUsdc: new Prisma.Decimal(stake),
          priceAtBet,
          shares: new Prisma.Decimal(shares),
          status: "OPEN",
        },
        select: { id: true },
      });

      const updatedMarket = await tx.predictionMarket.update({
        where: { id: marketId },
        data: {
          volumeUsdc: { increment: new Prisma.Decimal(stake) },
          betCount: { increment: 1 },
        },
        select: { volumeUsdc: true, betCount: true },
      });

      return {
        kind: "ok" as const,
        bet: {
          id: bet.id,
          stakeUsdc: stake,
          priceAtBet: priceNum,
          shares,
        },
        market: {
          volumeUsdc: updatedMarket.volumeUsdc.toString(),
          betCount: updatedMarket.betCount,
          outcomes: updatedOutcomes.map((o) => ({
            id: o.id,
            label: o.label,
            currentPrice: o.currentPrice.toString(),
            volumeUsdc: o.volumeUsdc.toString(),
          })),
        },
        // Realtime broadcast fields — captured inside the tx so the
        // broadcast payload below has slug + the chosen outcome's
        // label without an extra round-trip after commit.
        _broadcast: {
          slug: market.slug,
          outcomeLabel: chosen.label,
          createdAt: capturedAt.toISOString(),
        },
      };
    });

    if (result.kind === "error") {
      const statusMap: Record<string, number> = {
        MARKET_NOT_FOUND: 404,
        NOT_A_PAPER_MARKET: 409,
        MARKET_CLOSED: 409,
        MARKET_PAST_CLOSE: 409,
        OUTCOME_NOT_FOUND: 400,
        PRICE_INVALID: 500,
      };
      return NextResponse.json(
        { error: result.code },
        { status: statusMap[result.code] ?? 500 }
      );
    }

    // ── Realtime broadcast ────────────────────────────────────
    // Push the new bet to the market's prediction-market channel
    // so any clients subscribed (right-rail activity stream,
    // expanded modal chart markers, future live-chat overlay)
    // re-render in <1s instead of waiting for a 20s poll. Best-
    // effort: failure here does NOT fail the bet — the DB rows
    // are committed; a subsequent GET /activity will still
    // surface this bet on the next page load.
    const { slug, outcomeLabel, createdAt } = result._broadcast;
    const payload = {
      betId: result.bet.id,
      createdAt,
      user: {
        userId: user.id,
        username: user.username,
        avatarUrl: user.avatarUrl ?? null,
      },
      outcomeId,
      outcomeLabel,
      side: outcomeLabel.toLowerCase() === "yes" ? "YES" : "NO",
      stakeUsdc: result.bet.stakeUsdc.toString(),
      priceAtBet: result.bet.priceAtBet.toString(),
      shares: result.bet.shares.toString(),
    };
    // Hold + remove the channel so the singleton admin client doesn't
    // leak a RealtimeChannel per bet (the auction bid pattern —
    // auctions/[id]/bid/route.ts).
    const ch = supabaseAdmin.channel(`prediction-market:${slug}`);
    try {
      await ch.send({
        type: "broadcast",
        event: "bet:created",
        payload,
      });
    } catch {
      /* best-effort — never fails the bet */
    } finally {
      void supabaseAdmin.removeChannel(ch);
    }

    // Strip the internal _broadcast field before responding so
    // it never reaches the wire format clients consume.
    // mode:"PAPER" is explicit so no client can misread this
    // DB-ledger AMM bet as a real-money fill — markets with an
    // on-chain escrow settle through /api/predictions/escrow/*
    // instead and never hit this route.
    const { _broadcast: _ignored, ...publicResult } = result;
    return NextResponse.json({ ok: true, mode: "PAPER", ...publicResult });
  } catch (err) {
    console.error(
      "[prediction-markets/bet] tx failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "INTERNAL", message: "Failed to place bet." },
      { status: 500 }
    );
  }
}
