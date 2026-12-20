import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { isAdminUser } from "@/lib/admin";
import { canPostBounty } from "@/lib/bagwork/entitlement";
import { readAuctions, getWonAuctions, toRawUnits, toDisplay } from "@/lib/auctions/getAuctions";
import { getDemoMode } from "@/lib/demoModeServer";
import type { AuctionCurrency } from "@/lib/auctions/types";

export const dynamic = "force-dynamic";

// GET /api/auctions — the live board (the client refetches this as the
// polling fallback behind the broadcast channels).
export async function GET() {
  const [user, demo] = await Promise.all([getCurrentUser(), getDemoMode()]);
  const [board, won] = await Promise.all([
    readAuctions(user?.id ?? null, demo),
    // The viewer's settled wins — the board is LIVE-only, so without this a
    // winner had no way back to an auction once it ended (audit F183).
    getWonAuctions(user?.id ?? null),
  ]);
  // `error` is there only when the board's own read failed. The rows beside
  // it are then the demo seed or none, so a reader can tell "could not load"
  // from "no auctions" without the status changing for readers that only
  // want the rows.
  return NextResponse.json(
    board.failed ? { auctions: board.auctions, won, error: "READ_FAILED" } : { auctions: board.auctions, won }
  );
}

// Amount ceilings mirror the bid route. HISTORY: an Int32-overflow guard for
// the old greenDiamonds Int column; BigInt now (phase 4, M1) — the remaining
// constraints are JS number precision (≪ 2^53) + sanity. Relaxed 1e12 → 1e15.
const MAX_AMOUNT = 1e15;

const OddsSchema = z
  .array(
    z.object({
      label: z.string().trim().min(1).max(24),
      // "r,g,b" — validated so a broken value can't reach the card renderer.
      rgb: z.string().trim().regex(/^\d{1,3},\d{1,3},\d{1,3}$/, "rgb must be r,g,b"),
    })
  )
  .max(6);

const CreateSchema = z.object({
  kind: z.enum(["NFT", "LOOT_BOX"]),
  title: z.string().trim().min(3).max(80),
  description: z.string().trim().max(2000).optional(),
  imageUrl: z.string().url().max(600).optional(),
  glyph: z.string().trim().max(8).default("◆"),
  tier: z.enum(["gold", "blue", "green"]).nullable().default(null),
  currency: z.enum(["SOL", "DIAMONDS"]),
  startPrice: z.number().positive().finite().max(MAX_AMOUNT),
  minIncrement: z.number().positive().finite().max(MAX_AMOUNT),
  reservePrice: z.number().positive().finite().max(MAX_AMOUNT).optional(),
  // No minimum duration (founder D12, 2026-11-15): any length, even 20
  // minutes. The 30-day ceiling matches the escrow program's MAX_DURATION_SECS.
  durationSecs: z.number().int().positive().max(30 * 24 * 3600),
  odds: OddsSchema.optional(),
  // assetId is deliberately NOT accepted. A client-supplied id proved nothing
  // (no DAS lookup, no owner match) and it was the sole input behind the
  // "verified cNFT" badge. No client ever sent it — CreateAuctionModal's
  // payload has no such field — and zod strips unknown keys, so dropping it
  // 400s nobody. Auction.assetId stays in the schema for the phase-2 custody
  // wiring, which must write it from a VERIFIED DAS read.
});

// POST /api/auctions — create a DRAFT auction (subscriber-gated), listed
// (DRAFT → LIVE) via /[id]/list by a platform seller. SOL is refused until
// on-chain escrow lands; loot boxes are PLATFORM-ONLY (founder/admin). The DB row
// is created here, then the modal's step-3 owns a stable auctionId so a retry
// can never mint a duplicate auction.
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const gate = await canPostBounty(user.id);
  if (!gate.ok) {
    return NextResponse.json(
      { error: "NOT_SUBSCRIBED", message: "Creating auctions needs an active subscription." },
      { status: 403 }
    );
  }

  let body: z.infer<typeof CreateSchema>;
  try {
    body = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Loot boxes are platform-authored only (their odds table must be trusted).
  const isPlatform = isAdminUser(user as { isAdmin?: boolean; email?: string });
  if (body.kind === "LOOT_BOX" && !isPlatform) {
    return NextResponse.json(
      { error: "NOT_PLATFORM", message: "Loot boxes are platform-only drops." },
      { status: 403 }
    );
  }
  if (body.kind === "LOOT_BOX" && (!body.odds || body.odds.length === 0)) {
    return NextResponse.json({ error: "ODDS_REQUIRED", message: "A loot box needs an odds table." }, { status: 400 });
  }

  const currency = body.currency as AuctionCurrency;

  // SOL is closed until the on-chain escrow flow lands (PR C,
  // docs/auction-p0-app-work-2026-11-14.md). The signed-memo SOL path moved
  // no money and could not make the seller deliver; it is deleted
  // (decision 10). Loot boxes are sealed items on the same escrow path (D4).
  if (currency === "SOL") {
    return NextResponse.json(
      { error: "ESCROW_PENDING", message: "SOL auctions open with on-chain escrow. Not live yet." },
      { status: 409 }
    );
  }

  // NO ITEM ESCROW (phase 1). DIAMONDS is the one path where the PLATFORM
  // itself moves value: the bidder is debited at bid time (bid/route.ts) and
  // settle.ts credits the SELLER at close, while /[id]/claim only stamps
  // claimedAt — nothing can force the seller to deliver. Until the phase-2
  // escrow lands, only platform sellers (the same admin gate loot boxes use)
  // may price an NFT auction in diamonds. (SOL is closed above until escrow.)
  // Failure direction: firing wrongly costs a non-admin seller the diamond
  // option (they wait for escrow); failing to fire hands a
  // stranger a bidder's real diamonds. Create-time only — existing rows are
  // left alone on purpose, because refusing to settle one would strand the
  // diamonds the top bidder was ALREADY debited.
  // The error code is deliberately NOT "NOT_PLATFORM": CreateAuctionModal
  // maps that code to the loot-box copy, so a new code is what makes the
  // modal fall through to `message` and show the right sentence.
  if (body.kind === "NFT" && currency === "DIAMONDS" && !isPlatform) {
    return NextResponse.json(
      {
        error: "DIAMONDS_NFT_PLATFORM_ONLY",
        message:
          "NFT auctions priced in diamonds are platform-only. NFT auctions open to everyone with on-chain escrow.",
      },
      { status: 403 }
    );
  }

  const minStart = 1;
  if (body.startPrice < minStart) {
    return NextResponse.json(
      { error: "START_TOO_LOW", message: `Start price must be at least ${minStart} diamonds.` },
      { status: 400 }
    );
  }
  if (body.reservePrice != null && body.reservePrice < body.startPrice) {
    return NextResponse.json(
      { error: "RESERVE_BELOW_START", message: "The reserve can't be below the start price." },
      { status: 400 }
    );
  }
  // The increment must be at least 1 base unit — otherwise it rounds to 0 and
  // the bid route's min-increment rule (currentBid + increment) is defeated
  // (a bidder could re-take the top at the same price forever).
  if (toRawUnits(body.minIncrement, currency) <= 0n) {
    return NextResponse.json(
      { error: "INCREMENT_TOO_LOW", message: "The minimum increment is too small." },
      { status: 400 }
    );
  }

  const limit = await rateLimit(`auctions:create:${user.id}`, { max: 15, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  // Always a DRAFT — /[id]/list takes it LIVE (platform publish). endsAt is provisional here and re-stamped from
  // now when it actually goes live, so a draft doesn't burn its own clock.
  const endsAt = new Date(Date.now() + body.durationSecs * 1000);

  let auction: { id: string; status: string };
  try {
    auction = await prisma.auction.create({
      data: {
        kind: body.kind,
        title: body.title,
        description: body.description ?? null,
        imageUrl: body.imageUrl ?? null,
        glyph: body.glyph,
        tier: body.tier,
        currency,
        startPrice: toRawUnits(body.startPrice, currency),
        minIncrement: toRawUnits(body.minIncrement, currency),
        reservePrice: body.reservePrice != null ? toRawUnits(body.reservePrice, currency) : null,
        durationSecs: body.durationSecs,
        endsAt,
        status: "DRAFT",
        odds: body.odds ?? undefined,
        sellerUserId: user.id,
      },
      select: { id: true, status: true },
    });
  } catch (err) {
    console.error("[auctions] create failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "DB_NOT_READY", message: "Auctions aren't provisioned yet." }, { status: 503 });
  }

  return NextResponse.json({
    ok: true,
    auctionId: auction.id,
    listing: {
      // The memo listing signature is deleted (decision 10); diamond
      // auctions publish with no signature.
      needsSignature: false,
      status: auction.status,
      durationSecs: body.durationSecs,
    },
    display: {
      title: body.title,
      kind: body.kind,
      currency,
      startPrice: body.startPrice,
      minIncrement: body.minIncrement,
      reservePrice: body.reservePrice ?? null,
      durationSecs: body.durationSecs,
      endsAt: endsAt.toISOString(),
    },
  });
}
