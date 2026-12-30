// Verify a Solana USDC payment and create / extend a GREEN_MATRIX
// subscription period — the USDC rail for the $18/mo Matrix badge tier
// (the on-chain sibling of /api/subscriptions/matrix/checkout).
// Frontend flow:
//   1. GET this route → { destination, mint, amountUsd, amountAtomic }
//      so the client can build the SPL transfer instruction without
//      having to bake the treasury address into the bundle.
//   2. User signs+sends USDC transfer of $18 to TREASURY_ADDRESS via
//      the Sigma wallet (or Phantom etc.) using the values above.
//   3. POST { signature, walletAddress } here once the tx is confirmed
//   4. We verify on-chain, then create (or extend) the GREEN_MATRIX
//      Subscription + a Payment row (and an AffiliatePayout if the
//      user came in via a referral).
//
// Amount: SUBSCRIPTION_PRICE_USD (env-driven, default $18) — per
// src/lib/pricing.ts this env var IS the canonical server-side billed
// amount; pricing.ts' PRICE_TABLE only controls what the UI displays.
// The GET signs it (`quote`), and the payment is held to what it was
// asked, whatever the price is by the time it is claimed (payments/claims.ts).
//
// Duplicate protection (mirror of the Stripe routes' 409 contract +
// enforceSingleLiveMatrixSub backstop):
//   • live STRIPE Matrix sub → 409 ALREADY_SUBSCRIBED on GET and POST.
//     Stripe auto-renews, so accepting USDC on top would double-bill.
//     On POST that payment HAS been made and is written nowhere: the device
//     keeps it, and this same POST takes it once the card plan has ended.
//   • live SOLANA Matrix sub → NOT a conflict: USDC has no auto-renew,
//     so a payment while a SOLANA row is live (grace-window catch-up or
//     early renewal) EXTENDS that row — +1 month on top of the current
//     period, never a duplicate row. This is also why the webhook-style
//     "cancel the newer dupe" backstop isn't mirrored here: every POST
//     is backed by a distinct verified on-chain payment, so folding it
//     into the period is strictly better than voiding it.
//   • replayed signature → Payment.externalId dupe check (idempotent).
import { NextResponse } from "next/server";
import { addOneMonth } from "@/lib/utils";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { verifyUsdcPayment } from "@/lib/solana";
import { signTerms, termsField, termsPaid, walletsOnFile } from "@/lib/payments/claims";
import { referralField } from "@/lib/payments/referral";
import { affiliateCutCents, SUBSCRIPTION_PRICE_USD } from "@/lib/stripe";
import { resolveReferrer, getReferralProgramAccess } from "@/lib/referral";
import {
  getSubscriptionReferrer,
  setSubscriptionReferrer,
  resolvePayoutPayee,
} from "@/lib/purchaseReferral";
import {
  usdcSignatureAlreadyUsed,
  claimUsdcSignature,
  releaseUsdcSignature,
} from "@/lib/usdcReplay";

const Schema = z.object({
  signature: z.string().min(20),
  walletAddress: z.string().min(32),
  // Purchase-time referral entry (code or @handle) — optional; attached
  // at the verify step only when the buyer has no referrer yet.
  referral: referralField,
  quote: termsField,
});

const SOLD = "sigma:matrix:v1";
interface Terms {
  usd: number;
}

/** The viewer's live Matrix sub, if any — GRACE_PERIOD still counts
 *  (badge honors it), matching the Stripe checkout routes' guard. */
async function findLiveMatrixSub(userId: string) {
  return prisma.subscription.findFirst({
    where: {
      userId,
      kind: "GREEN_MATRIX",
      status: { in: ["ACTIVE", "GRACE_PERIOD"] },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, method: true, currentPeriodEnd: true },
  });
}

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
 *     payFrom: string[],      // the wallets a payment is taken from
 *     quote: string | null,   // the price, signed: comes back with the payment
 *   }
 */
export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Same 409 contract as the Stripe checkout routes — but only a STRIPE
  // sub is a conflict (it auto-renews; paying USDC on top double-bills).
  // A live SOLANA sub keeps the params flowing: the payment extends it.
  const live = await findLiveMatrixSub(user.id);
  if (live && live.method === "STRIPE") {
    return NextResponse.json({ error: "ALREADY_SUBSCRIBED" }, { status: 409 });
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
    payFrom: walletsOnFile(user),
    quote: signTerms(SOLD, user.id, { usd: amountUsd } satisfies Terms),
    // Present when a live SOLANA Matrix sub exists — the payment will
    // EXTEND this period rather than start a fresh one.
    renewal: live
      ? { currentPeriodEnd: live.currentPeriodEnd.toISOString() }
      : null,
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
  const { signature, walletAddress, referral, quote } = parsed;

  // Idempotency — same-surface retries (matrix/org share the Payment
  // ledger) stay honest no-ops…
  const dupe = await prisma.payment.findUnique({ where: { externalId: signature } });
  if (dupe) return NextResponse.json({ ok: true, alreadyApplied: true });
  // …but a signature ANOTHER surface already redeemed (creator sub /
  // super chat — both can credit the treasury) is a replay: one
  // on-chain payment buys exactly one thing (see usdcReplay.ts).
  if (await usdcSignatureAlreadyUsed(signature)) {
    return NextResponse.json(
      { error: "SIGNATURE_ALREADY_USED" },
      { status: 409 }
    );
  }

  // Stripe-sub conflict — same rule as GET (a redundant USDC payment
  // for a tier Stripe is already auto-renewing must not be swallowed).
  const preLive = await findLiveMatrixSub(user.id);
  if (preLive && preLive.method === "STRIPE") {
    // The buyer says they have paid, so somebody has to be able to find it.
    console.warn(`[subscriptions/solana] ${signature} from user ${user.id} was not taken: their plan is billed by card.`);
    return NextResponse.json({ error: "ALREADY_SUBSCRIBED" }, { status: 409 });
  }

  // PAYER BINDING (P4 security fix): the claimed wallet must be one of
  // the AUTHENTICATED user's registered wallets. The old free-form
  // walletAddress let anyone watch the chain for someone else's $18
  // treasury transfer and front-run the confirm — stealing the credit
  // (the victim's own claim then hit the idempotency no-op). The
  // embedded Sigma Wallet is auto-registered for every account; an
  // external wallet must be linked in settings before paying from it.
  if (!walletsOnFile(user).includes(walletAddress)) {
    return NextResponse.json(
      { error: "WALLET_NOT_REGISTERED" },
      { status: 403 }
    );
  }

  const paidUsd = (await termsPaid<Terms>(SOLD, quote, user.id, signature))?.usd ?? SUBSCRIPTION_PRICE_USD;
  const ok = await verifyUsdcPayment({
    signature,
    expectedUsdc: paidUsd,
    fromWallet: walletAddress,
  });
  if (!ok) return NextResponse.json({ error: "PAYMENT_NOT_VERIFIED" }, { status: 402 });

  /* ── CROSS-SURFACE CLAIM ─────────────────────────────────────────────────
     The probe near the top of this route is a READ, and the on-chain
     verification that just completed is the window it races across: a
     concurrent org checkout or creator-sub confirm passed its own probe in
     that same window and is about to credit the same signature.
     Claimed after verification (so an unpaid claim never burns a signature)
     and before any subscription is granted below. */
  if (!(await claimUsdcSignature(signature, "matrix_sub", user.id))) {
    return NextResponse.json(
      { error: "SIGNATURE_ALREADY_USED" },
      { status: 409 }
    );
  }

  // ── EVERYTHING PAST THE CLAIM RUNS UNDER A RELEASE GUARD ──
  // claimUsdcSignature has just COMMITTED a RedeemedSignature row. If anything
  // below throws, that burn is permanent while nothing was credited: the
  // user's USDC has irreversibly moved on chain, and any retry re-POSTs the
  // same signature into the replay guard, which refuses it forever. They have
  // paid and can never be credited.
  //
  // usdcReplay.ts states the ordering verbatim — "3. claimUsdcSignature()
  // 4. credit the user / and release() if step 4 throws" — and
  // releaseUsdcSignature's docblock describes precisely this failure.
  // super-chats/[scid]/confirm honoured it; this rail did not.
  //
  // The error is RE-THROWN unchanged, so the response and logging behaviour of
  // this route are exactly as before. release() is best-effort and scoped by
  // surface, so it can never free a signature another flow legitimately owns.
  try {

    // Purchase-time referral (per-purchase attribution). Resolved AFTER
    // the money is verified on-chain — an invalid entry must degrade to
    // "no purchase referrer" (payout falls back per resolvePayoutPayee),
    // never fail a claim whose USDC already moved. The UI pre-validated
    // via /api/referrals/validate. Self-referral nulls out here.
    const resolvedRef = referral?.trim()
      ? await resolveReferrer(referral, user.id)
      : null;
    // A previous purchase's referrer stored on the live row (rides the
    // renewals until the buyer names someone else). Pre-migration: null.
    const storedReferrerId =
      preLive && preLive.method === "SOLANA"
        ? await getSubscriptionReferrer(preLive.id)
        : null;

    // ── Referral entitlement gate (subscription side) ──────────────
    // The 39% cut is only payable while the referrer holds the $18 Matrix
    // subscription or a $9 Delta seat. Resolved HERE, before the interactive
    // transaction, on purpose: the gate reads the badge layer through the
    // global prisma client, and running that inside `$transaction` would hold
    // a pooled connection open across an unrelated fan-out. Every candidate
    // the payee resolution can pick is pre-checked, so the in-transaction
    // decision is a pure Set lookup.
    //
    // The signup Affiliate row is re-read inside the transaction for the FK
    // anchor; reading its referrerId here as a gate CANDIDATE is safe because
    // nothing in this request writes it before that point.
    const signupAffiliate = await prisma.affiliate.findUnique({
      where: { referredId: user!.id },
      select: { referrerId: true },
    });
    const referralAccess = await getReferralProgramAccess(
      [resolvedRef?.id, storedReferrerId, signupAffiliate?.referrerId].filter(
        (id): id is string => Boolean(id)
      )
    );

    const amountUsdCents = Math.round(paidUsd * 100);
    const now = new Date();

    let result;
    try {
      result = await prisma.$transaction(async (tx) => {
        // (The legacy "save the wallet if missing" write is gone: payer
        // binding above requires the wallet to already be registered, so
        // there is nothing new to save.)

        // Re-check inside the transaction so two concurrent POSTs can't
        // both take the create path (each is a distinct verified payment,
        // so the loser of the race must EXTEND, not duplicate).
        const live = await tx.subscription.findFirst({
          where: {
            userId: user!.id,
            kind: "GREEN_MATRIX",
            status: { in: ["ACTIVE", "GRACE_PERIOD"] },
            method: "SOLANA",
          },
          orderBy: { createdAt: "asc" },
        });

        let sub;
        if (live) {
          // Extend: +1 month on top of whatever period is left (early
          // renewal keeps the remainder; grace catch-up rolls from now).
          const base =
            live.currentPeriodEnd > now ? new Date(live.currentPeriodEnd) : now;
          const periodEnd = addOneMonth(base);
          sub = await tx.subscription.update({
            where: { id: live.id },
            data: {
              status: "ACTIVE",
              kind: "GREEN_MATRIX",
              currentPeriodEnd: periodEnd,
              // Successful renewal clears the grace deadline + the T-24h
              // prompt flag — same lifecycle the Stripe invoice.paid
              // handler applies (see stripe-webhook.ts).
              gracePeriodEndsAt: null,
              renewalPromptedAt: null,
              canceledAt: null,
            },
          });
        } else {
          const periodEnd = addOneMonth(now);
          // Explicit kind — the schema default is the retired ACCESS kind,
          // which grants no badge (getBadgesForUsers filters on
          // kind: GREEN_MATRIX). Row shape matches what the Stripe webhook
          // path produces: status ACTIVE + real period bounds, externalId
          // carries the payment-series anchor (first tx signature here,
          // Stripe subscription id there).
          sub = await tx.subscription.create({
            data: {
              userId: user!.id,
              kind: "GREEN_MATRIX",
              method: "SOLANA",
              status: "ACTIVE",
              externalId: signature,
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
            },
          });
        }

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

        // Affiliate payout (39% — REFERRAL_SUB_PCT_MATRIX in
        // src/lib/referralProgram.ts; $18.00 × 0.39 = $7.02/mo).
        // PAYEE resolution is per-purchase: this payment's entered referrer →
        // the row's stored referrer (previous purchase) → the signup
        // Affiliate row (legacy fallback). The signup row keeps recording
        // signup attribution but has no payout authority when a purchase
        // referrer exists.
        const affiliate = await tx.affiliate.findUnique({
          where: { referredId: user!.id },
        });
        const attributed = resolvePayoutPayee({
          buyerId: user!.id,
          purchaseReferrerId: resolvedRef?.id,
          storedReferrerId,
          signupReferrerId: affiliate?.referrerId,
        });
        // Entitlement gate (pre-resolved above): an attributed-but-unentitled
        // referrer produces NO AffiliatePayout row, so the cut stays with the
        // House exactly as an unreferred payment's does. Already-written rows
        // are untouched — a lapse stops new accrual, it never claws back.
        const payee =
          attributed && referralAccess.get(attributed) ? attributed : null;
        if (payee) {
          // AffiliatePayout.affiliateId is a required FK — anchor on the
          // buyer's existing Affiliate row, or create one when the buyer
          // never had signup attribution (see ensurePayoutAnchor's notes;
          // done inline here so it rides the same transaction).
          let anchorId = affiliate?.id ?? null;
          if (!anchorId) {
            const payeeUser = await tx.user.findUnique({
              where: { id: payee },
              select: { referralCode: true },
            });
            if (payeeUser) {
              const anchor = await tx.affiliate.upsert({
                where: { referredId: user!.id },
                update: {},
                create: {
                  referrerId: payee,
                  referredId: user!.id,
                  code: payeeUser.referralCode,
                },
                select: { id: true },
              });
              anchorId = anchor.id;
            }
          }
          if (anchorId) {
            // Deterministic id — a webhook-style replay can never mint a
            // second payout for the same payment.
            await tx.affiliatePayout.upsert({
              where: { id: `${payment.id}-affiliate` },
              update: {},
              create: {
                id: `${payment.id}-affiliate`,
                affiliateId: anchorId,
                paymentId: payment.id,
                payeeId: payee,
                amountUsdCents: affiliateCutCents(amountUsdCents),
                method: "SOLANA",
                status: "pending",
              },
            });
          }
        }

        return { sub, payment };
      });
    } catch (e) {
      // NOTHING COMMITTED — the rollback took the period move with it. Two
      // concurrent POSTs of the SAME signature both clear the pre-transaction
      // dupe check above, and the loser then trips Payment.externalId's unique
      // index. Classify after the fact, the way the creator-sub rail does
      // (applyCreatorSubPayment in src/lib/creatorSubs.ts): if the ledger now
      // owns this signature, some transaction committed it together with its
      // subscription period, so the payment IS applied and the honest answer
      // is the same idempotent no-op the pre-check returns. Anything else is a
      // real write failure and must surface — never a silent ok, which is also
      // why a probe that itself fails degrades to "not applied" rather than
      // swallowing the original error (creatorSubPaymentExists' shape).
      const applied = await prisma.payment
        .findUnique({ where: { externalId: signature }, select: { id: true } })
        .catch(() => null);
      if (applied) return NextResponse.json({ ok: true, alreadyApplied: true });
      throw e;
    }

    // Persist this purchase's referrer on the row — it rides the renewals
    // until a later purchase names someone else. Outside the transaction
    // on purpose: raw-SQL bridge (see purchaseReferral.ts), advisory, and
    // a graceful no-op until the column migration runs.
    if (resolvedRef) {
      await setSubscriptionReferrer(result.sub.id, resolvedRef.id);
    }

    return NextResponse.json({ ok: true, ...result });

  } catch (err) {
    // Same rule as the org rail: only un-burn when nothing committed.
    // The inner classifier above already turns a partly-applied credit into
    // `alreadyApplied: true`, so this outer catch normally sees genuine
    // failures — but writes AFTER it (setSubscriptionReferrer) can still throw
    // with the payment applied, and releasing then would let a retry re-run
    // the whole credit. Probe failure degrades to "applied": when in doubt, do
    // not permit a replay.
    const landed = await prisma.payment
      .findUnique({ where: { externalId: signature }, select: { id: true } })
      .catch(() => ({ id: "probe-failed" }));
    if (!landed) {
      await releaseUsdcSignature(signature, "matrix_sub");
    } else {
      console.error(
        `[subscriptions/solana] ${signature} failed AFTER the payment applied — ` +
          `signature left claimed so a retry cannot double-credit. Needs ops.`,
        err
      );
    }
    throw err;
  }
}
