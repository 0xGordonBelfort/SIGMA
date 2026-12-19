import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { supabaseAdmin } from "@/lib/supabase/server";
import { toRawUnits, toDisplay } from "@/lib/auctions/getAuctions";
import {
  auctionChannel,
  AUCTIONS_BOARD_CHANNEL,
  AUCTION_BID_EVENT,
  type AuctionBidEvent,
} from "@/lib/auctions/realtime";
import type { AuctionCurrency } from "@/lib/auctions/types";

export const dynamic = "force-dynamic";

// POST /api/auctions/[id]/bid — place a bid. Server-authoritative:
//   • min next bid = max(startPrice, currentBid + minIncrement)
//   • DIAMONDS: the bid amount LOCKS real greenDiamonds (guarded debit) and
//     the previous top bidder is refunded in the same transaction — nobody's
//     balance is ever double-locked.
//   • SOL: refused (ESCROW_PENDING). The signed-memo SOL bid moved no money
//     and is deleted (decision 10, docs/auction-p0-app-work-2026-11-14.md);
//     SOL bids return as the escrow program's `bid` instruction in PR C.
//   • ANTI-SNIPE: a bid inside the final 2 minutes pushes endsAt back to
//     now + 2 minutes.
//   • Concurrency: compare-and-swap on bidCount — losers get BID_RACE and
//     retry against the fresh minimum.
// Every accepted bid broadcasts on auction:{id} AND auctions:board.

const ANTI_SNIPE_MS = 2 * 60 * 1000;

/** Thrown inside the bid transaction so a failure ROLLS BACK (returning a
 *  value from prisma.$transaction commits). Carries a mapped HTTP status. */
class BidError extends Error {
  constructor(public code: "BID_RACE" | "INSUFFICIENT_DIAMONDS") {
    super(code);
  }
}

// Hard ceiling on bid amounts. HISTORY: this was an Int32-overflow guard
// for the old greenDiamonds Int column; the column is BigInt now (phase 4,
// M1), so the remaining constraints are JS number precision (amounts parse
// as JS numbers — must stay ≪ 2^53) and plain sanity. Relaxed 1e12 → 1e15.
const MAX_BID_DISPLAY = 1e15;

const BidSchema = z.object({
  amount: z.number().positive().finite().max(MAX_BID_DISPLAY),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  const gate = await rateLimit(`auctions:bid:${user.id}`, { max: 30, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  let body: z.infer<typeof BidSchema>;
  try {
    body = BidSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const a = await prisma.auction.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      endsAt: true,
      currency: true,
      startPrice: true,
      minIncrement: true,
      currentBid: true,
      bidCount: true,
      sellerUserId: true,
      topBidId: true,
    },
  });
  if (!a) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (a.status !== "LIVE" || a.endsAt.getTime() <= Date.now()) {
    return NextResponse.json({ error: "ENDED", message: "This auction has ended." }, { status: 409 });
  }
  if (a.sellerUserId === user.id) {
    return NextResponse.json({ error: "OWN_AUCTION", message: "You can't bid on your own auction." }, { status: 403 });
  }

  const currency = a.currency as AuctionCurrency;
  if (currency === "SOL") {
    return NextResponse.json(
      { error: "ESCROW_PENDING", message: "SOL bids open with on-chain escrow. Not live yet." },
      { status: 409 }
    );
  }
  const amountRaw = toRawUnits(body.amount, currency);
  const minNext = a.currentBid != null ? a.currentBid + a.minIncrement : a.startPrice;
  if (amountRaw < minNext) {
    return NextResponse.json(
      {
        error: "BID_TOO_LOW",
        message: `Minimum bid is ${toDisplay(minNext, currency)} diamonds.`,
        minNext: toDisplay(minNext, currency),
      },
      { status: 409 }
    );
  }

  // Wallet binding.
  const wallets = await prisma.user
    .findUnique({ where: { id: user.id }, select: { embeddedWalletAddress: true, walletAddress: true } })
    .then((u) => [u?.embeddedWalletAddress, u?.walletAddress].filter((w): w is string => !!w));

  const bidAmountDisplay = toDisplay(amountRaw, currency);
  try {
    const result = await prisma.$transaction(async (tx) => {
      // 1) CAS the auction FIRST (bidCount is the version, endsAt guards the
      //    deadline) — nothing is written yet, so a race/expiry THROWS with
      //    a clean no-op rollback. (Returning a value would COMMIT — the
      //    reason every failure below must throw, never return.)
      const now = Date.now();
      const extended = a.endsAt.getTime() - now < ANTI_SNIPE_MS;
      const newEndsAt = extended ? new Date(now + ANTI_SNIPE_MS) : a.endsAt;
      const cas = await tx.auction.updateMany({
        where: { id, status: "LIVE", bidCount: a.bidCount, endsAt: { gt: new Date() } },
        data: { currentBid: amountRaw, bidCount: { increment: 1 }, endsAt: newEndsAt },
      });
      if (cas.count === 0) throw new BidError("BID_RACE");

      // 2) Refund + mark the previous top bid — a CREDIT, always safe, and
      //    done BEFORE the debit so a self-raise only needs the delta free
      //    (the raiser's own prior lock is released first).
      if (a.topBidId) {
        const prev = await tx.auctionBid.update({
          where: { id: a.topBidId },
          data: { outbid: true },
          select: { bidderUserId: true, amount: true },
        });
        if (currency === "DIAMONDS") {
          await tx.user.update({
            where: { id: prev.bidderUserId },
            data: { greenDiamonds: { increment: Number(prev.amount) } },
          });
        }
      }

      // 3) Guarded debit — AFTER the CAS, so a lost race never burns money;
      //    count 0 = overdraft → THROW to roll back the whole tx.
      if (currency === "DIAMONDS") {
        const debit = await tx.user.updateMany({
          where: { id: user.id, greenDiamonds: { gte: Number(amountRaw) } },
          data: { greenDiamonds: { decrement: Number(amountRaw) } },
        });
        if (debit.count === 0) throw new BidError("INSUFFICIENT_DIAMONDS");
      }

      const bid = await tx.auctionBid.create({
        data: {
          auctionId: id,
          bidderUserId: user.id,
          bidderWallet: wallets[0] ?? null,
          amount: amountRaw,
        },
        select: { id: true },
      });
      await tx.auction.update({ where: { id }, data: { topBidId: bid.id } });

      return { ok: true as const, newEndsAt, extended, bids: a.bidCount + 1 };
    });

    // Broadcast — per-auction channel + the board channel. Uses the stored
    // raw (not body.amount) so displayed value == the value on the row, and
    // carries bidderUserId so a bidder's own client filters the self-echo.
    const event: AuctionBidEvent = {
      auctionId: id,
      currentBid: bidAmountDisplay,
      bids: result.bids,
      endsAt: result.newEndsAt.toISOString(),
      bidder: user.username ?? "anon",
      bidderUserId: user.id,
      extended: result.extended,
    };
    const payload = { type: "broadcast" as const, event: AUCTION_BID_EVENT, payload: event };
    // Hold + remove the channels so the singleton admin client doesn't leak
    // a RealtimeChannel per bid.
    const chAuction = supabaseAdmin.channel(auctionChannel(id));
    const chBoard = supabaseAdmin.channel(AUCTIONS_BOARD_CHANNEL);
    try {
      await Promise.all([chAuction.send(payload), chBoard.send(payload)]);
    } catch (e) {
      console.warn("[auctions] broadcast failed:", e instanceof Error ? e.message : e);
    } finally {
      void supabaseAdmin.removeChannel(chAuction);
      void supabaseAdmin.removeChannel(chBoard);
    }

    return NextResponse.json({
      ok: true,
      currentBid: bidAmountDisplay,
      bids: result.bids,
      endsAt: result.newEndsAt.toISOString(),
      extended: result.extended,
    });
  } catch (err) {
    if (err instanceof BidError) {
      const status = err.code === "INSUFFICIENT_DIAMONDS" ? 402 : 409;
      const message =
        err.code === "INSUFFICIENT_DIAMONDS"
          ? "Not enough diamonds — your balance covers the whole bid while you lead."
          : "Someone bid at the same moment — check the new minimum and go again.";
      // BID_RACE means the row moved under us — re-read it so the loser gets
      // the FRESH minimum in the same field BID_TOO_LOW uses (BidModal reads
      // `minNext` for both). Without it the input refills with the stale
      // minimum and the retry bounces off BID_TOO_LOW.
      if (err.code === "BID_RACE") {
        const fresh = await prisma.auction
          .findUnique({
            where: { id },
            select: { startPrice: true, currentBid: true, minIncrement: true },
          })
          .catch(() => null);
        if (fresh) {
          const freshMin =
            fresh.currentBid != null
              ? fresh.currentBid + fresh.minIncrement
              : fresh.startPrice;
          return NextResponse.json(
            {
              error: err.code,
              message,
              minNext: toDisplay(freshMin, currency),
            },
            { status }
          );
        }
      }
      return NextResponse.json({ error: err.code, message }, { status });
    }
    console.error("[auctions/bid] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
