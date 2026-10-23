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
import {
  MAX_STAKE_USDC,
  MIN_STAKE_USDC,
  placePaperBet,
  serializableTransaction,
} from "@/lib/prediction-markets/paperBet";

// Per-user bet cap (route-level; the AMM step itself lives in
// src/lib/prediction-markets/paperBet.ts, shared with the thesis-market
// create route — beta item 26).
const BET_LIMIT_PER_HOUR = 30;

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
      const placed = await placePaperBet(tx, {
        marketId,
        outcomeId,
        userId: user.id,
        stake,
      });
      if (placed.kind !== "ok") return placed;
      // What the broadcast needs beyond the step's own result.
      const m = await tx.predictionMarket.findUnique({
        where: { id: marketId },
        select: { slug: true, outcomes: { where: { id: outcomeId }, select: { label: true } } },
      });
      return {
        ...placed,
        _broadcast: {
          slug: m?.slug ?? "",
          outcomeLabel: m?.outcomes[0]?.label ?? "",
          createdAt: new Date().toISOString(),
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
