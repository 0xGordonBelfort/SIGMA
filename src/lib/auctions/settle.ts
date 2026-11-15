import "server-only";

// Auctions — close/settle engine. Finds LIVE auctions whose clock has died
// and settles each one in its OWN transaction: LIVE → ENDED, award the item
// to the highest bidder (when the reserve is met), resolve the DIAMONDS lock,
// and open the winner's claim window.
//
// MONEY MODEL (why this is simple + safe): every new bid already refunds the
// PREVIOUS top bidder in the same transaction (see the bid route), so at
// close the ONLY locked diamonds are the current top bidder's. Settlement
// therefore resolves exactly one lock per auction:
//   • SOLD (top bid meets reserve): the winner was already debited at bid
//     time, so credit the SELLER the winning amount.
//     winnerUserId / winningBid / claimExpiresAt are stamped.
//     NOT AN ESCROW — this moves CURRENCY only. Nothing here, and nothing in
//     /[id]/claim (which only stamps claimedAt), can force the seller to
//     deliver the item; that is the phase-2 on-chain escrow. Until it lands,
//     POST /api/auctions refuses NFT+DIAMONDS from non-admin sellers, so
//     every DIAMONDS auction created after that gate has an admin seller.
//     Rows created BEFORE it can still credit any seller and are settled
//     unchanged ON PURPOSE: the top bidder was debited at bid time, so
//     withholding the credit would strand their diamonds, not protect them.
//   • NO SALE (no bids, or top bid below reserve): DIAMONDS — refund the top
//     bidder's lock; no winner.
//
// Idempotent + concurrency-safe: the LIVE → ENDED flip is a guarded
// updateMany (status LIVE + endsAt elapsed), so a second run (or two workers)
// can never double-settle — the loser's flip matches 0 rows and skips before
// any money moves. Capped batch, per-auction failures are logged and never
// abort the run. Bids inside the final 2 minutes extend endsAt (anti-snipe),
// so a truly-elapsed auction has no in-flight bid to race.

// DIAMONDS ONLY. SOL auctions settle ON CHAIN through the escrow program
// (programs/sigma-nft-auction): the crank sends `settle`, and the chain, not
// this ledger, decides who won. If this cron flipped a SOL row to ENDED it
// would hijack an escrowed auction (docs/auction-p0-app-work-2026-11-14.md
// §6.1), so it never selects one. The legacy signed-memo SOL path is deleted
// (decision 10) and zero SOL rows exist (checked 2026-11-14). PR B narrows
// this further to settlementMode null or DIAMONDS_V2 once the column exists.

import { prisma } from "@/lib/prisma";

const CLAIM_WINDOW_MS = 3 * 24 * 60 * 60 * 1000; // 3 days to claim/reveal
const BATCH = 200;

export interface SettleSummary {
  scanned: number;
  settled: number;
  sold: number;
  noSale: number;
  failed: number;
}

type Outcome = "sold" | "noSale" | "skip";

async function settleOne(id: string, now: Date): Promise<Outcome> {
  return prisma.$transaction(async (tx) => {
    const a = await tx.auction.findUnique({
      where: { id },
      select: {
        status: true,
        endsAt: true,
        currency: true,
        currentBid: true,
        reservePrice: true,
        topBidId: true,
        sellerUserId: true,
      },
    });
    if (!a || a.status !== "LIVE" || a.endsAt > now) return "skip";
    if (a.currency !== "DIAMONDS") return "skip"; // see the header: chain-settled

    // The top bid is the single not-outbid bid (or none).
    const topBid = a.topBidId
      ? await tx.auctionBid.findUnique({
          where: { id: a.topBidId },
          select: { bidderUserId: true, amount: true },
        })
      : null;

    const meetsReserve = a.reservePrice == null || (a.currentBid ?? 0n) >= a.reservePrice;
    const sold = !!topBid && meetsReserve;

    // Guarded flip LIVE → ENDED. If another run already did it, count is 0 —
    // return skip BEFORE moving any money (that run handled it).
    const flip = await tx.auction.updateMany({
      where: { id, status: "LIVE", currency: "DIAMONDS", endsAt: { lte: now } },
      data: sold
        ? {
            status: "ENDED",
            settledAt: now,
            winnerUserId: topBid!.bidderUserId,
            winningBid: topBid!.amount,
            claimExpiresAt: new Date(now.getTime() + CLAIM_WINDOW_MS),
          }
        : { status: "ENDED", settledAt: now },
    });
    if (flip.count === 0) return "skip";

    // Resolve the one remaining diamond lock.
    if (topBid) {
      if (sold) {
        // Winner already debited at bid → the sale proceeds go to the seller
        // (for loot boxes the seller is the platform account).
        await tx.user.update({
          where: { id: a.sellerUserId },
          data: { greenDiamonds: { increment: Number(topBid.amount) } },
        });
      } else {
        // Reserve not met → the item doesn't sell; refund the top bidder.
        await tx.user.update({
          where: { id: topBid.bidderUserId },
          data: { greenDiamonds: { increment: Number(topBid.amount) } },
        });
      }
    }

    return sold ? "sold" : "noSale";
  });
}

/** Settle every LIVE auction whose clock has died. */
export async function settleEndedAuctions(): Promise<SettleSummary> {
  const now = new Date();
  const rows = await prisma.auction.findMany({
    where: { status: "LIVE", currency: "DIAMONDS", endsAt: { lte: now } },
    orderBy: { endsAt: "asc" },
    take: BATCH,
    select: { id: true },
  });

  const summary: SettleSummary = { scanned: rows.length, settled: 0, sold: 0, noSale: 0, failed: 0 };
  for (const { id } of rows) {
    try {
      const outcome = await settleOne(id, now);
      if (outcome === "skip") continue;
      summary.settled += 1;
      if (outcome === "sold") summary.sold += 1;
      else summary.noSale += 1;
    } catch (e) {
      summary.failed += 1;
      console.error(`[auctions/settle] failed for ${id}:`, e instanceof Error ? e.message : e);
    }
  }
  return summary;
}
