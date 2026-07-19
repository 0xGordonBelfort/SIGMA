// Add a member by @handle / list members
// Adding a member updates the Stripe seat quantity (if subscription exists).
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { stripe } from "@/lib/stripe";

const AddSchema = z.object({
  username: z
    .string()
    .min(1)
    .max(20)
    .transform((s) => s.replace(/^@/, "").toLowerCase()),
});

export async function GET(
  _: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const org = await prisma.organization.findUnique({ where: { slug } });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const members = await prisma.organizationMember.findMany({
    where: { organizationId: org.id, status: "ACTIVE" },
    include: {
      user: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
    },
    orderBy: { addedAt: "desc" },
  });
  return NextResponse.json({ members });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { slug } = await params;
  const org = await prisma.organization.findUnique({ where: { slug } });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (org.ownerId !== user.id)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  // Only a paid-up org may add seats. PENDING_PAYMENT / PAST_DUE /
  // CANCELED orgs used to accept adds silently — minting Δ-eligible
  // rows (and, on a later reactivation, surprise seat charges) for an
  // org that isn't paying. 409: the org exists and the request is
  // well-formed, but its billing state conflicts with adding seats.
  if (org.status !== "ACTIVE") {
    return NextResponse.json({ error: "ORG_NOT_ACTIVE" }, { status: 409 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let username: string;
  try {
    ({ username } = AddSchema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const target = await prisma.user.findUnique({ where: { username } });
  if (!target)
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });

  const member = await prisma.organizationMember.upsert({
    where: {
      organizationId_userId: { organizationId: org.id, userId: target.id },
    },
    update: { status: "ACTIVE", removedAt: null },
    create: {
      organizationId: org.id,
      userId: target.id,
      addedById: user.id,
      status: "ACTIVE",
    },
    include: {
      user: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
    },
  });

  // Sync the Stripe seat quantity, if there's an active subscription.
  // Recount ACTIVE rows AFTER the upsert — the old `_count.members + 1`
  // counted REMOVED rows too (every past member inflated the quantity →
  // over-billing) and double-counted an idempotent re-add.
  const newSeatCount = await prisma.organizationMember.count({
    where: { organizationId: org.id, status: "ACTIVE" },
  });
  if (org.stripeSubscriptionId && org.seatSubscriptionItem) {
    try {
      await stripe.subscriptionItems.update(org.seatSubscriptionItem, {
        quantity: newSeatCount,
        proration_behavior: "create_prorations",
      });
    } catch (e) {
      // Don't fail the add — log and continue
      console.error("Stripe seat qty update failed:", e);
    }
  }

  // Authoritative billing readout for the add UI. Stripe orgs prorate
  // the new seat immediately; USDC orgs have NO mid-cycle charge — the
  // seat bills at the NEXT renewal (the renewal quote recomputes
  // $99 + $9 × ACTIVE seats), and the UI must say so up front so the
  // owner isn't surprised by the bigger renewal.
  const billing = {
    seats: newSeatCount,
    monthlyUsd: 99 + newSeatCount * 9,
    method: org.stripeSubscriptionId ? ("stripe" as const) : ("usdc" as const),
    billsAtNextRenewal: !org.stripeSubscriptionId,
  };

  return NextResponse.json({ member, billing });
}
