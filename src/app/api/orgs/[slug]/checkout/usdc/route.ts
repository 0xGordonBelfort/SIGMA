// USDC checkout for an org subscription. Returns the destination wallet,
// USDC mint, and current monthly amount so the client can sign + send the
// transfer with their connected Phantom / MetaMask wallet. The client then
// PATCHes back with the on-chain tx signature to mark the subscription paid.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { affiliateCutCents } from "@/lib/stripe";
import {
  resolveOrgDiscountCode,
  bumpDiscountRedemption,
  isUserOrgWhitelisted,
  applyPercentOffCents,
} from "@/lib/org-billing";

const BASE_USD = 99;
const SEAT_USD = 9;

const InitSchema = z.object({
  discountCode: z.string().min(1).max(40).nullable().optional(),
});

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
  if (org.ownerId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Single source of truth for every on-chain USDC payment in the app —
  // org subscriptions, super chats, user subscriptions all converge here.
  // Whitelist path — flip ACTIVE for free, skip USDC.
  if (await isUserOrgWhitelisted(user.id)) {
    const now = new Date();
    const monthFromNow = new Date(now);
    monthFromNow.setMonth(monthFromNow.getMonth() + 1);
    await prisma.organization.update({
      where: { id: org.id },
      data: { status: "ACTIVE", currentPeriodEnd: monthFromNow },
    });
    return NextResponse.json({ activated: true, free: true });
  }

  const destination = process.env.SOLANA_TREASURY_ADDRESS;
  const mint = process.env.NEXT_PUBLIC_USDC_MINT;
  if (!destination || !mint) {
    return NextResponse.json(
      {
        error:
          "SOLANA_TREASURY_ADDRESS and NEXT_PUBLIC_USDC_MINT must be configured.",
      },
      { status: 500 }
    );
  }

  // Optional discount code — applied to the dollar total before we
  // convert to atomic USDC.
  let parsedBody: z.infer<typeof InitSchema> = {};
  try {
    parsedBody = InitSchema.parse(await req.json());
  } catch {
    /* empty body is fine */
  }
  let appliedDiscount: { code: string; percentOff: number } | null = null;
  if (parsedBody.discountCode) {
    const resolved = await resolveOrgDiscountCode(parsedBody.discountCode);
    if (!resolved) {
      return NextResponse.json({ error: "CODE_REQUIRED" }, { status: 400 });
    }
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: 400 });
    }
    appliedDiscount = {
      code: resolved.code,
      percentOff: resolved.percentOff,
    };
    bumpDiscountRedemption(resolved.id).catch(() => {});
  }

  const seats = Math.max(0, org._count.members);
  const grossUsd = BASE_USD + seats * SEAT_USD;
  const grossCents = grossUsd * 100;
  const finalCents = appliedDiscount
    ? applyPercentOffCents(grossCents, appliedDiscount.percentOff)
    : grossCents;
  const amountUsd = finalCents / 100;

  return NextResponse.json({
    orgId: org.id,
    destination,
    mint,
    amountUsd,
    // USDC has 6 decimals.
    amountAtomic: finalCents * 10_000,
    seats,
    discount: appliedDiscount,
  });
}

const ConfirmSchema = z.object({
  txHash: z.string().min(20).max(200),
});

// PATCH → confirm a USDC payment after the client signs and sends. We mark
// the org subscription ACTIVE and record the tx signature on the linked
// Subscription row. A separate worker should re-validate the on-chain
// transfer; failed validation flips the row back to PAST_DUE.
export async function PATCH(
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
  const { txHash } = ConfirmSchema.parse(await req.json());

  const org = await prisma.organization.findUnique({
    where: { slug },
    include: { _count: { select: { members: true } } },
  });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (org.ownerId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Activate the org and create / update its subscription row.
  const now = new Date();
  const monthFromNow = new Date(now);
  monthFromNow.setMonth(monthFromNow.getMonth() + 1);

  // Recompute the gross monthly amount from the live seat count. We
  // intentionally use the gross (pre-discount) amount as the basis
  // for the affiliate payout — admins can adjust if a discount code
  // applied. Matches the server-side math in the GET handler above.
  const seats = Math.max(0, org._count.members);
  const amountUsdCents = (BASE_USD + seats * SEAT_USD) * 100;

  const subRow = await prisma.subscription.upsert({
    where: { externalId: txHash },
    update: {
      status: "ACTIVE",
      currentPeriodStart: now,
      currentPeriodEnd: monthFromNow,
    },
    create: {
      userId: user.id,
      status: "ACTIVE",
      method: "SOLANA",
      externalId: txHash,
      currentPeriodStart: now,
      currentPeriodEnd: monthFromNow,
    },
  });

  await prisma.organization.update({
    where: { id: org.id },
    data: { status: "ACTIVE", currentPeriodEnd: monthFromNow },
  });

  // Record the on-chain payment for ledger + affiliate-payout
  // purposes. `externalId` is the tx signature so the row is unique
  // per on-chain transfer (replay-safe via upsert).
  const payment = await prisma.payment.upsert({
    where: { externalId: txHash },
    update: { status: "succeeded" },
    create: {
      userId: user.id,
      subscriptionId: subRow.id,
      amountUsdCents,
      method: "SOLANA",
      externalId: txHash,
      status: "succeeded",
    },
  });

  // Affiliate payout (20% — AFFILIATE_PERCENTAGE_ORG in
  // src/lib/stripe.ts). Mirrors the Stripe webhook's org branch so
  // both payment rails treat affiliates identically.
  const affiliate = await prisma.affiliate.findUnique({
    where: { referredId: user.id },
  });
  if (affiliate) {
    await prisma.affiliatePayout.upsert({
      where: { id: `${payment.id}-affiliate` },
      update: {},
      create: {
        id: `${payment.id}-affiliate`,
        affiliateId: affiliate.id,
        paymentId: payment.id,
        payeeId: affiliate.referrerId,
        amountUsdCents: affiliateCutCents(amountUsdCents, "org"),
        method: "SOLANA",
        status: "pending",
      },
    });
  }

  return NextResponse.json({ ok: true });
}
