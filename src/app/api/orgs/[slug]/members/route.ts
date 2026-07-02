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
  const org = await prisma.organization.findUnique({
    where: { slug },
    include: { _count: { select: { members: true } } },
  });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (org.ownerId !== user.id)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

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

  // Bump Stripe seat quantity, if there's an active subscription
  if (org.stripeSubscriptionId && org.seatSubscriptionItem) {
    const newSeatCount = (org._count.members ?? 0) + 1;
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

  return NextResponse.json({ member });
}
