import "server-only";

// Cross-surface USDC replay guard (P4 security finding).
//
// THE BUG CLASS: every USDC confirm endpoint verifies "the treasury
// (and/or another recipient) was credited ≥ $X by a tx the claimant
// signed" — and verifyUsdcPayment deliberately accepts OVER-payment
// (`delta >= expected`). Idempotency, however, lived in per-surface
// tables (Payment.externalId for matrix/org, CreatorSubPayment
// .txSignature for creator subs, SuperChat.txSignature for super
// chats). One real on-chain payment could therefore be redeemed on
// MULTIPLE surfaces: e.g. a $500/mo creator sub routes a $35 fee leg
// to the treasury — replaying that same signature at
// /api/subscriptions/solana/create ("treasury got ≥ $18, payer
// signed") minted a FREE Matrix month on top of the sub.
//
// THE RULE: one on-chain signature redeems on EXACTLY ONE surface,
// ever. Every USDC confirm endpoint FIRST does its own-table dupe
// check (same-surface retries stay idempotent `alreadyApplied` no-ops),
// THEN calls this cross-surface probe and rejects with
// 409 SIGNATURE_ALREADY_USED when any OTHER ledger owns the signature.
//
// Adding a new USDC surface? Give it a unique signature column AND add
// that column here.
import { prisma } from "@/lib/prisma";
import { creatorSubPaymentExists } from "@/lib/creatorSubs";

export async function usdcSignatureAlreadyUsed(
  signature: string
): Promise<boolean> {
  const [payment, superChat, creatorSub] = await Promise.all([
    // Matrix USDC subs + org USDC checkouts (+ Stripe rows, which can
    // never collide with a Solana signature — harmless).
    prisma.payment.findUnique({
      where: { externalId: signature },
      select: { id: true },
    }),
    // Super chats — also treasury-crediting when no receiver is set.
    // (Field is txHash; only PAID rows have consumed the signature —
    // a PENDING row that never confirmed doesn't own it.)
    prisma.superChat.findFirst({
      where: { txHash: signature, status: "PAID" },
      select: { id: true },
    }),
    // Creator-sub payments (raw-SQL bridge; false pre-migration, when
    // no creator-sub payment can exist anyway).
    creatorSubPaymentExists(signature),
  ]);
  return !!payment || !!superChat || creatorSub;
}
