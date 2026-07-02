// Verify a Solana USDC payment and create / extend a subscription period.
// Frontend flow:
//   1. GET this route → { destination, mint, amountUsd, amountAtomic }
//      so the client can build the SPL transfer instruction without
//      having to bake the treasury address into the bundle.
//   2. User signs+sends USDC transfer of $18 to TREASURY_ADDRESS via
//      Phantom (or any other Solana wallet) using the values above.
//   3. POST { signature, walletAddress } here once the tx is confirmed
//   4. We verify on-chain, then create a Subscription + Payment row
//      (and an AffiliatePayout if the user came in via a referral).
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { verifyUsdcPayment } from "@/lib/solana";
import { affiliateCutCents, SUBSCRIPTION_PRICE_USD } from "@/lib/stripe";

const Schema = z.object({
  signature: z.string().min(20),
  walletAddress: z.string().min(32),
});

/**
 * GET — return the parameters the client needs to build the on-chain
 * USDC transfer. Mirrors the init step of the org USDC checkout +
 * super-chats USDC flow so every USDC payment surface in the app uses
 * the same shape.
 *
 * Response:
 *   {
 *     destination: string,    // base58 treasury address
 *     mint: string,           // base58 USDC mint
 *     amountUsd: number,      // 18
 *     amountAtomic: number,   // 18_000_000 (USDC = 6 decimals)
 *   }
 */
export async function GET() {
  try {
    await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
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

  // USDC has 6 decimals — multiply the dollar amount by 1_000_000 to
  // get the atomic amount the SPL transfer instruction needs.
  const amountUsd = SUBSCRIPTION_PRICE_USD;
  const amountAtomic = amountUsd * 1_000_000;

  return NextResponse.json({
    destination,
    mint,
    amountUsd,
    amountAtomic,
  });
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let parsed: z.infer<typeof Schema>;
  try {
    parsed = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const { signature, walletAddress } = parsed;

  // Idempotency
  const dupe = await prisma.payment.findUnique({ where: { externalId: signature } });
  if (dupe) return NextResponse.json({ ok: true, alreadyApplied: true });

  const ok = await verifyUsdcPayment({
    signature,
    expectedUsdc: SUBSCRIPTION_PRICE_USD,
    fromWallet: walletAddress,
  });
  if (!ok) return NextResponse.json({ error: "PAYMENT_NOT_VERIFIED" }, { status: 402 });

  const amountUsdCents = SUBSCRIPTION_PRICE_USD * 100;
  const now = new Date();
  const periodEnd = new Date(now);
  periodEnd.setMonth(periodEnd.getMonth() + 1);

  const result = await prisma.$transaction(async (tx) => {
    // Save the wallet on the user if missing
    if (!user!.walletAddress) {
      await tx.user.update({
        where: { id: user!.id },
        data: { walletAddress },
      });
    }

    const sub = await tx.subscription.create({
      data: {
        userId: user!.id,
        method: "SOLANA",
        status: "ACTIVE",
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
      },
    });

    const payment = await tx.payment.create({
      data: {
        userId: user!.id,
        subscriptionId: sub.id,
        amountUsdCents,
        method: "SOLANA",
        externalId: signature,
        status: "succeeded",
      },
    });

    // Affiliate payout (39% — see AFFILIATE_PERCENTAGE in src/lib/stripe.ts)
    const affiliate = await tx.affiliate.findUnique({
      where: { referredId: user!.id },
    });
    if (affiliate) {
      await tx.affiliatePayout.create({
        data: {
          affiliateId: affiliate.id,
          paymentId: payment.id,
          payeeId: affiliate.referrerId,
          amountUsdCents: affiliateCutCents(amountUsdCents),
          method: "SOLANA",
          status: "pending",
        },
      });
    }

    return { sub, payment };
  });

  return NextResponse.json({ ok: true, ...result });
}
