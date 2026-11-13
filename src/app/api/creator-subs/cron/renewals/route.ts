// Cron: CREATOR-subscription monthly renewals — the recurring billing
// cycle for fan→creator USDC subs. Modelled 1:1 on the badge cron that
// already works (/api/subscriptions/cron/renewals): same auth, same
// batching, same status transitions, same perk-only lapse policy.
//
// ⚠️ WHAT "CHARGES MONTHLY" MEANS HERE — READ BEFORE CHANGING.
// Creator subs are USDC-only (createOrExtendCreatorSub hard-codes
// method SOLANA) and the platform has NO custody of, and NO SPL
// delegate approval on, a subscriber's wallet. Every server-side
// keypair in this repo (referral payouts, the Vault dispenser) is
// OUTBOUND-only. There is therefore no rail that can debit a fan
// automatically, and this route deliberately does not fake one: it
// never moves money and never writes a CreatorSubPayment row. A
// payment row is created in exactly one place — the checkout POST,
// against a verified on-chain signature. The badge cron's SOLANA tier
// works the same way ("USDC has no auto-renew — this prompt is the
// user's cue to pay the next month manually").
//
// So the monthly cycle this route drives is:
//
//   PASS A — T-24h charge-due prompt (sendCreatorSubRenewalPrompts)
//     ACTIVE subs whose currentPeriodEnd falls inside the next 24h get
//     one SUBSCRIPTION_RENEWAL_DUE notification, keyed per
//     subscriber-creator pair. That is the monthly charge trigger; the
//     fan pays through /api/creator-subs/[username]/checkout, which
//     extends currentPeriodEnd by one month (early renewal STACKS on
//     the remaining period, so paying after the nudge never loses days
//     and never shortens the month they already bought).
//
//   PASS B — T-0 grace rollover (runCreatorSubLifecycle)
//     ACTIVE + period elapsed → GRACE_PERIOD. Content stays readable
//     for a 24h catch-up day (isSubscriber honors ACTIVE|GRACE_PERIOD)
//     and the subscriber gets one lapse nudge.
//
//   PASS C — lapse (runCreatorSubLifecycle)
//     GRACE_PERIOD + 24h past period end → PAST_DUE. Access ends; the
//     ROW SURVIVES. A non-payment never cancels, never deletes, and
//     never touches User.frozenAt — exactly the badge cron's perk-only
//     policy. Paying later re-activates the same row (repriced at the
//     creator's current price, since the sub fully lapsed).
//
// CANCELLATION: /api/creator-subs/[username]/cancel sets status
// CANCELED, and no pass here scans CANCELED / EXPIRED / PAST_DUE for
// renewal. Cancelling therefore stops every future nudge and every
// future charge permanently — the only way back is a new checkout the
// fan initiates and signs.
//
// ════ IDEMPOTENCY — WHY A SECOND RUN IS A NO-OP ════
//   • No money path. The cron cannot double-charge because it cannot
//     charge: the only debit is a wallet-signed transfer, and its
//     ledger row is keyed by CreatorSubPayment.txSignature @unique
//     (plus usdcSignatureAlreadyUsed across surfaces), which is the
//     DB-level backstop on the money.
//   • PASS B / PASS C are CONDITIONAL updates that name the status
//     they move OUT of (ACTIVE→GRACE, GRACE→PAST_DUE) — a re-run
//     matches zero rows. PASS B is a per-row compare-and-swap, so only
//     the invocation whose update reports count === 1 sends the nudge;
//     an overlap with this route's twin call in
//     /api/subscriptions/cron/renewals PASS D is harmless.
//   • PASS A's key is the notification row: (recipient, actor=creator,
//     SUBSCRIPTION_RENEWAL_DUE, createdAt >= periodEnd-24h). A second
//     run inside the window finds it and skips.
//     RESIDUAL RISK: that check is read-then-write, so two invocations
//     running at literally the same instant could each insert one
//     nudge. There is no unique index to lean on and the DB is frozen,
//     so this is the safest available implementation. The proper
//     backstop is the column the badge cron already has:
//
//       ALTER TABLE "CreatorSubscription"
//         ADD COLUMN "renewalPromptedAt" TIMESTAMP(3);
//
//     With it, PASS A becomes a single-statement CAS (updateMany WHERE
//     renewalPromptedAt IS NULL OR < periodEnd - 24h) and the race is
//     gone. DO NOT run that SQL from here.
//
// Recommended schedule: hourly, offset from the badge crons
// (registered in vercel.json by ops — this route is additive and safe
// to run alongside /api/subscriptions/cron/renewals).
//
// Auth: bearer token matching SIGMA_INTERNAL_TOKEN or CRON_SECRET
// (Vercel Cron invokes GET with the latter), admin-user fallback for
// manual runs.
import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import {
  runCreatorSubLifecycle,
  sendCreatorSubRenewalPrompts,
} from "@/lib/creatorSubs";
// NOT creatorSubsMigrated() — it wraps pgTableExists(), which returns false on
// ANY error, so "database unreachable" was indistinguishable from "not
// migrated" and this cron answered 200 through a two-day outage.
import { pgTableExistsStrict } from "@/lib/pgProbe";

// Explicit cap (the other crons' 60 s) rather than the plan default, so a
// slow sweep is cut at a known bound and the next tick picks up the rest.
export const maxDuration = 60;

function bearerTokenMatches(authHeader: string, token: string): boolean {
  const provided = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${token}`);
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
}

async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = req.headers.get("authorization") ?? "";
  const tokens = [
    process.env.SIGMA_INTERNAL_TOKEN,
    process.env.CRON_SECRET,
  ].filter((t): t is string => !!t);
  if (tokens.some((t) => bearerTokenMatches(authHeader, t))) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

async function runCreatorSubRenewals() {
  // ⚠️ A CRON THAT CANNOT REACH THE DATABASE MUST NOT ANSWER 2xx.
  // This previously called creatorSubsMigrated() -> pgTableExists(), which
  // returns false on ANY error. During the 2026-09-13..16 outage that made an
  // unreachable database look identical to an un-pushed one, so this route
  // returned 200 {skipped:"NOT_MIGRATED"} ~60x/hour for two days while every
  // sibling cron returned 500. Status-code monitoring called it healthy
  // throughout, which is why nobody was paged. The strict probe throws instead.
  let migrated: boolean;
  try {
    migrated = await pgTableExistsStrict("CreatorSubSettings");
  } catch (err) {
    console.error("[creator-subs/cron] database unreachable:", err);
    return NextResponse.json(
      {
        ok: false,
        error: "DB_UNREACHABLE",
        detail: String((err as Error)?.message ?? err).slice(0, 300),
      },
      { status: 500 }
    );
  }

  // Genuinely un-pushed schema on a fresh environment: nothing to do, and the
  // database ANSWERED. That is a real 200 — it is not a failure being hidden.
  if (!migrated) {
    return NextResponse.json({
      ok: true,
      skipped: "NOT_MIGRATED",
      promptScanned: 0,
      prompted: 0,
      alreadyPrompted: 0,
      graced: 0,
      lapsed: 0,
    });
  }

  try {
    // PASS A — the monthly charge trigger (T-24h nudge, no debit).
    // `rethrow`: both lib functions swallow errors to all-zero counts by
    // default (the badge cron's PASS D relies on that), which made the 500
    // below unreachable — a DB fault after the probe answered 200 with zeros.
    const prompts = await sendCreatorSubRenewalPrompts(undefined, { rethrow: true });
    // PASS B + C — grace rollover and lapse, both conditional updates.
    const lifecycle = await runCreatorSubLifecycle({ rethrow: true });

    return NextResponse.json({
      ok: true,
      promptScanned: prompts.scanned,
      prompted: prompts.prompted,
      alreadyPrompted: prompts.alreadyPrompted,
      graced: lifecycle.graced,
      lapsed: lifecycle.lapsed,
    });
  } catch (err) {
    // The passes are conditional updates, so a partial run is safe to retry;
    // surfacing 500 is what makes the next run happen and the alert fire.
    console.error("[creator-subs/cron] renewal passes failed:", err);
    return NextResponse.json(
      {
        ok: false,
        error: "RENEWALS_FAILED",
        detail: String((err as Error)?.message ?? err).slice(0, 300),
      },
      { status: 500 }
    );
  }
}

// Vercel Cron (GET) + external scheduler / manual admin (POST).
export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runCreatorSubRenewals();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runCreatorSubRenewals();
}
