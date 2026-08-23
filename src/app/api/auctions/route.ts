import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { isAdminUser } from "@/lib/admin";
import { canPostBounty } from "@/lib/bagwork/entitlement";
import { getAuctions, toRawUnits, toDisplay } from "@/lib/auctions/getAuctions";
import type { AuctionCurrency } from "@/lib/auctions/types";

export const dynamic = "force-dynamic";

// GET /api/auctions — the live board (the client refetches this as the
// polling fallback behind the broadcast channels).
export async function GET() {
  const user = await getCurrentUser();
  const auctions = await getAuctions(user?.id ?? null);
  return NextResponse.json({ auctions });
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
  durationSecs: z.number().int().min(3600).max(30 * 24 * 3600),
  odds: OddsSchema.optional(),
  assetId: z.string().trim().min(32).max(64).optional(),
});

// POST /api/auctions — create a DRAFT auction (subscriber-gated). NFT auctions
// are listed (DRAFT → LIVE) by a wallet signature via /[id]/list; loot boxes
// are PLATFORM-ONLY (founder/admin) and publish straight to LIVE. The DB row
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
  const minStart = currency === "SOL" ? 0.01 : 1;
  if (body.startPrice < minStart) {
    return NextResponse.json(
      {
        error: "START_TOO_LOW",
        // USD-first: never a SOL figure in user-facing copy — the client
        // states the dollar minimum; diamonds keep their count.
        message:
          currency === "SOL"
            ? "Start price is below the minimum."
            : `Start price must be at least ${minStart} diamonds.`,
      },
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

  const limit = rateLimit(`auctions:create:${user.id}`, { max: 15, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  // Always a DRAFT — /[id]/list takes it LIVE (NFT: wallet signature; loot
  // box: platform publish). endsAt is provisional here and re-stamped from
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
        assetId: body.assetId ?? null,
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
      // NFT auctions need a wallet-signed listing memo before going LIVE;
      // loot boxes publish with no signature (platform).
      needsSignature: body.kind === "NFT",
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
