// Self-serve account deletion — the privacy policy promises this.
//
// Order matters; each step fails closed:
//   (a) Cancel live Stripe billing FIRST — the user's membership
//       subscription(s) AND any org subscriptions they own (the org
//       rows cascade away with the user, which would otherwise leave
//       Stripe billing a subscription with no DB record). Immediate
//       `subscriptions.cancel`, not cancel_at_period_end — the account
//       is going away. Any Stripe failure aborts everything (502).
//   (b) Delete the Prisma user row. Schema cascades cover the content
//       graph (posts, follows, DMs, payments, affiliates, orgs, …) but
//       PredictionMarket.createdBy and PredictionBet.user are
//       onDelete: Restrict, so those rows are removed explicitly in
//       the same transaction. Bets on the user's own markets go first
//       so the market cascade can't trip PredictionBet's Restrict on
//       outcome rows.
//   (c) Delete the Supabase auth user. If this fails after (b), the
//       Prisma row is already gone and can't be restored — log loudly
//       and still return ok, surfacing the orphaned auth id for ops.
//       A lingering auth user would let getCurrentUser lazily
//       re-provision a fresh empty row on the next authed request,
//       which is why the client must sign out immediately either way.
//   (d) Response tells the client to sign out and hard-navigate home.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { userBalances } from "@/lib/ledger/accounts";

const BodySchema = z.object({
  // Must equal the current username — typed confirmation gate.
  confirm: z.string().min(1),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  if (parsed.data.confirm !== user.username) {
    return NextResponse.json({ error: "CONFIRM_MISMATCH" }, { status: 400 });
  }

  // Block deletion while a real-value Vault award is in flight. A PENDING
  // scan may hold a reserved cNFT mid-delivery; deleting the user cascades
  // its DiamondVaultScan ledger (reservedAssetId / reservedTxSigs) away and
  // orphans the asset with no breadcrumb for the reconcile sweeper. Ask the
  // user to wait — PENDING scans settle or refund within the sweeper window.
  const pendingScans = await prisma.diamondVaultScan.count({
    where: { userId: user.id, status: "PENDING" },
  });
  if (pendingScans > 0) {
    return NextResponse.json(
      { error: "VAULT_SCAN_IN_PROGRESS" },
      { status: 409 }
    );
  }

  // ── THE USD LEDGER MUST BE EMPTY, AND THE CHECK MUST PRECEDE STRIPE ──
  // LedgerAccount.ownerId has NO foreign key, while Wallet.userId is ON DELETE
  // CASCADE. So deleting a funded user destroys the deposit-address rows and
  // leaves the USER_AVAILABLE and EXTERNAL_WORLD legs standing.
  //
  // checkCustody (src/lib/ledger/reconcile.ts) builds its address list from
  // wallet rows, so the funded address stops being read while
  // LedgerChainCustody still reports the believed amount. The divergence then
  // exceeds CUSTODY_EPSILON_MICRO_USD on every pass, FOREVER: a CRITICAL
  // SHORTFALL alarm, /api/ledger/reconcile permanently 503, and the
  // intent-watcher printing its incident banner. The one alarm that means
  // "double credit, missed reversal, or theft" is left permanently on for a
  // benign cause — which is worse than no alarm, because the real one can no
  // longer be seen.
  //
  // Deliberately NOT fixed by zeroing or deleting LedgerAccount rows: that
  // destroys the audit trail this ledger exists to keep, and this engagement
  // forbids deleting records besides. The user withdraws first.
  const balances = await userBalances(user.id);
  if (balances.available !== 0n || balances.pending !== 0n || balances.locked !== 0n) {
    return NextResponse.json(
      {
        error: "LEDGER_BALANCE_NONZERO",
        detail:
          "You still have a balance. Withdraw it first — deleting the account " +
          "now would leave the funds unreachable.",
      },
      { status: 409 }
    );
  }

  // ── AND NO WITHDRAWAL ROWS, FOR A CONSTRAINT PRISMA CANNOT SEE ──
  // Withdrawal.userId carries ON DELETE RESTRICT, but that constraint lives
  // only in prisma/sql/006-withdrawals.sql:135 — `schema.prisma` declares
  // Withdrawal.userId as a bare String with no relation. So it is invisible to
  // Prisma AND to anyone reading the schema to work out which restrict
  // relations this route has to clear, which is exactly how it was missed.
  //
  // The consequence is ordered badly: step (a) below cancels the user's Stripe
  // subscription IMMEDIATELY (not at period end), then step (b)'s
  // `DELETE FROM "User"` hits Postgres 23503 and rolls back. The account
  // survives with its paid subscription destroyed, no refund path, and it fails
  // identically on every retry. Rows are never deleted anywhere in src/, so a
  // terminal CONFIRMED withdrawal counts forever.
  //
  // Checked BEFORE Stripe so billing is never destroyed for a deletion that
  // cannot succeed.
  const withdrawalCount = await prisma.withdrawal.count({
    where: { userId: user.id },
  });
  if (withdrawalCount > 0) {
    return NextResponse.json(
      {
        error: "HAS_WITHDRAWALS",
        detail:
          "This account has withdrawal history that has to be retained. " +
          "Contact support to close it.",
      },
      { status: 409 }
    );
  }

  // (a) Stop live Stripe billing first.
  const stripeSubs = await prisma.subscription.findMany({
    where: {
      userId: user.id,
      method: "STRIPE",
      externalId: { not: null },
      status: { in: ["ACTIVE", "GRACE_PERIOD", "PAST_DUE"] },
    },
    select: { externalId: true },
  });
  const ownedOrgs = await prisma.organization.findMany({
    where: {
      ownerId: user.id,
      stripeSubscriptionId: { not: null },
      status: { in: ["PENDING_PAYMENT", "ACTIVE", "PAST_DUE"] },
    },
    select: { stripeSubscriptionId: true },
  });
  const externalIds = [
    ...stripeSubs.map((s) => s.externalId),
    ...ownedOrgs.map((o) => o.stripeSubscriptionId),
  ].filter((x): x is string => !!x);

  if (externalIds.length > 0) {
    try {
      // Lazy import: @/lib/stripe throws at module load when
      // STRIPE_SECRET_KEY is unset, and accounts with no live Stripe
      // billing must still be deletable in that case.
      const { stripe } = await import("@/lib/stripe");
      for (const externalId of externalIds) {
        try {
          await stripe.subscriptions.cancel(externalId);
        } catch (err) {
          // An already-gone sub is fine — the goal (no future billing)
          // is met. Anything else aborts the whole deletion.
          if ((err as { code?: string }).code !== "resource_missing") {
            throw err;
          }
        }
      }
    } catch (err) {
      // Fail closed: if Stripe might still bill this account, nothing
      // gets deleted.
      console.error("[me/delete] Stripe cancel failed:", err);
      return NextResponse.json(
        { error: "STRIPE_CANCEL_FAILED" },
        { status: 502 }
      );
    }
  }

  // (b) Restrict-relation cleanup + user row, atomically.
  try {
    await prisma.$transaction([
      prisma.predictionBet.deleteMany({
        where: {
          OR: [{ userId: user.id }, { market: { createdById: user.id } }],
        },
      }),
      prisma.predictionMarket.deleteMany({
        where: { createdById: user.id },
      }),
      prisma.user.delete({ where: { id: user.id } }),
    ]);
  } catch (err) {
    console.error("[me/delete] prisma delete failed:", err);
    return NextResponse.json({ error: "DELETE_FAILED" }, { status: 500 });
  }

  // (c) Supabase auth user.
  let orphanedSupabaseAuthUser: string | null = null;
  if (user.supabaseId) {
    try {
      const { error } = await supabaseAdmin.auth.admin.deleteUser(
        user.supabaseId
      );
      if (error) throw error;
    } catch (err) {
      console.error(
        `[me/delete] ORPHANED SUPABASE AUTH USER ${user.supabaseId} — ` +
          "prisma row deleted but auth.admin.deleteUser failed:",
        err
      );
      orphanedSupabaseAuthUser = user.supabaseId;
    }
  }

  // (d) Client must sign out and hard-navigate to "/".
  return NextResponse.json({
    ok: true,
    signOut: true,
    ...(orphanedSupabaseAuthUser ? { orphanedSupabaseAuthUser } : {}),
  });
}
