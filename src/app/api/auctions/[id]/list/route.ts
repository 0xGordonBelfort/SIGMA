import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAdminUser } from "@/lib/admin";

export const dynamic = "force-dynamic";

// POST /api/auctions/[id]/list — takes a DRAFT auction LIVE. Platform sellers
// only (founder/admin): loot boxes, and NFT auctions priced in diamonds
// (which POST /api/auctions already restricts to platform sellers). SOL
// listings are refused (ESCROW_PENDING): the signed-memo listing attestation
// is deleted (decision 10) and SOL listings return as the escrow program's
// create_auction in PR C (docs/auction-p0-app-work-2026-11-14.md). It flips
// DRAFT → LIVE and stamps endsAt from now. Idempotent: an already-LIVE
// auction short-circuits (retry-safe).

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  const a = await prisma.auction.findUnique({
    where: { id },
    select: { sellerUserId: true, status: true, kind: true, currency: true, durationSecs: true },
  });
  if (!a) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (a.sellerUserId !== user.id) return NextResponse.json({ error: "NOT_SELLER" }, { status: 403 });
  if (a.status === "LIVE") return NextResponse.json({ ok: true, alreadyLive: true });
  if (a.status !== "DRAFT") return NextResponse.json({ error: "BAD_STATE" }, { status: 409 });

  if (a.currency === "SOL") {
    return NextResponse.json(
      { error: "ESCROW_PENDING", message: "SOL auctions open with on-chain escrow. Not live yet." },
      { status: 409 }
    );
  }
  // Diamond auctions publish with no signature, and only by a platform
  // seller (loot boxes are platform-only; NFT+DIAMONDS is gated at create).
  if (!isAdminUser(user as { isAdmin?: boolean; email?: string })) {
    return NextResponse.json({ error: "NOT_PLATFORM", message: "Only platform drops can be published right now." }, { status: 403 });
  }

  const endsAt = new Date(Date.now() + a.durationSecs * 1000);
  try {
    // Guarded flip — only from DRAFT.
    const flipped = await prisma.auction.updateMany({
      where: { id, status: "DRAFT", sellerUserId: user.id },
      data: { status: "LIVE", endsAt },
    });
    if (flipped.count === 0) {
      // A concurrent /list already flipped it — idempotent success, not a 409.
      const cur = await prisma.auction.findUnique({ where: { id }, select: { status: true } });
      if (cur?.status === "LIVE") return NextResponse.json({ ok: true, alreadyLive: true });
      return NextResponse.json({ error: "BAD_STATE" }, { status: 409 });
    }
  } catch (err) {
    console.error("[auctions/list] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, status: "LIVE", endsAt: endsAt.toISOString() });
}
