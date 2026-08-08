// Stripe webhook event processing — the single place subscription money
// becomes database state. Handles:
//
//   • checkout.session.completed → bind a fresh subscription:
//       - kind "org_subscription" → flip the Organization ACTIVE, capture
//         base/seat item ids (gold check + Δ seats derive from org status).
//       - kind "GREEN_MATRIX"     → upsert the $18/mo personal Matrix badge
//         Subscription row (hollow green check — badge only, no 2x).
//       - legacy metadata.userId  → the retired $18 ACCESS membership.
//   • invoice.paid → record Payment + affiliate payout, roll the billing
//     window forward (this is what keeps badges/multipliers alive monthly).
//   • customer.subscription.deleted/updated → status downgrades.
//
// Factored OUT of /api/webhooks/stripe/route.ts so the logic is unit-drivable
// without a signed payload: the route verifies the Stripe signature and hands
// the parsed event here; harnesses/scripts can call processStripeEvent with a
// synthetic event directly. Signature verification stays in the route — this
// module must assume the event is already authenticated.
import { stripe, affiliateCutCents } from "@/lib/stripe";
import { prisma } from "@/lib/prisma";
import {
  setSubscriptionReferrer,
  setOrganizationReferrer,
  getSubscriptionReferrer,
  getOrganizationReferrer,
  resolveGatedPayoutPayee,
  ensurePayoutAnchor,
} from "@/lib/purchaseReferral";
import type Stripe from "stripe";

/**
 * Map a Stripe subscription status onto our SubscriptionStatus enum.
 * Only the four statuses with a clear analogue map; anything else
 * (incomplete, paused…) returns null so callers leave the row's status
 * untouched rather than guessing. GRACE_PERIOD is owned by the USDC
 * flow and is never produced from Stripe state.
 *
 * This mapping is what makes webhook handlers safe against Stripe's
 * explicit non-guarantee of event ordering + up-to-3-days of retries:
 * a redelivered invoice.paid that arrives AFTER the user canceled must
 * write CANCELED (the live truth we just retrieved), never a hardcoded
 * ACTIVE that would resurrect the badge forever.
 */
function mapStripeStatus(
  status: Stripe.Subscription.Status
): "ACTIVE" | "PAST_DUE" | "CANCELED" | "EXPIRED" | null {
  switch (status) {
    case "active":
    case "trialing":
      return "ACTIVE";
    case "past_due":
      return "PAST_DUE";
    case "canceled":
      return "CANCELED";
    case "unpaid":
      return "EXPIRED";
    default:
      return null;
  }
}

/**
 * One-live-Matrix-sub-per-user backstop, enforced at the point money
 * actually binds to state. The checkout routes' 409 guard is check-then-
 * act only — concurrent POSTs (no DB row exists until this webhook
 * fires) or two Checkout tabs held open (sessions stay payable ~24h)
 * can both complete, producing two distinct Stripe subscriptions and
 * silently double-billing $18/mo for one badge.
 *
 * Called after every GREEN_MATRIX upsert: keep the OLDEST live row
 * (first-subscribed wins) and cancel every newer duplicate at Stripe +
 * mark its row CANCELED. The resulting customer.subscription.deleted
 * webhook re-writes CANCELED — harmlessly idempotent. Refunding the
 * duplicate's already-paid invoice stays a dashboard/support action
 * (the two sessions may sit on different Stripe customers, so a
 * proration credit wouldn't reliably reach the survivor).
 */
async function enforceSingleLiveMatrixSub(userId: string): Promise<void> {
  const live = await prisma.subscription.findMany({
    where: {
      userId,
      kind: "GREEN_MATRIX",
      status: { in: ["ACTIVE", "GRACE_PERIOD"] },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, externalId: true, method: true },
  });
  if (live.length <= 1) return;
  for (const dupe of live.slice(1)) {
    if (dupe.method === "STRIPE" && dupe.externalId) {
      // May already be canceled at Stripe (e.g. webhook redelivery) —
      // never let that block marking the row.
      await stripe.subscriptions.cancel(dupe.externalId).catch(() => {});
    }
    await prisma.subscription.update({
      where: { id: dupe.id },
      data: { status: "CANCELED", canceledAt: new Date() },
    });
  }
}

// Purchase-time referral — PER-PURCHASE attribution. The badge checkouts
// let the buyer name a referrer for EACH purchase; the checkout route
// resolves it server-side and stamps { purchaseReferrerId,
// purchaseReferralCode } into the session AND subscription metadata.
// Here that referrer is written onto the purchased row itself
// (Subscription.referrerId / Organization.referrerId — the referrer
// rides that row's renewals), and every invoice.paid resolves its
// payout payee via resolveGatedPayoutPayee(): purchase metadata → stored row
// referrer → signup Affiliate row (LEGACY fallback only). The signup
// Affiliate row keeps recording signup attribution but no longer has
// payout authority for badge subscriptions.
//
// NOTE: purchase-time entry deliberately SKIPS the signup bootstrap's
// 30-minute account-age window — that window exists to stop an
// established account from retroactively minting attribution via the
// free bootstrap replay, whereas this path is explicit buyer intent
// expressed inside a PAID checkout, resolved and stamped server-side.

export async function processStripeEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const subId = session.subscription as string;
      const kind = session.metadata?.kind;
      if (!subId) break;

      const stripeSub = await stripe.subscriptions.retrieve(subId);

      // Org subscription path — bind subscription to org, capture price item ids
      if (kind === "org_subscription") {
        const orgId = session.metadata?.orgId;
        if (!orgId) break;

        const baseItem = stripeSub.items.data.find(
          (i) => i.price.id === process.env.STRIPE_PRICE_ID_ORG_BASE
        );
        const seatItem = stripeSub.items.data.find(
          (i) => i.price.id === process.env.STRIPE_PRICE_ID_ORG_SEAT
        );

        await prisma.organization.update({
          where: { id: orgId },
          data: {
            status: "ACTIVE",
            stripeSubscriptionId: subId,
            stripeCustomerId: stripeSub.customer as string,
            baseSubscriptionItem: baseItem?.id ?? null,
            seatSubscriptionItem: seatItem?.id ?? null,
            currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
          },
        });
        // Purchase-time referral — stored on the ORG row itself (the
        // named referrer rides this org's renewals; per-purchase model,
        // graceful no-op pre-migration).
        await setOrganizationReferrer(
          orgId,
          session.metadata?.purchaseReferrerId ||
            stripeSub.metadata?.purchaseReferrerId ||
            null
        );
        break;
      }

      // Matrix badge path — the $18/mo GREEN_MATRIX personal tier. We set
      // { sigmaUserId, kind } on BOTH the Checkout session metadata and
      // subscription_data.metadata at session-creation time, so attribution
      // works from whichever object a given event hands us.
      if (kind === "GREEN_MATRIX" || stripeSub.metadata?.kind === "GREEN_MATRIX") {
        const sigmaUserId =
          session.metadata?.sigmaUserId || stripeSub.metadata?.sigmaUserId;
        if (!sigmaUserId) break;

        // Upsert keyed on the Stripe subscription id (externalId @unique) —
        // webhook retries and duplicate deliveries collapse into one row.
        // Status comes from the subscription we JUST retrieved, never a
        // hardcoded ACTIVE: a redelivered session event that lands after
        // the user canceled must not resurrect the badge. When Stripe's
        // status has no analogue (mapped === null, e.g. "incomplete"),
        // update leaves the existing status alone and create assumes
        // ACTIVE (checkout just completed — payment settled).
        const mapped = mapStripeStatus(stripeSub.status);
        const subRow = await prisma.subscription.upsert({
          where: { externalId: subId },
          update: {
            ...(mapped ? { status: mapped } : {}),
            kind: "GREEN_MATRIX",
            currentPeriodStart: new Date(stripeSub.current_period_start * 1000),
            currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
            ...(mapped === "ACTIVE"
              ? { gracePeriodEndsAt: null, canceledAt: null }
              : {}),
            ...(mapped === "CANCELED" ? { canceledAt: new Date() } : {}),
          },
          create: {
            userId: sigmaUserId,
            kind: "GREEN_MATRIX",
            method: "STRIPE",
            externalId: subId,
            status: mapped ?? "ACTIVE",
            currentPeriodStart: new Date(stripeSub.current_period_start * 1000),
            currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
          },
          select: { id: true },
        });
        // Purchase-time referral — stored on THIS subscription row (the
        // named referrer rides its renewals; per-purchase model,
        // graceful no-op pre-migration — invoice.paid can still pay the
        // right referrer from the Stripe subscription's own metadata).
        await setSubscriptionReferrer(
          subRow.id,
          session.metadata?.purchaseReferrerId ||
            stripeSub.metadata?.purchaseReferrerId ||
            null
        );
        // Duplicate-subscription backstop — see enforceSingleLiveMatrixSub.
        await enforceSingleLiveMatrixSub(sigmaUserId);
        // Deliberately NO notification here: NotificationType has no
        // "subscription activated" value and we don't invent enum members
        // from a webhook. The ?matrix=success flag on the success_url is
        // the user-facing confirmation; the badge itself appears on the
        // next render via getBadgesForUsers.
        break;
      }

      // Personal $18 subscription path (legacy ACCESS metadata shape).
      // Status derives from the retrieved subscription exactly as the Matrix
      // branch above does — a redelivered session event (Stripe retries for up
      // to 3 days) must not stamp ACTIVE back onto a row the user has since
      // canceled. Unmapped statuses leave the existing row alone; a fresh row
      // assumes ACTIVE because checkout just completed.
      const userId = session.metadata?.userId;
      if (!userId) break;

      const legacyMapped = mapStripeStatus(stripeSub.status);
      await prisma.subscription.upsert({
        where: { externalId: subId },
        update: {
          ...(legacyMapped ? { status: legacyMapped } : {}),
          currentPeriodStart: new Date(stripeSub.current_period_start * 1000),
          currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
          ...(legacyMapped === "CANCELED" ? { canceledAt: new Date() } : {}),
        },
        create: {
          userId,
          method: "STRIPE",
          externalId: subId,
          status: legacyMapped ?? "ACTIVE",
          currentPeriodStart: new Date(stripeSub.current_period_start * 1000),
          currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
        },
      });
      break;
    }

    case "invoice.paid": {
      const invoice = event.data.object as Stripe.Invoice;
      const subId = invoice.subscription as string;
      if (!subId) break;

      // ── Org subscription path ────────────────────────────────
      // Org billings flow through here on every renewal. Update
      // the org status, then ALSO record a Payment + an
      // AffiliatePayout at the org rate (20%) so the org owner's
      // referrer gets paid out monthly just like the membership
      // path below. Without this branch, org subs would have
      // paid out $0 to affiliates — a bug, since the marketing
      // copy promises the same lifetime split for both tiers.
      const org = await prisma.organization.findUnique({
        where: { stripeSubscriptionId: subId },
      });
      if (org) {
        const stripeSub = await stripe.subscriptions.retrieve(subId);
        await prisma.organization.update({
          where: { id: org.id },
          data: {
            status: "ACTIVE",
            currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
          },
        });

        // Record the Payment against the org owner (Payment.userId
        // requires a User; subscriptionId is optional and stays null
        // since org subs don't have a personal Subscription row).
        const orgPayment = await prisma.payment.upsert({
          where: { externalId: invoice.id! },
          update: { status: "succeeded" },
          create: {
            userId: org.ownerId,
            amountUsdCents: invoice.amount_paid,
            method: "STRIPE",
            externalId: invoice.id!,
            status: "succeeded",
          },
        });

        // Affiliate payout (20% — AFFILIATE_PERCENTAGE_ORG in
        // src/lib/referralProgram.ts). $99.00 × 0.20 = $19.80/mo → 1980¢.
        // (The old comment here marketed this as a flat "$20/mo" — that was
        // the superseded flat-fee model; the payout is the exact 20%.)
        // PAYEE resolution is per-purchase:
        // the Stripe subscription's own purchase metadata → the org
        // row's stored referrerId → the signup Affiliate row (legacy
        // fallback). Keep the org row's column in sync opportunistically
        // (covers a migration that ran after checkout).
        await setOrganizationReferrer(
          org.id,
          stripeSub.metadata?.purchaseReferrerId || null
        );
        const orgAffiliate = await prisma.affiliate.findUnique({
          where: { referredId: org.ownerId },
        });
        // Gated: pays only while the referrer holds Matrix or a Delta seat.
        const orgPayee = await resolveGatedPayoutPayee({
          buyerId: org.ownerId,
          purchaseReferrerId: stripeSub.metadata?.purchaseReferrerId,
          storedReferrerId: await getOrganizationReferrer(org.id),
          signupReferrerId: orgAffiliate?.referrerId,
        });
        if (orgPayee) {
          const anchorId =
            orgAffiliate?.id ?? (await ensurePayoutAnchor(org.ownerId, orgPayee));
          if (anchorId) {
            await prisma.affiliatePayout.upsert({
              where: { id: `${orgPayment.id}-affiliate` },
              update: {},
              create: {
                id: `${orgPayment.id}-affiliate`,
                affiliateId: anchorId,
                paymentId: orgPayment.id,
                payeeId: orgPayee,
                amountUsdCents: affiliateCutCents(invoice.amount_paid, "org"),
                method: "STRIPE",
                status: "pending",
              },
            });
          }
        }
        break;
      }

      // ── Personal subscription path (GREEN_MATRIX + legacy ACCESS) ──
      // Matched by externalId — deliberately kind-agnostic so both the
      // Matrix badge sub and historical ACCESS rows renew the same way.
      //
      // Retrieve the Stripe subscription FIRST: it is both the status
      // authority (see mapStripeStatus — never hardcode ACTIVE on a
      // possibly-redelivered event) and the carrier of the
      // { sigmaUserId, kind } metadata the checkout route stamps into
      // subscription_data, which lets us self-heal the ordering race
      // where the first invoice.paid lands BEFORE (or instead of)
      // checkout.session.completed. Without that recovery the route
      // ACKs 200, Stripe never redelivers, and the month-1 Payment +
      // 702¢ affiliate payout are lost forever.
      const stripeSub = await stripe.subscriptions.retrieve(subId);
      const mapped = mapStripeStatus(stripeSub.status);
      let sub = await prisma.subscription.findUnique({
        where: { externalId: subId },
      });
      if (!sub) {
        if (
          stripeSub.metadata?.kind === "GREEN_MATRIX" &&
          stripeSub.metadata?.sigmaUserId
        ) {
          // checkout.session.completed hasn't landed yet — create the
          // row from the subscription's own metadata (same shape the
          // session handler writes; upsert keyed on externalId so the
          // late-arriving session event collapses into this row).
          sub = await prisma.subscription.upsert({
            where: { externalId: subId },
            update: {},
            create: {
              userId: stripeSub.metadata.sigmaUserId,
              kind: "GREEN_MATRIX",
              method: "STRIPE",
              externalId: subId,
              status: mapped ?? "ACTIVE",
              currentPeriodStart: new Date(
                stripeSub.current_period_start * 1000
              ),
              currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
            },
          });
          // Duplicate-subscription backstop — same rule as the session
          // handler, since this path can also mint a new live row.
          await enforceSingleLiveMatrixSub(sub.userId);
        } else {
          // No row AND no Matrix metadata — an org sub is handled above,
          // so this is a subscription we can't attribute. Nothing to do.
          break;
        }
      } else {
        // Roll the billing window forward. Status mirrors the live
        // Stripe subscription (mapped === null leaves it untouched);
        // grace/renewal flags clear ONLY on a genuinely-active sub —
        // badges.ts honors ACTIVE/GRACE_PERIOD rows and the lapse
        // cron watches gracePeriodEndsAt.
        // (renewalPromptedAt clears per its schema contract: reset on
        // every successful renewal.)
        await prisma.subscription.update({
          where: { id: sub.id },
          data: {
            ...(mapped ? { status: mapped } : {}),
            currentPeriodStart: new Date(stripeSub.current_period_start * 1000),
            currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
            ...(mapped === "ACTIVE"
              ? { gracePeriodEndsAt: null, renewalPromptedAt: null }
              : {}),
            ...(mapped === "CANCELED" ? { canceledAt: new Date() } : {}),
          },
        });
      }

      const payment = await prisma.payment.upsert({
        where: { externalId: invoice.id! },
        update: { status: "succeeded" },
        create: {
          userId: sub.userId,
          subscriptionId: sub.id,
          amountUsdCents: invoice.amount_paid,
          method: "STRIPE",
          externalId: invoice.id!,
          status: "succeeded",
        },
      });

      // Affiliate payout (39% — REFERRAL_SUB_PCT_MATRIX in
      // src/lib/referralProgram.ts). $18.00 × 0.39 = $7.02/mo → 702¢.
      // (The old comment here marketed this as a flat "$7/mo" — that was the
      // superseded flat-fee model; the payout is the exact 39%.)
      // PAYEE resolution is per-purchase: the Stripe subscription's own
      // purchase metadata (survives every renewal AND the ordering race
      // where invoice.paid lands before checkout.session.completed) →
      // the row's stored referrerId → the signup Affiliate row (legacy
      // fallback). The row's column is synced opportunistically so a
      // late-run migration backfills itself on the next renewal.
      await setSubscriptionReferrer(
        sub.id,
        stripeSub.metadata?.purchaseReferrerId || null
      );
      const affiliate = await prisma.affiliate.findUnique({
        where: { referredId: sub.userId },
      });
      // Gated: pays only while the referrer holds Matrix or a Delta seat.
      const payee = await resolveGatedPayoutPayee({
        buyerId: sub.userId,
        purchaseReferrerId: stripeSub.metadata?.purchaseReferrerId,
        storedReferrerId: await getSubscriptionReferrer(sub.id),
        signupReferrerId: affiliate?.referrerId,
      });
      if (payee) {
        const anchorId =
          affiliate?.id ?? (await ensurePayoutAnchor(sub.userId, payee));
        if (anchorId) {
          await prisma.affiliatePayout.upsert({
            where: { id: `${payment.id}-affiliate` },
            update: {},
            create: {
              id: `${payment.id}-affiliate`,
              affiliateId: anchorId,
              paymentId: payment.id,
              payeeId: payee,
              amountUsdCents: affiliateCutCents(invoice.amount_paid, "membership"),
              method: "STRIPE",
              status: "pending",
            },
          });
        }
      }
      break;
    }

    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      // Personal subscription (kind-agnostic externalId match — covers
      // GREEN_MATRIX and legacy ACCESS rows alike)
      await prisma.subscription
        .update({
          where: { externalId: sub.id },
          data: { status: "CANCELED", canceledAt: new Date() },
        })
        .catch(() => {});
      // Org subscription
      await prisma.organization
        .update({
          where: { stripeSubscriptionId: sub.id },
          data: { status: "CANCELED" },
        })
        .catch(() => {});
      break;
    }

    case "customer.subscription.updated": {
      const sub = event.data.object as Stripe.Subscription;
      // Reflect status changes (past_due, etc.) on the org row. Statuses
      // go through the SAME mapStripeStatus the personal branch below
      // uses, so the two branches can't disagree: an unmapped status
      // (incomplete, paused…) now leaves the org's status untouched
      // instead of stomping it to PENDING_PAYMENT, and "trialing" stays
      // ACTIVE — a trialing org is in good standing and must keep the
      // owner's gold check and every member's Δ badge (both derive from
      // org status). OrgStatus has no EXPIRED member, so Stripe "unpaid"
      // lands on PAST_DUE, the org enum's overdue state (the dashboard's
      // "your payment is overdue" renewal card) rather than
      // PENDING_PAYMENT, which reads as "set up but not yet billed".
      // currentPeriodEnd still refreshes on every event.
      const orgMapped = mapStripeStatus(sub.status);
      const orgStatus =
        orgMapped === "EXPIRED" ? ("PAST_DUE" as const) : orgMapped;
      await prisma.organization
        .update({
          where: { stripeSubscriptionId: sub.id },
          data: {
            ...(orgStatus ? { status: orgStatus } : {}),
            currentPeriodEnd: new Date(sub.current_period_end * 1000),
          },
        })
        .catch(() => {});
      // Personal subscription row (same kind-agnostic externalId match as
      // the deleted handler). Uses the SHARED mapStripeStatus so personal
      // and org subscriptions can't disagree about what a Stripe status
      // means — the only behavioural difference was `trialing`, which this
      // branch used to ignore while the org branch marked it ACTIVE.
      //
      // trialing ⇒ ACTIVE is deliberate: a Stripe trial is granted by us and
      // IS good standing, so the member should have their entitlement (badge,
      // gated posts, Bag Work) for its duration. If product ever wants trials
      // to be non-entitling, change it in mapStripeStatus — one place, both
      // branches. Unmapped statuses (paused, incomplete…) still leave the row
      // untouched rather than guessing; GRACE_PERIOD stays owned by the USDC
      // flow and is never stomped from here.
      const mapped = mapStripeStatus(sub.status);
      if (mapped) {
        await prisma.subscription
          .update({
            where: { externalId: sub.id },
            data: {
              status: mapped,
              ...(mapped === "ACTIVE"
                ? {
                    currentPeriodEnd: new Date(sub.current_period_end * 1000),
                    gracePeriodEndsAt: null,
                  }
                : {}),
              ...(mapped === "CANCELED" ? { canceledAt: new Date() } : {}),
            },
          })
          .catch(() => {});
      }
      break;
    }
  }
}
