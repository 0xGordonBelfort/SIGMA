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

/** mapStripeStatus for the ORG rail. OrgStatus has no EXPIRED, so Stripe
 *  "unpaid" lands on PAST_DUE (the org enum's overdue state). null = leave
 *  the org's status untouched. Used by every org write so a redelivered
 *  event can never hardcode ACTIVE over a CANCELED org. */
function mapStripeOrgStatus(
  status: Stripe.Subscription.Status
): "ACTIVE" | "PAST_DUE" | "CANCELED" | null {
  const m = mapStripeStatus(status);
  return m === "EXPIRED" ? "PAST_DUE" : m;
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
  // ── STRIPE ROWS ONLY. THIS BACKSTOP MUST NEVER VOID AN ON-CHAIN PAYMENT. ──
  // The Stripe cancel below is gated on method === "STRIPE", but the
  // `status: "CANCELED"` write was NOT — so a SOLANA row landing in slice(1)
  // (which it always does; the Stripe row predates it) was marked CANCELED
  // with no cancel to match, no refund path, and no cron to restore it
  // (renewals scans ACTIVE|GRACE_PERIOD only).
  //
  // That became reachable when I added a call site on the invoice.paid
  // PAST_DUE -> ACTIVE branch, which is precisely the state the USDC rail
  // deliberately allows a purchase in. solana/create/route.ts:20-30 spells it
  // out: a live SOLANA row is "NOT a conflict ... every POST is backed by a
  // distinct verified on-chain payment, so folding it into the period is
  // strictly better than voiding it." Voiding it is what this did.
  //
  // Scoping the query is the whole fix: the backstop can only meaningfully
  // de-duplicate rows it can actually cancel at the provider. A genuine
  // Stripe+USDC overlap is left intact and LOGGED — the user really did pay
  // twice, and the resolution (fold the months, or refund) is a product
  // decision, not something to settle by silently deleting the one that has
  // already cleared on chain.
  const live = await prisma.subscription.findMany({
    where: {
      userId,
      kind: "GREEN_MATRIX",
      method: "STRIPE",
      status: { in: ["ACTIVE", "GRACE_PERIOD"] },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, externalId: true, method: true },
  });
  if (live.length <= 1) {
    const onChain = await prisma.subscription.count({
      where: {
        userId,
        kind: "GREEN_MATRIX",
        method: { not: "STRIPE" },
        status: { in: ["ACTIVE", "GRACE_PERIOD"] },
      },
    });
    if (onChain > 0 && live.length === 1) {
      console.warn(
        `[stripe] user ${userId} holds a live Stripe Matrix sub AND ${onChain} ` +
          `on-chain one(s). Left intact deliberately — voiding a settled USDC ` +
          `payment has no refund path. Needs a product decision.`
      );
    }
    return;
  }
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

        // Never orphan a previous subscription: if the org was bound to a
        // DIFFERENT one, cancel it before overwriting the binding, or it
        // keeps billing the owner every month alongside this one (the
        // Matrix branch's duplicate-cancel, applied to orgs).
        const priorOrg = await prisma.organization.findUnique({
          where: { id: orgId },
          select: { stripeSubscriptionId: true, status: true },
        });
        const priorSubId = priorOrg?.stripeSubscriptionId;
        const sessionSubDead =
          stripeSub.status === "canceled" || stripeSub.status === "incomplete_expired";
        // An UNBOUND org that is ACTIVE is running on something other than
        // card billing (the USDC confirm clears the Stripe columns in the
        // same write that activates it). A redelivered session event for
        // the subscription it left behind must not rebind it and stamp
        // CANCELED over that ACTIVE status.
        if (!priorSubId && priorOrg?.status === "ACTIVE" && sessionSubDead) {
          console.warn(
            `[stripe] org ${orgId}: checkout.session.completed for ${subId} ` +
              `(${stripeSub.status}) while the org is ACTIVE with no card ` +
              `binding; not rebinding.`
          );
          break;
        }
        if (priorSubId && priorSubId !== subId) {
          // Which one is newer? A REDELIVERED session event for an older
          // subscription must neither cancel nor unbind the newer one the
          // org has since moved to — only an older binding is superseded.
          // Only a subscription Stripe says does not exist counts as gone;
          // any other lookup failure throws so Stripe redelivers, rather
          // than overwriting the binding and orphaning a live subscription.
          const prior = await stripe.subscriptions
            .retrieve(priorSubId)
            .catch((err: unknown) => {
              if ((err as { code?: string } | null)?.code === "resource_missing") {
                return null;
              }
              throw err;
            });
          if (prior && prior.created > stripeSub.created) {
            console.warn(
              `[stripe] org ${orgId}: stale checkout.session.completed for ` +
                `${subId}; the org is bound to newer subscription ${priorSubId}.`
            );
            break;
          }
          if (prior && prior.status !== "canceled" && prior.status !== "incomplete_expired") {
            await stripe.subscriptions.cancel(priorSubId).catch((e) => {
              console.warn(
                `[stripe] org ${orgId}: could not cancel superseded subscription ${priorSubId}:`,
                e
              );
            });
          }
        }

        // Status from the LIVE subscription we just retrieved, never a
        // hardcoded ACTIVE: Stripe retries for days and does not order
        // events, so a session event redelivered after
        // customer.subscription.deleted would otherwise revive a CANCELED org.
        const sessionOrgStatus = mapStripeOrgStatus(stripeSub.status);
        await prisma.organization.update({
          where: { id: orgId },
          data: {
            ...(sessionOrgStatus ? { status: sessionOrgStatus } : {}),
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
      let org = await prisma.organization.findUnique({
        where: { stripeSubscriptionId: subId },
      });

      // ── SELF-HEAL THE CHECKOUT ORDERING RACE ──
      // stripeSubscriptionId had exactly ONE writer before this block — the
      // organization.update in the `kind === "org_subscription"` branch of
      // checkout.session.completed above; the re-attach below is now the
      // second. If Stripe delivers
      // invoice.paid FIRST (it does not guarantee ordering), this lookup is
      // null, control falls through to the personal path, which finds no
      // Subscription by externalId and no `kind` metadata — org subs stamp
      // orgId/ownerId, not kind — and hits `break`. The route ACKs 200, Stripe
      // never redelivers, and the month-1 Payment plus the ~$21.60 affiliate
      // payout are gone. The late session event then binds the id, so month 2
      // onward looks perfect and nothing ever reports the hole.
      //
      // The personal path already carries this exact recovery (its `if (!sub)`
      // branch, which creates the row from stripeSub.metadata). The
      // org rail never read the metadata its own checkout stamps for precisely
      // this purpose — orgs/[slug]/checkout/route.ts:217-225, whose comment
      // says it is "Duplicated onto the subscription so redeliveries/renewal
      // events can re-attach idempotently".
      //
      // Binding here is safe against the late session event: that handler's
      // organization.update is an idempotent write to the same columns.
      if (!org) {
        // A failed lookup of the org's CURRENT binding must reach Stripe as a
        // 500 (so it redelivers) instead of being swallowed by the catch below:
        // treating it as "bound is gone" would rebind the org to this invoice's
        // subscription and orphan the live one (and its seat item).
        let boundLookupError: unknown = null;
        try {
          const recovered = await stripe.subscriptions.retrieve(subId);
          const orgId = recovered.metadata?.orgId;
          // A canceled / expired subscription is never (re)bound: its late
          // invoice (a dunning invoice still collected, or a redelivery)
          // would otherwise stamp CANCELED over an org that has since moved
          // to USDC billing (whose confirm nulls stripeSubscriptionId).
          const recoveredDead =
            recovered.status === "canceled" ||
            recovered.status === "incomplete_expired";
          if (orgId && recoveredDead) {
            console.warn(
              `[stripe] org ${orgId}: invoice.paid for ${subId} ` +
                `(${recovered.status}); not rebinding a dead subscription.`
            );
          }
          if (orgId && !recoveredDead) {
            const byId = await prisma.organization.findUnique({ where: { id: orgId } });
            // Bind only when the org has no LIVE subscription of its own: an
            // orphan's invoice must never steal the binding (and with it the
            // seat item) from the subscription the org actually runs on.
            let boundIsLive = false;
            if (byId?.stripeSubscriptionId && byId.stripeSubscriptionId !== subId) {
              // Same rule as checkout.session.completed: only a
              // subscription Stripe says does not exist counts as gone; any
              // other failure (transient Stripe / network error) aborts the
              // event so Stripe redelivers, never a rebind.
              const bound = await stripe.subscriptions
                .retrieve(byId.stripeSubscriptionId)
                .catch((err: unknown) => {
                  if ((err as { code?: string } | null)?.code === "resource_missing") {
                    return null;
                  }
                  boundLookupError = err;
                  throw err;
                });
              boundIsLive =
                !!bound &&
                bound.status !== "canceled" &&
                bound.status !== "incomplete_expired";
              if (boundIsLive) {
                console.warn(
                  `[stripe] org ${byId.id}: invoice.paid for ${subId} while bound ` +
                    `to live subscription ${byId.stripeSubscriptionId}; not rebinding.`
                );
              }
            }
            if (byId && !boundIsLive) {
              const customerId =
                typeof invoice.customer === "string"
                  ? invoice.customer
                  : (invoice.customer?.id ?? null);
              org = await prisma.organization.update({
                where: { id: byId.id },
                data: {
                  stripeSubscriptionId: subId,
                  ...(customerId ? { stripeCustomerId: customerId } : {}),
                },
              });
              console.warn(
                `[stripe] org ${byId.id}: invoice.paid arrived before ` +
                  `checkout.session.completed; re-attached subscription ${subId} ` +
                  `from metadata so the first Payment and payout are not lost.`
              );
            }
          }
        } catch (e) {
          // The bound-subscription lookup failed for a reason other than
          // "does not exist": rethrow so the route returns 500 and Stripe
          // retries, rather than ACKing with nothing written.
          if (boundLookupError !== null && e === boundLookupError) throw e;
          // A failed recovery must not swallow the invoice — fall through to
          // the existing behaviour rather than throwing away the event.
          console.error(`[stripe] org self-heal failed for ${subId}:`, e);
        }
      }

      if (org) {
        const stripeSub = await stripe.subscriptions.retrieve(subId);
        // Same rule as the personal branch: the live Stripe status, mapped,
        // never a hardcoded ACTIVE — a redelivered invoice.paid arriving
        // after customer.subscription.deleted must not resurrect the org.
        const paidOrgStatus = mapStripeOrgStatus(stripeSub.status);
        await prisma.organization.update({
          where: { id: org.id },
          data: {
            ...(paidOrgStatus ? { status: paidOrgStatus } : {}),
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
        // ── THE BACKSTOP BELONGS HERE TOO ──
        // enforceSingleLiveMatrixSub ran only on the two paths that CREATE a
        // row (the GREEN_MATRIX upsert in checkout.session.completed, and the
        // metadata self-heal in the `if (!sub)` branch just above). This
        // branch rolls an EXISTING row forward — and
        // that includes PAST_DUE -> ACTIVE, which revives a second live
        // subscription without the backstop ever seeing it.
        //
        // The sequence: day 31 the card declines, row A goes PAST_DUE. The user
        // re-subscribes; matrix/checkout's 409 guard only blocks
        // ACTIVE|GRACE_PERIOD, so row B is created and the backstop sees only
        // [B]. Days later Stripe's Smart Retries clear A's invoice, invoice.paid
        // lands here, writes ACTIVE — and now TWO Stripe subscriptions bill $18
        // each, forever, for one badge, each minting a duplicate affiliate
        // payout. Invisible in-app: /api/me/subscriptions returns only the
        // oldest live row and badges.ts dedupes.
        //
        // Cheap on the normal path: the function returns immediately when
        // live.length <= 1, so an ordinary renewal does one indexed query.
        if (mapped === "ACTIVE") await enforceSingleLiveMatrixSub(sub.userId);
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
      const eventSub = event.data.object as Stripe.Subscription;
      // ── RE-READ THE SUBSCRIPTION; DO NOT TRUST THE EVENT PAYLOAD ──
      // This was the only status write in this file that skipped
      // stripe.subscriptions.retrieve (the other three status-writing branches
      // — checkout.session.completed, invoice.paid → org, invoice.paid →
      // personal — all retrieve first), and nothing here compares
      // event.created or the period — so a
      // REDELIVERED OLDER SNAPSHOT wins last-write.
      //
      // 10:00 renewal fails -> past_due event, our delivery 500s (cold start,
      // a DB blip, the WEBHOOK_SECRET_NOT_CONFIGURED 503). 10:05 the customer
      // fixes their card -> active event -> row ACTIVE. 10:06 Stripe retries
      // the 10:00 event and this branch writes PAST_DUE over it. badges.ts
      // then drops the Matrix seal; on the org branch the owner's gold check,
      // every member's Δ seat and the 2x diamond multiplier die with it.
      // Nothing re-checks for roughly a month — and because both Matrix
      // checkout rails gate only on ACTIVE|GRACE_PERIOD, the wrongly-PAST_DUE
      // subscriber can start a SECOND $18/mo subscription in the meantime.
      //
      // Retrieving makes the write reflect Stripe's current truth regardless
      // of delivery order, which is what the other three branches already do.
      // A failed retrieve falls back to the event payload rather than skipping
      // the update entirely: stale-but-present beats silently ignoring a real
      // status change.
      let sub = eventSub;
      try {
        sub = await stripe.subscriptions.retrieve(eventSub.id);
      } catch (e) {
        console.warn(
          `[stripe] could not re-read subscription ${eventSub.id}; falling back ` +
            `to the event payload, which may be a stale redelivery.`,
          e
        );
      }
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
      const orgStatus = mapStripeOrgStatus(sub.status);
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
