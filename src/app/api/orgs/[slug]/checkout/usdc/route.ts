// USDC checkout for an org subscription. Returns the destination wallet,
// USDC mint, and current monthly amount so the client can sign + send the
// transfer with their connected Phantom / MetaMask wallet. The client then
// PATCHes back with the on-chain tx signature to mark the subscription paid.
import { NextResponse } from "next/server";
import { addOneMonth } from "@/lib/utils";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { verifyUsdcPayment } from "@/lib/solana";
import { affiliateCutCents, stripe } from "@/lib/stripe";
import { isUserOrgWhitelisted } from "@/lib/org-billing";
import {
  resolveDiscountCode,
  computeDiscountCents,
  type DiscountKindKey,
} from "@/lib/discounts";
import { signTerms, termsField, termsPaid, walletsOnFile } from "@/lib/payments/claims";
import { referralField } from "@/lib/payments/referral";
import { resolveReferrer } from "@/lib/referral";
import {
  getOrganizationReferrer,
  setOrganizationReferrer,
  resolveGatedPayoutPayee,
  ensurePayoutAnchor,
  markSubscriptionKindOrg,
} from "@/lib/purchaseReferral";
import {
  usdcSignatureAlreadyUsed,
  claimUsdcSignature,
  releaseUsdcSignature,
} from "@/lib/usdcReplay";

const BASE_USD = 99;
const SEAT_USD = 9;

const InitSchema = z.object({
  discountCode: z.string().min(1).max(40).nullable().optional(),
});

const SOLD = "sigma:org:v1";
/** What a payment is asked for, and held to: a member who joined since, or a code that has
 *  run out, can't turn down one that was made. */
interface Terms {
  org: string;
  grossCents: number;
  discountCents: number;
  codeId: string | null;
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
  // Filtered count: seats are billed for ACTIVE members only — the bare
  // `_count.members` also counted REMOVED rows and inflated the quote.
  const org = await prisma.organization.findUnique({
    where: { slug },
    include: {
      _count: { select: { members: { where: { status: "ACTIVE" } } } },
    },
  });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (org.ownerId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // A card-billed org in good standing renews itself through Stripe — a
  // USDC payment on top would be a second charge for the same month. An
  // OVERDUE card org may switch rails here; the confirm below then cancels
  // the Stripe subscription so its dunning can't undo the USDC renewal.
  if (org.status === "ACTIVE" && org.stripeSubscriptionId) {
    return NextResponse.json({ error: "BILLED_BY_CARD" }, { status: 409 });
  }

  // Single source of truth for every on-chain USDC payment in the app —
  // org subscriptions, super chats, user subscriptions all converge here.
  // Whitelist path — flip ACTIVE for free, skip USDC.
  if (await isUserOrgWhitelisted(user.id)) {
    const now = new Date();
    const monthFromNow = addOneMonth(now);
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
  let appliedDiscount: {
    id: string;
    code: string;
    kind: DiscountKindKey;
    percentOff: number;
    amountOffCents: number | null;
  } | null = null;
  if (parsedBody.discountCode) {
    // userId is passed so a per-user cap (maxPerUser) is enforced here too,
    // not just on the preview.
    const resolved = await resolveDiscountCode(parsedBody.discountCode, {
      userId: user.id,
    });
    if (!resolved) {
      return NextResponse.json({ error: "CODE_REQUIRED" }, { status: 400 });
    }
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: 400 });
    }
    appliedDiscount = {
      id: resolved.id,
      code: resolved.code,
      kind: resolved.kind,
      percentOff: resolved.percentOff,
      amountOffCents: resolved.amountOffCents,
    };
  }

  const seats = Math.max(0, org._count.members);
  const grossUsd = BASE_USD + seats * SEAT_USD;
  const grossCents = grossUsd * 100;
  // computeDiscountCents is the single home of percent-vs-fixed math and
  // clamps to [0, subtotal], so a flat amount larger than the bill floors
  // the quote at zero instead of inverting it. These exact cents go out
  // signed and come back with the payment (Terms below), so the confirm
  // PATCH never works them out again.
  const discountCents = appliedDiscount
    ? computeDiscountCents(appliedDiscount, grossCents)
    : 0;
  const finalCents = grossCents - discountCents;
  const amountUsd = finalCents / 100;

  return NextResponse.json({
    orgId: org.id,
    destination,
    mint,
    payFrom: walletsOnFile(user),
    quote: signTerms(SOLD, user.id, {
      org: org.id,
      grossCents,
      discountCents,
      codeId: appliedDiscount?.id ?? null,
    } satisfies Terms),
    amountUsd,
    // USDC has 6 decimals.
    amountAtomic: finalCents * 10_000,
    seats,
    // Shaped explicitly rather than echoing appliedDiscount — the internal
    // code row id stays server-side. discountCents lets the UI show the
    // exact saving for a FIXED code, where percentOff is 0.
    discount: appliedDiscount
      ? {
          code: appliedDiscount.code,
          kind: appliedDiscount.kind,
          percentOff: appliedDiscount.percentOff,
          amountOffCents: appliedDiscount.amountOffCents,
          discountCents,
        }
      : null,
  });
}

/** Counted once the payment made with the code is on the organization, not when one is
 *  prepared: a try that nobody paid for used up a place. The row carries the payment's own id,
 *  so each counts once. The month is paid for by now: whatever goes wrong here, a limit that
 *  others have reached since included, doesn't stand in its way. */
async function countRedemption(row: { txHash: string; codeId: string; userId: string; orgSlug: string; amountOffCents: number }) {
  const { txHash, ...rest } = row;
  try {
    const [, code] = await prisma.$transaction([
      prisma.discountRedemption.create({ data: { id: `usdc:${txHash}`, channel: "usdc", ...rest } }),
      prisma.orgDiscountCode.update({
        where: { id: row.codeId },
        data: { redemptionCount: { increment: 1 } },
        select: { code: true, redemptionCount: true, maxRedemptions: true },
      }),
    ]);
    if (code.maxRedemptions !== null && code.redemptionCount > code.maxRedemptions) {
      console.warn(`[orgs/checkout/usdc] ${code.code} has been used ${code.redemptionCount} times, over its limit of ${code.maxRedemptions}.`);
    }
  } catch (e) {
    if ((e as { code?: string } | null)?.code === "P2002") return;
    console.error(`[orgs/checkout/usdc] ${txHash} is paid, but its discount code could not be counted:`, e);
  }
}

const ConfirmSchema = z.object({
  txHash: z.string().min(20).max(200),
  // The amount the client was quoted, and paid.
  quote: termsField,
  // The discount code it was quoted with, for a payment that comes without.
  discountCode: z.string().min(1).max(40).nullish().catch(null),
  // Purchase-time referral entry (code or @handle) — distinct from the
  // discount code: never changes the price, credits the referrer.
  referral: referralField,
});

// PATCH → confirm a USDC payment after the client signs and sends. We
// verify the on-chain transfer to the treasury before marking the org
// subscription ACTIVE and recording the tx signature on the linked
// Subscription row.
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
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let confirmBody: z.infer<typeof ConfirmSchema>;
  try {
    confirmBody = ConfirmSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const { txHash, quote, discountCode, referral } = confirmBody;

  // ACTIVE-members-only count, like the init POST above.
  const org = await prisma.organization.findUnique({
    where: { slug },
    include: {
      _count: { select: { members: { where: { status: "ACTIVE" } } } },
    },
  });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (org.ownerId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // What the client was quoted. Without a quote (an older client), what the
  // init POST above would ask today, its code put to the full checks again.
  let owed = await termsPaid<Terms>(SOLD, quote, user.id, txHash);
  if (owed?.org !== org.id) {
    const grossCents = (BASE_USD + Math.max(0, org._count.members) * SEAT_USD) * 100;
    const code = await resolveDiscountCode(discountCode, { userId: user.id });
    const discountCents = code?.ok ? computeDiscountCents(code, grossCents) : 0;
    owed = { org: org.id, grossCents, discountCents, codeId: code?.ok ? code.id : null };
  }

  // The client paid the DISCOUNTED quote from the init POST, so the NET is
  // both the on-chain verification bar AND the amount that goes in the
  // ledger. Recording the gross would overstate USDC org revenue by the
  // discount and accrue the referrer 20% of dollars that never reached the
  // treasury — a real hot-wallet payout against phantom income. The Stripe
  // rail ledgers invoice.amount_paid (post-coupon) for exactly that reason;
  // these two rails must agree.
  const amountUsdCents = owed.grossCents - owed.discountCents;

  // Idempotency — a signature that already produced a Payment row can't
  // activate again (same-surface retries stay honest no-ops)…
  const dupe = await prisma.payment.findUnique({
    where: { externalId: txHash },
  });
  if (dupe) return NextResponse.json({ ok: true, alreadyApplied: true });
  // …and a signature ANOTHER surface already redeemed (creator sub /
  // super chat) is a replay — one payment, one purchase (usdcReplay.ts).
  if (await usdcSignatureAlreadyUsed(txHash)) {
    return NextResponse.json(
      { error: "SIGNATURE_ALREADY_USED" },
      { status: 409 }
    );
  }

  // Verify the on-chain USDC transfer to the treasury before any DB
  // mutation. Fail closed: an RPC outage must never activate for free.
  //
  // PAYER BINDING (P4 fix): try BOTH registered wallets — the old
  // legacy-only `user.walletAddress` check failed honest payments made
  // from the embedded Sigma Wallet (the same wallet-resolution bug the
  // token gate had), and an account with no registered wallet gets a
  // clear 403 instead of an unexplainable 402.
  const payerWallets = walletsOnFile(user);
  if (payerWallets.length === 0) {
    return NextResponse.json(
      { error: "WALLET_NOT_REGISTERED" },
      { status: 403 }
    );
  }
  let verified = false;
  try {
    for (const fromWallet of payerWallets) {
      if (
        await verifyUsdcPayment({
          signature: txHash,
          expectedUsdc: amountUsdCents / 100,
          fromWallet,
        })
      ) {
        verified = true;
        break;
      }
    }
  } catch {
    return NextResponse.json(
      { error: "VERIFICATION_UNAVAILABLE" },
      { status: 502 }
    );
  }
  if (!verified) {
    return NextResponse.json({ error: "PAYMENT_NOT_VERIFIED" }, { status: 402 });
  }

  /* ── CROSS-SURFACE CLAIM ─────────────────────────────────────────────────
     The probe earlier in this route is a READ; the loop above spent the whole
     verification window not holding anything. A concurrent Matrix-sub or
     creator-sub confirm passed its own probe in that window and is about to
     credit this same signature into a different table.
     After verification, before the org is activated or seats are granted. */
  if (!(await claimUsdcSignature(txHash, "org_checkout", user.id))) {
    return NextResponse.json(
      { error: "SIGNATURE_ALREADY_USED" },
      { status: 409 }
    );
  }

  // ── EVERYTHING PAST THE CLAIM RUNS UNDER A RELEASE GUARD ──
  // claimUsdcSignature has just COMMITTED a RedeemedSignature row. If any of
  // the writes below throws, that burn is permanent while nothing was
  // credited: the user's USDC has irreversibly moved on chain, and any retry
  // re-POSTs the same signature into the replay guard, which refuses it
  // forever. They have paid and can never be credited.
  //
  // usdcReplay.ts states the ordering verbatim — "3. claimUsdcSignature()
  // 4. credit the user / and release() if step 4 throws". Only
  // super-chats/[scid]/confirm honoured it.
  //
  // The error is RE-THROWN unchanged, so this route's response and logging
  // behaviour are exactly as before. release() is best-effort and scoped by
  // surface, so it can never free a signature another flow owns.
  try {

    // Purchase-time referral (per-purchase attribution). Resolved AFTER
    // on-chain verification — an invalid entry degrades to "no purchase
    // referrer" (payout falls back per resolvePayoutPayee) instead of
    // failing a confirm whose USDC already moved; the UI pre-validated
    // via /api/referrals/validate. The resolved referrer is stored on the
    // ORG row (rides its renewals until a later payment names someone
    // else — graceful no-op until the column migration runs).
    const resolvedRef = referral?.trim()
      ? await resolveReferrer(referral, user.id)
      : null;
    const storedReferrerId = await getOrganizationReferrer(org.id);
    if (resolvedRef) {
      await setOrganizationReferrer(org.id, resolvedRef.id);
    }

    // Activate the org and create / update its subscription row.
    // EXTEND-NOT-DUPLICATE (this endpoint is also the org's USDC RENEWAL
    // rail): an early renewal keeps the remainder of the current period —
    // the new period stacks on top of currentPeriodEnd; a first payment
    // or a PAST_DUE/expired catch-up rolls from now. Mirrors the Matrix
    // solana/create extend semantics so both USDC rails behave alike.
    const now = new Date();
    const base =
      org.currentPeriodEnd && org.currentPeriodEnd > now
        ? new Date(org.currentPeriodEnd)
        : now;
    const monthFromNow = addOneMonth(base);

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

    // Explicit ORG kind for the bookkeeping row — the stale client can't
    // write the new enum label, so the bridge does (no-op pre-migration;
    // the ACCESS default is harmless, badges key on GREEN_MATRIX only).
    await markSubscriptionKindOrg(subRow.id);

    // RAIL SWITCH: an org that was billed by card (typically PAST_DUE after
    // a failed charge) and has now paid in USDC must be unbound from its
    // Stripe subscription. Left bound, that subscription's next dunning
    // event (customer.subscription.updated → PAST_DUE) or final
    // cancellation (→ CANCELED) rewrote this org row and took away the
    // gold check, Δ seats and 2× diamonds the owner just paid for. The
    // Stripe columns are nulled in the same write as the activation so no
    // later event can find this org by that subscription id; the Stripe
    // cancel is best-effort and logged loudly if it fails (it then needs
    // a manual cancel in the dashboard — the org itself is already safe).
    const priorStripeSub = org.stripeSubscriptionId;
    await prisma.organization.update({
      where: { id: org.id },
      data: {
        status: "ACTIVE",
        currentPeriodEnd: monthFromNow,
        ...(priorStripeSub
          ? {
              stripeSubscriptionId: null,
              baseSubscriptionItem: null,
              seatSubscriptionItem: null,
            }
          : {}),
      },
    });
    if (priorStripeSub) {
      await stripe.subscriptions.cancel(priorStripeSub).catch((e) => {
        console.error(
          `[orgs/checkout/usdc] org ${org.id} renewed in USDC but its Stripe ` +
            `subscription ${priorStripeSub} could not be cancelled — cancel it ` +
            `by hand or the card keeps being dunned:`,
          e
        );
      });
    }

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
    // src/lib/stripe.ts). Mirrors the Stripe webhook's org branch so both
    // payment rails treat affiliates identically. PAYEE resolution is
    // per-purchase: this payment's entered referrer → the org row's
    // stored referrer → the signup Affiliate row (legacy fallback).
    const affiliate = await prisma.affiliate.findUnique({
      where: { referredId: user.id },
    });
    // Gated: the 20% cut is payable only while the referrer holds the $18
    // Matrix subscription or a $9 Delta seat (resolveGatedPayoutPayee).
    const payee = await resolveGatedPayoutPayee({
      buyerId: user.id,
      purchaseReferrerId: resolvedRef?.id,
      storedReferrerId,
      signupReferrerId: affiliate?.referrerId,
    });
    if (payee) {
      const anchorId =
        affiliate?.id ?? (await ensurePayoutAnchor(user.id, payee));
      if (anchorId) {
        await prisma.affiliatePayout.upsert({
          where: { id: `${payment.id}-affiliate` },
          update: {},
          create: {
            id: `${payment.id}-affiliate`,
            affiliateId: anchorId,
            paymentId: payment.id,
            payeeId: payee,
            amountUsdCents: affiliateCutCents(amountUsdCents, "org"),
            method: "SOLANA",
            status: "pending",
          },
        });
      }
    }

    if (owed.codeId) {
      await countRedemption({ txHash, codeId: owed.codeId, userId: user.id, orgSlug: slug, amountOffCents: owed.discountCents });
    }

    return NextResponse.json({ ok: true });

  } catch (err) {
    // ── ONLY UN-BURN THE SIGNATURE IF NOTHING LANDED ──
    // A REGRESSION I INTRODUCED with this guard, corrected here.
    //
    // The credit is four un-transacted statements: subscription.upsert (450)
    // -> markSubscriptionKindOrg (470) -> organization.update{currentPeriodEnd}
    // (472) -> payment.upsert (480). Releasing on ANY throw meant a failure at
    // 480 — a statement timeout, a deadlock — un-burned the signature AFTER
    // the billing period had already moved. Payment is the only idempotency
    // anchor usdcReplay reads, so a retry of the same txHash found no Payment,
    // re-claimed the signature, and the additive
    // `base = currentPeriodEnd > now ? currentPeriodEnd : now` math pushed the
    // period a SECOND month. One payment, two months.
    //
    // subscription.upsert is the FIRST write, so its row is the earliest
    // evidence that something committed. Its presence means the credit is at
    // least partly applied and the signature must STAY burned — leaving a
    // stuck order for ops beats handing out a free month, and the direction is
    // the one that cannot lose money.
    //
    // A probe that itself fails degrades to "applied" for the same reason:
    // when in doubt, do not un-burn. That is the opposite default from the
    // matrix rail's inner classifier, which is deciding whether to report
    // success; this is deciding whether to permit a replay.
    const landed = await prisma.subscription
      .findUnique({ where: { externalId: txHash }, select: { id: true } })
      .catch(() => ({ id: "probe-failed" }));
    if (!landed) {
      await releaseUsdcSignature(txHash, "org_checkout");
    } else {
      console.error(
        `[orgs/checkout/usdc] ${txHash} failed AFTER partly applying — signature ` +
          `left claimed so a retry cannot extend the period twice. Needs ops.`,
        err
      );
    }
    throw err;
  }
}
