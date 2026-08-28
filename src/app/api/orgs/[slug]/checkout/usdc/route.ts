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
import { affiliateCutCents } from "@/lib/stripe";
import { bumpDiscountRedemption, isUserOrgWhitelisted } from "@/lib/org-billing";
import {
  resolveDiscountCode,
  computeDiscountCents,
  recordDiscountRedemption,
  findDiscountCodeIdByText,
  isDiscountSchemaMissing,
  type DiscountKindKey,
} from "@/lib/discounts";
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
    // userId is passed so a per-user cap (maxPerUser) is enforced on the
    // rail that actually consumes the redemption, not just on the preview.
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
    // ── HONOUR THE ANSWER. THIS IS THE WHOLE POINT OF THE FUNCTION. ──
    // bumpDiscountRedemption re-states the cap inside its UPDATE precisely
    // because resolveDiscountCode only compared a snapshot of redemptionCount
    // taken at validation time — so N concurrent checkouts of a
    // maxRedemptions:1 code all pass that earlier gate. Its docblock says it
    // "Returns false when the redemption was NOT consumed ... so a caller can
    // decline to hand out the discount", and `.catch(() => {})` discarded
    // exactly that. The race it was written to close was left wide open.
    //
    // Safe to refuse here: this is the init/quote phase, before any signature
    // is claimed and before any USDC moves, so the user simply retries without
    // the code rather than being charged wrongly.
    const consumed = await bumpDiscountRedemption(resolved.id);
    if (!consumed) {
      return NextResponse.json(
        {
          error: "CODE_REDEMPTION_LIMIT",
          detail: "That discount code has already been fully redeemed.",
        },
        { status: 400 }
      );
    }
  }

  const seats = Math.max(0, org._count.members);
  const grossUsd = BASE_USD + seats * SEAT_USD;
  const grossCents = grossUsd * 100;
  // computeDiscountCents is the single home of percent-vs-fixed math and
  // clamps to [0, subtotal], so a flat amount larger than the bill floors
  // the quote at zero instead of inverting it. The confirm PATCH below runs
  // the SAME function over the same gross — if these two ever diverge, a
  // real payment fails verification with a 402.
  const discountCents = appliedDiscount
    ? computeDiscountCents(appliedDiscount, grossCents)
    : 0;
  const finalCents = grossCents - discountCents;
  const amountUsd = finalCents / 100;

  if (appliedDiscount) {
    // Ledger at quote time, alongside the redemptionCount bump above: this
    // is the only point on the USDC rail that knows both the code's row id
    // and the cents it took off (the confirm PATCH looks the code up
    // leniently and by design cannot re-establish that identity). Defensive
    // by contract, plus .catch so a ledger failure can never block a quote.
    await recordDiscountRedemption({
      codeId: appliedDiscount.id,
      userId: user.id,
      orgSlug: slug,
      amountOffCents: discountCents,
      channel: "usdc",
    }).catch(() => {});
  }

  return NextResponse.json({
    orgId: org.id,
    destination,
    mint,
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

/**
 * Cents off the gross that the confirm PATCH is allowed to honour for `code`.
 *
 * EVIDENCE FIRST. The init POST ledgers a DiscountRedemption row carrying the
 * exact cents it took off, so the quote it issued is replayable here — and
 * that row is the only proof a quote was ever issued at all. Re-deriving the
 * discount from the code row alone (what this used to do) let an owner skip
 * the init POST entirely and PATCH a deactivated / expired / capped code
 * straight into the verification bar, with no redemption bump and no ledger
 * trace: a lapsed 100%-off partner code would have renewed the org forever
 * for pennies. Reading the ledgered cents also survives a code whose config
 * was edited during the minutes the on-chain leg takes.
 *
 * No ledger row — the init write is fire-and-forget, and the table may not be
 * provisioned — falls back to re-resolving under the FULL active/expiry/cap
 * checks, so an honest payer with a still-valid code is never stranded. The
 * userId is deliberately NOT passed there: init already consumed this user's
 * per-user allowance, and re-counting it would reject the very payment it
 * quoted. Anything unresolvable yields 0, i.e. verification at the gross —
 * the safe direction, since verifyUsdcPayment passes on delta >= expected, so
 * an over-estimate 402s a payment instead of under-charging one.
 */
async function quotedDiscountCents(args: {
  code: string;
  userId: string;
  orgSlug: string;
  grossCents: number;
}): Promise<number> {
  const code = args.code.trim();
  if (!code) return 0;
  // id-only read: safe against a not-yet-migrated column set.
  const row = await findDiscountCodeIdByText(code);
  if (!row) return 0;

  try {
    const ledgered = await prisma.discountRedemption.findFirst({
      where: {
        codeId: row.id,
        userId: args.userId,
        orgSlug: args.orgSlug,
        channel: "usdc",
      },
      orderBy: { createdAt: "desc" },
      select: { amountOffCents: true },
    });
    if (ledgered) {
      // Clamped rather than recomputed — the seat count may have moved since
      // the quote, and a discount larger than the bill floors it at zero.
      return Math.min(Math.max(0, ledgered.amountOffCents), args.grossCents);
    }
  } catch (err) {
    // Only a not-yet-provisioned ledger degrades to the re-resolve path. A
    // genuine DB failure still throws (a 500 the client can safely re-PATCH
    // with the same txHash) — guessing a discount off a broken connection is
    // how you 402 real money.
    if (!isDiscountSchemaMissing(err)) throw err;
  }

  const resolved = await resolveDiscountCode(code);
  if (!resolved || !resolved.ok) return 0;
  return computeDiscountCents(resolved, args.grossCents);
}

const ConfirmSchema = z.object({
  txHash: z.string().min(20).max(200),
  // The discount code the client applied at init time, if any — needed to
  // recompute the exact amount the client was quoted (and paid) on-chain.
  discountCode: z.string().min(1).max(40).nullable().optional(),
  // Purchase-time referral entry (code or @handle) — distinct from the
  // discount code: never changes the price, credits the referrer.
  referral: z.string().max(40).nullable().optional(),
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
  const { txHash, discountCode, referral } = confirmBody;

  // ACTIVE-members-only count — must match the init POST above so the
  // verified amount equals the quoted amount.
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

  // Recompute the gross monthly amount from the live seat count. Matches the
  // server-side math in the init POST above.
  const seats = Math.max(0, org._count.members);
  const grossUsdCents = (BASE_USD + seats * SEAT_USD) * 100;

  // The client paid the DISCOUNTED quote from the init POST, so the NET is
  // both the on-chain verification bar AND the amount that goes in the
  // ledger. Recording the gross would overstate USDC org revenue by the
  // discount and accrue the referrer 20% of dollars that never reached the
  // treasury — a real hot-wallet payout against phantom income. The Stripe
  // rail ledgers invoice.amount_paid (post-coupon) for exactly that reason;
  // these two rails must agree.
  const discountCents = discountCode
    ? await quotedDiscountCents({
        code: discountCode,
        userId: user.id,
        orgSlug: slug,
        grossCents: grossUsdCents,
      })
    : 0;
  const amountUsdCents = grossUsdCents - discountCents;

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
  const payerWallets = [
    user.embeddedWalletAddress,
    user.walletAddress,
  ].filter((w): w is string => !!w);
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
