import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import bs58 from "bs58";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getConnection } from "@/lib/solanaConfig";
import { toRawUnits, toDisplay } from "@/lib/auctions/getAuctions";
import { bidMemoText, MEMO_PROGRAM_ID } from "@/lib/auctions/bidTx";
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
//   • SOL (phase 1): the bid is a wallet-SIGNED on-chain memo tx
//     ("sigma-bid:{auctionId}:{amountRaw}") verified here — proof-of-wallet
//     with a real network fee; funds settle at win via the marketplace
//     one-tx pattern (auction escrow program = phase 2).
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
  /** SOL bids: the signed memo transaction signature. */
  signature: z.string().min(32).max(120).optional(),
});

async function verifyBidMemo(
  signature: string,
  expected: { auctionId: string; amountRaw: bigint; userId: string; wallets: string[] }
): Promise<{ ok: true } | { ok: false; error: string; message: string }> {
  let connection;
  try {
    connection = getConnection();
  } catch {
    return { ok: false, error: "RPC_UNAVAILABLE", message: "Could not reach the RPC." };
  }
  const tx = await connection.getParsedTransaction(signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (!tx) return { ok: false, error: "TX_NOT_FOUND", message: "Bid transaction not found." };
  if (tx.meta?.err) return { ok: false, error: "TX_FAILED", message: "Bid transaction failed on-chain." };
  // Freshness: a stale memo can't be replayed later (txSig is also @unique on
  // the bid row). A missing blockTime is treated as stale — never waved through.
  if (!tx.blockTime || Date.now() / 1000 - tx.blockTime > 10 * 60) {
    return { ok: false, error: "TX_STALE", message: "That bid signature is too old — sign a fresh one." };
  }
  const want = bidMemoText(expected.auctionId, expected.amountRaw, expected.userId);
  const memoOk = tx.transaction.message.instructions.some((ix) => {
    if ("parsed" in ix) {
      return ix.program === "spl-memo" && String(ix.parsed) === want;
    }
    // Partially-decoded memo (RPC couldn't parse it): decode the raw data
    // ourselves and content-check it — NEVER accept on program id alone.
    if (ix.programId.equals(MEMO_PROGRAM_ID) && "data" in ix && typeof ix.data === "string") {
      try {
        return Buffer.from(bs58.decode(ix.data)).toString("utf8") === want;
      } catch {
        return false;
      }
    }
    return false;
  });
  if (!memoOk) {
    return { ok: false, error: "WRONG_MEMO", message: "Signature doesn't carry this exact bid." };
  }
  const signedByBidder = tx.transaction.message.accountKeys.some(
    (k) => k.signer && expected.wallets.includes(k.pubkey.toBase58())
  );
  if (!signedByBidder) {
    return { ok: false, error: "WRONG_SIGNER", message: "The bid wasn't signed by your wallet." };
  }
  return { ok: true };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  const gate = rateLimit(`auctions:bid:${user.id}`, { max: 30, windowMs: 60_000 });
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
  const amountRaw = toRawUnits(body.amount, currency);
  const minNext = a.currentBid != null ? a.currentBid + a.minIncrement : a.startPrice;
  if (amountRaw < minNext) {
    return NextResponse.json(
      {
        error: "BID_TOO_LOW",
        // USD-first: no SOL figures in user-facing copy — the modal has
        // already repriced to the fresh minimum (minNext rides the payload).
        message:
          currency === "SOL"
            ? "Bid too low — go again at the fresh minimum."
            : `Minimum bid is ${toDisplay(minNext, currency)} diamonds.`,
        minNext: toDisplay(minNext, currency),
      },
      { status: 409 }
    );
  }

  // Wallet binding.
  const wallets = await prisma.user
    .findUnique({ where: { id: user.id }, select: { embeddedWalletAddress: true, walletAddress: true } })
    .then((u) => [u?.embeddedWalletAddress, u?.walletAddress].filter((w): w is string => !!w));

  if (currency === "SOL") {
    if (!body.signature) {
      return NextResponse.json({ error: "SIGNATURE_REQUIRED", message: "This bid must be wallet-signed." }, { status: 400 });
    }
    if (wallets.length === 0) {
      return NextResponse.json({ error: "NO_WALLET", message: "Connect a wallet to bid." }, { status: 400 });
    }
    const verified = await verifyBidMemo(body.signature, { auctionId: id, amountRaw, userId: user.id, wallets });
    if (!verified.ok) {
      return NextResponse.json({ error: verified.error, message: verified.message }, { status: 400 });
    }
  }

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
          txSig: body.signature ?? null,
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
    // txSig @unique → the same signed memo can't place two bids.
    if (err instanceof Error && err.message.includes("Unique constraint")) {
      return NextResponse.json({ error: "SIGNATURE_REUSED", message: "That bid signature was already used." }, { status: 409 });
    }
    console.error("[auctions/bid] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
