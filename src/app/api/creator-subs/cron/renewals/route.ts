// Cron: CREATOR-subscription monthly renewals — the recurring billing
// cycle for fan→creator USDC subs. Modelled 1:1 on the badge cron that
// already works (/api/subscriptions/cron/renewals): same auth, same
// batching, same status transitions, same perk-only lapse policy.
//
// ⚠️⚠️ NOT SCHEDULED RIGHT NOW — MUST BE RESTORED.
// This route has NO entry in vercel.json, so nothing invokes it on a
// timer: renewal prompts and lapse transitions do not happen in
// production. The schedule ("15 * * * *") was added during the audit
// remediation and then REMOVED again because it took the project to 11
// cron jobs and every Vercel deployment failed on the plan's cron limit
// (the failure links to vercel.com/docs/cron-jobs/usage-and-pricing).
// Removing it was a deploy workaround, not a decision that the cron is
// unnecessary.
//
// To restore, put this back in vercel.json's "crons" array:
//   { "path": "/api/creator-subs/cron/renewals", "schedule": "15 * * * *" }
// That needs one of:
//   • a Vercel plan whose cron allowance covers 11 jobs, or
//   • consolidating several crons behind one dispatcher route that fans
//     out by the current minute (keeps the job count at 1).
// vercel.json is strict JSON and cannot hold a comment, which is why
// this note lives here — on the route the missing schedule belongs to.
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
  creatorSubsMigrated,
  runCreatorSubLifecycle,
  sendCreatorSubRenewalPrompts,
} from "@/lib/creatorSubs";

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
  // Fresh-environment protection, same contract the write routes use:
  // an un-pushed DB degrades honestly instead of 500ing a scheduler.
  if (!(await creatorSubsMigrated())) {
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

  // PASS A — the monthly charge trigger (T-24h nudge, no debit).
  const prompts = await sendCreatorSubRenewalPrompts();
  // PASS B + C — grace rollover and lapse, both conditional updates.
  const lifecycle = await runCreatorSubLifecycle();

  return NextResponse.json({
    ok: true,
    promptScanned: prompts.scanned,
    prompted: prompts.prompted,
    alreadyPrompted: prompts.alreadyPrompted,
    graced: lifecycle.graced,
    lapsed: lifecycle.lapsed,
  });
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
