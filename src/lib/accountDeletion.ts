// The preconditions for destroying a user row, in ONE place.
//
// ══════════════════════════════════════════════════════════════════════════
//  THERE ARE TWO DELETE PATHS AND ONLY ONE OF THEM WAS SAFE.
// ══════════════════════════════════════════════════════════════════════════
// /api/me/delete accumulated five guards, each written after working out what
// destroying a funded account actually does. /api/admin/users/[id] DELETE was
// a bare `prisma.user.delete({ where: { id } })` — the same operation with
// none of them, reachable by any admin from the user table.
//
// The guards are not ceremony. What the unguarded version does:
//
//  • A NON-ZERO USD BALANCE PERMANENTLY BLINDS THE SOLVENCY ALARM.
//    LedgerAccount.ownerId has NO foreign key while Wallet.userId is ON DELETE
//    CASCADE, so the deposit-address rows vanish and the USER_AVAILABLE and
//    EXTERNAL_WORLD legs remain. checkCustody() builds its address list from
//    wallet rows, so the funded address stops being read while
//    LedgerChainCustody still reports the believed amount: a CRITICAL SHORTFALL
//    on every pass, forever, and /api/ledger/reconcile 503s permanently. The
//    one alarm that means "double credit, missed reversal, or theft" is left
//    stuck on for a benign cause, which is worse than no alarm because the real
//    one can no longer be seen.
//
//    (This used to add "and solvencyBlock() halts every withdrawal". It does
//    not: solvencyBlock runs the trial balance and the cache drift only —
//    checkCustody is deliberately outside it, because an RPC outage must not
//    stop payouts. The exits stay OPEN under a custody shortfall, which makes
//    the blinded alarm worse, not better.)
//
//  • WITHDRAWAL HISTORY MAKES THE DELETE FAIL HALFWAY. Withdrawal.userId is ON
//    DELETE RESTRICT, but that constraint exists only in
//    prisma/sql/006-withdrawals.sql — schema.prisma declares the column as a
//    bare String, so it is invisible to Prisma AND to anyone reading the schema
//    to find the restrict relations. The delete raises Postgres 23503 after
//    Stripe has already been cancelled.
//
//  • PREDICTION ROWS ARE onDelete: Restrict TOO, so they must be cleared in the
//    same transaction or the delete simply throws.
//
//  • AND SO ARE AUCTION LISTINGS AND BIDS. There are FIVE restrict foreign keys
//    to User; this list originally accounted for three. Auction.sellerUserId
//    and AuctionBid.bidderUserId are blocked above rather than cleared, because
//    a bid is financial history in a market other people took part in.
//
//  • A LIVE STRIPE SUBSCRIPTION KEEPS BILLING A USER WHO NO LONGER EXISTS.
//
//  • A PENDING VAULT SCAN may hold a reserved cNFT mid-delivery; cascading its
//    DiamondVaultScan ledger away orphans a real asset with no breadcrumb.
//
// Deliberately NOT solved by zeroing or deleting LedgerAccount rows: that
// destroys the audit trail the ledger exists to keep. The balance is withdrawn
// first, by a human, on purpose.

import { prisma } from "@/lib/prisma";

/** A reason the account must not be destroyed yet. Null means clear. */
export type DeletionBlock = {
  error: string;
  detail: string;
  status: number;
};

/**
 * Read-only preconditions. Safe to call before anything destructive, and it
 * MUST be called before the Stripe cancellation — billing must never be torn
 * down for a deletion that then refuses.
 */
export async function accountDeletionBlocker(
  userId: string
): Promise<DeletionBlock | null> {
  const pendingScans = await prisma.diamondVaultScan.count({
    where: { userId, status: "PENDING" },
  });
  if (pendingScans > 0) {
    return {
      error: "VAULT_SCAN_IN_PROGRESS",
      detail:
        "A Vault scan is still settling for this account. It resolves within " +
        "the sweeper window — try again shortly.",
      status: 409,
    };
  }

  const balances = await userBalancesFor(userId);
  if (balances.available !== 0n || balances.pending !== 0n || balances.locked !== 0n) {
    return {
      error: "LEDGER_BALANCE_NONZERO",
      detail:
        "This account still holds a USD balance. It has to be withdrawn " +
        "before the account can be deleted — removing it now would strand the " +
        "funds and leave the custody reconciler reporting a permanent shortfall.",
      status: 409,
    };
  }

  const withdrawalCount = await prisma.withdrawal.count({ where: { userId } });
  if (withdrawalCount > 0) {
    return {
      error: "HAS_WITHDRAWALS",
      detail:
        "This account has withdrawal history that has to be retained, and the " +
        "database refuses the delete while it exists.",
      status: 409,
    };
  }

  // ── AUCTION HISTORY IS THE OTHER ON DELETE RESTRICT, AND IT WAS MISSED ──
  // The database has FIVE restrict foreign keys to User, not three.
  // PredictionBet and PredictionMarket are cleared inside the delete
  // transaction; Withdrawal is blocked above. Auction.sellerUserId and
  // AuctionBid.bidderUserId are neither
  // (prisma/migrations/20260727000000_backfill_missing_schema_objects) — so a
  // user who had ever placed ONE bid reached prisma.user.delete and took a
  // Postgres 23503, AFTER cancelLiveStripeBilling had already cancelled their
  // live subscription immediately and irreversibly. They lost the membership
  // they were paying for, kept the account, and every retry did it again.
  // That is verbatim the failure this module's header describes for withdrawal
  // history — the same trap, two relations nobody had enumerated.
  //
  // Blocked rather than deleted, for the same reason as withdrawals: a bid is
  // financial history in a market other people participated in. Removing it
  // would rewrite an auction's record to let one account disappear.
  const [auctionsSold, bidsPlaced] = await Promise.all([
    prisma.auction.count({ where: { sellerUserId: userId } }),
    prisma.auctionBid.count({ where: { bidderUserId: userId } }),
  ]);
  if (auctionsSold > 0 || bidsPlaced > 0) {
    return {
      error: "HAS_AUCTION_HISTORY",
      detail:
        "This account has auction listings or bids that have to be retained, " +
        "and the database refuses the delete while they exist.",
      status: 409,
    };
  }

  return null;
}

/**
 * Imported lazily-shaped rather than via @/lib/ledger/accounts' userBalances so
 * this module has one query shape to reason about. Same three buckets, same
 * summing rule: USER_PENDING is chain-scoped, so a user has one row per chain
 * and picking the first would under-report.
 */
async function userBalancesFor(userId: string) {
  const rows = await prisma.ledgerAccount.findMany({
    where: {
      ownerType: "USER",
      ownerId: userId,
      currency: "USD",
      kind: { in: ["USER_AVAILABLE", "USER_PENDING", "USER_LOCKED"] },
    },
    select: { kind: true, balanceMicroUsd: true },
  });
  const sum = (k: string) =>
    rows.filter((r) => r.kind === k).reduce((a, r) => a + r.balanceMicroUsd, 0n);
  return {
    available: sum("USER_AVAILABLE"),
    pending: sum("USER_PENDING"),
    locked: sum("USER_LOCKED"),
  };
}

/**
 * Cancel every live Stripe subscription this user is billed for, including the
 * orgs they own (those rows cascade away with the user, which would otherwise
 * leave Stripe billing a subscription with no DB record).
 *
 * Immediate cancel, not cancel_at_period_end — the account is going away.
 * THROWS on any failure so the caller can fail closed: if Stripe might still
 * bill this account, nothing gets deleted.
 */
export async function cancelLiveStripeBilling(userId: string): Promise<void> {
  const stripeSubs = await prisma.subscription.findMany({
    where: {
      userId,
      method: "STRIPE",
      externalId: { not: null },
      status: { in: ["ACTIVE", "GRACE_PERIOD", "PAST_DUE"] },
    },
    select: { externalId: true },
  });
  const ownedOrgs = await prisma.organization.findMany({
    where: {
      ownerId: userId,
      stripeSubscriptionId: { not: null },
      status: { in: ["PENDING_PAYMENT", "ACTIVE", "PAST_DUE"] },
    },
    select: { stripeSubscriptionId: true },
  });
  const externalIds = [
    ...stripeSubs.map((s) => s.externalId),
    ...ownedOrgs.map((o) => o.stripeSubscriptionId),
  ].filter((x): x is string => !!x);
  if (externalIds.length === 0) return;

  // Lazy import: @/lib/stripe throws at module load when STRIPE_SECRET_KEY is
  // unset, and accounts with no live Stripe billing must still be deletable.
  const { stripe } = await import("@/lib/stripe");
  for (const externalId of externalIds) {
    try {
      await stripe.subscriptions.cancel(externalId);
    } catch (err) {
      // An already-gone sub is fine — the goal (no future billing) is met.
      if ((err as { code?: string }).code !== "resource_missing") throw err;
    }
  }
}

/**
 * Delete the user row plus the relations Postgres will not cascade.
 *
 * Bets go before markets so the market cascade cannot trip PredictionBet's
 * Restrict on outcome rows. One transaction: a partial cleanup would leave the
 * account half-dismantled and still present.
 */
export async function deleteUserWithRestrictRelations(
  userId: string
): Promise<void> {
  await prisma.$transaction([
    prisma.predictionBet.deleteMany({
      where: { OR: [{ userId }, { market: { createdById: userId } }] },
    }),
    prisma.predictionMarket.deleteMany({ where: { createdById: userId } }),
    prisma.user.delete({ where: { id: userId } }),
  ]);
}

/**
 * Delete the Supabase auth user, so the login cannot re-provision the account.
 *
 * ── WITHOUT THIS, "PERMANENTLY DELETE" IS NOT PERMANENT ──
 * getCurrentUser lazily creates a User row for any valid Supabase session it
 * does not recognise. So deleting only the Prisma row leaves the target holding
 * a working session that mints a BRAND NEW, unfrozen account on their next page
 * load — and if the account had been frozen, deleting it UNDOES the freeze. The
 * self-serve route always did this as its step (c); the admin path was
 * harmonized onto the shared preconditions but never got the credential
 * teardown, so the operator saw a success toast for a removal that undid itself.
 *
 * Returns the orphaned auth id instead of throwing. By the time this runs the
 * Prisma row is already gone and cannot be restored, so failing the request
 * would report "delete failed" for a deletion that mostly succeeded. The caller
 * surfaces the id for ops.
 */
export async function deleteSupabaseAuthUser(
  supabaseId: string | null
): Promise<{ orphanedAuthUser: string | null }> {
  if (!supabaseId) return { orphanedAuthUser: null };
  try {
    const { supabaseAdmin } = await import("@/lib/supabase/server");
    const { error } = await supabaseAdmin.auth.admin.deleteUser(supabaseId);
    if (error) throw error;
    return { orphanedAuthUser: null };
  } catch (err) {
    console.error(
      `[accountDeletion] ORPHANED SUPABASE AUTH USER ${supabaseId} — the ` +
        `Prisma row is deleted but auth.admin.deleteUser failed. That login ` +
        `can still re-provision a fresh account:`,
      err
    );
    return { orphanedAuthUser: supabaseId };
  }
}
