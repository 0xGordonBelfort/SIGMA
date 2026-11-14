// Add a member by @handle / list members
// Adding a member updates the Stripe seat quantity (if subscription exists).
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { syncOrgSeatQuantity } from "@/lib/org-seat-billing";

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

  // ACTIVE orgs add seats (billed now on a card, at renewal on USDC), and
  // PENDING_PAYMENT orgs may configure their team BEFORE paying — the
  // dashboard's flow is "add your team, then pick a payment method", and
  // the first checkout bills every ACTIVE member. That is safe: Δ badges,
  // the 2× diamonds and Bag Work entitlement all require the ORG to be
  // ACTIVE (badges.ts / subscriptionPerks.ts / bagwork/entitlement.ts),
  // so a pending org's rows grant nothing. PAST_DUE / CANCELED still
  // refuse — a lapsed org must renew before it grows.
  if (org.status !== "ACTIVE" && org.status !== "PENDING_PAYMENT") {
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

  // Sync the Stripe seat quantity from a recount of ACTIVE rows AFTER the
  // upsert (creating the seat item on the first add — see
  // @/lib/org-seat-billing). A Stripe failure is REPORTED, never swallowed
  // behind a "prorated on your card" readout.
  const { synced, seats: newSeatCount } = await syncOrgSeatQuantity(org);

  // Authoritative billing readout for the add UI. Stripe orgs prorate
  // the new seat immediately; USDC orgs have NO mid-cycle charge — the
  // seat bills at the NEXT renewal (the renewal quote recomputes
  // $99 + $9 × ACTIVE seats); a PENDING_PAYMENT org's seat bills with its
  // first payment. The UI must say which, up front.
  const billing = {
    seats: newSeatCount,
    monthlyUsd: 99 + newSeatCount * 9,
    method: org.stripeSubscriptionId ? ("stripe" as const) : ("usdc" as const),
    billsAtNextRenewal: !org.stripeSubscriptionId,
    pendingActivation: org.status === "PENDING_PAYMENT",
    stripeSyncFailed: !synced,
  };

  return NextResponse.json({ member, billing });
}
