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

/** Which flow is consuming the signature. Free text by design — a new USDC
 *  surface should be able to protect itself without a migration. */
export type RedemptionSurface =
  | "super_chat"
  | "matrix_sub"
  | "org_checkout"
  | "creator_sub";

/**
 * CLAIM a signature for this surface, atomically. THIS is the guard; the probe
 * below is only a fast path.
 *
 * ⚠️ WHY THE PROBE ALONE WAS NEVER ENOUGH. `usdcSignatureAlreadyUsed` is a
 * READ. Two requests on two different surfaces both read "unused", both pass,
 * and both credit the same payment — check-then-act, and the window is the
 * whole of the on-chain verification that happens between the check and the
 * write (hundreds of milliseconds of RPC). It is not a theoretical race: the
 * verifier accepts OVER-payment, so one large legitimate transfer whose
 * treasury leg clears several surfaces' minimums is redeemable on each of them
 * simultaneously.
 *
 * The unique index on `signature` is the mutual exclusion. Concurrent inserts
 * are serialized by the database and exactly one wins; every loser gets P2002
 * and is refused. No caller can forget to take a lock, because inserting IS
 * taking it.
 *
 * ORDERING AT THE CALL SITE:
 *   1. own-table dupe check   → same-surface retry stays an idempotent no-op
 *   2. VERIFY ON-CHAIN        → never burn a signature for an unpaid claim
 *   3. claimUsdcSignature()   → this
 *   4. credit the user
 * and release() if step 4 throws.
 *
 * Returns true when the caller now owns the signature, false when somebody
 * else already did. Never throws for the contended case.
 */
export async function claimUsdcSignature(
  signature: string,
  surface: RedemptionSurface,
  userId?: string | null
): Promise<boolean> {
  try {
    await prisma.redeemedSignature.create({
      data: { signature, surface, userId: userId ?? null },
    });
    return true;
  } catch (e: unknown) {
    const code = (e as { code?: string } | null)?.code;
    if (code === "P2002") return false;
    // Anything else — connectivity, a missing table pre-migration — must FAIL
    // CLOSED. A claim we could not record is a claim we cannot enforce, and
    // crediting anyway is exactly the double-spend this prevents.
    console.error(
      `[usdcReplay] claim failed for surface=${surface} (not P2002) — refusing to credit`,
      e
    );
    return false;
  }
}

/**
 * Give a claimed signature back, for the narrow case where the claim succeeded
 * but the credit that followed it threw.
 *
 * Without this, a transient failure mid-credit would burn the signature
 * permanently and strand a real payment: the payer's money is gone, and every
 * retry is refused by the very guard meant to protect them. Deliberately
 * scoped by `surface` so one flow can never release a signature another flow
 * legitimately owns.
 */
export async function releaseUsdcSignature(
  signature: string,
  surface: RedemptionSurface
): Promise<void> {
  try {
    await prisma.redeemedSignature.deleteMany({
      where: { signature, surface },
    });
  } catch {
    /* best effort — the credit already failed; do not mask that error */
  }
}

export async function usdcSignatureAlreadyUsed(
  signature: string
): Promise<boolean> {
  const [redeemed, payment, superChat, creatorSub] = await Promise.all([
    // The cross-surface ledger — authoritative for everything redeemed since
    // claimUsdcSignature landed, and backfilled with what came before. Checked
    // first because it is a single indexed lookup that answers for every
    // surface at once; the three per-surface reads below remain as a
    // belt-and-braces for any row the backfill could not reach.
    prisma.redeemedSignature.findUnique({
      where: { signature },
      select: { id: true },
    }),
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
  return !!redeemed || !!payment || !!superChat || creatorSub;
}
