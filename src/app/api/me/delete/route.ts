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
//       onDelete: Restrict. Those are NOT removed here: step (0)'s
//       blocker refuses the whole deletion when the account holds bets
//       or created a market anyone wagered on. This used to clear them,
//       and the clause that did it — `{ market: { createdById } }` —
//       deleted every OTHER user's bets on those markets along with the
//       markets their claims settle against. Only a market with no bets
//       at all is removed in the transaction.
//   (c) Delete the Supabase auth user. If this fails after (b), the
//       Prisma row is already gone and can't be restored — log loudly
//       and still return ok, surfacing the orphaned auth id for ops.
//       A lingering auth user would let getCurrentUser lazily
//       re-provision a fresh empty row on the next authed request,
//       which is why the client must sign out immediately either way.
//   (d) Response tells the client to sign out and hard-navigate home.
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  accountDeletionBlocker,
  embeddedWalletFundsBlock,
  cancelLiveStripeBilling,
  deleteUserWithRestrictRelations,
} from "@/lib/accountDeletion";

const BodySchema = z.object({
  // Must equal the current username — typed confirmation gate.
  confirm: z.string().min(1),
  // Explicit "I accept losing what is left in my Sigma Wallet" — see
  // embeddedWalletFundsBlock. Absent/false ⇒ a non-empty wallet refuses.
  acknowledgeWalletFunds: z.boolean().optional(),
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

  // ── PRECONDITIONS, SHARED WITH THE ADMIN DELETE PATH ──
  // These used to live inline here and nowhere else, which is exactly how
  // /api/admin/users/[id] DELETE ended up performing the same destruction with
  // none of them. src/lib/accountDeletion.ts holds the full reasoning for each:
  // an in-flight Vault scan orphans a reserved cNFT; a non-zero USD balance
  // permanently pins the custody reconciler to CRITICAL SHORTFALL (wallet rows
  // cascade, LedgerAccount legs do not) — which does NOT halt withdrawals,
  // because checkCustody is deliberately outside solvencyBlock, so the exits
  // stay open with the theft alarm stuck on for a benign cause; and withdrawal
  // history hits an ON DELETE RESTRICT that exists only in
  // prisma/sql/006-withdrawals.sql, invisible to Prisma.
  //
  // Checked BEFORE Stripe so billing is never destroyed for a deletion that
  // then refuses.
  const blocked =
    (await accountDeletionBlocker(user.id)) ??
    // The Sigma Wallet is reachable only through this auth user. Last, so a
    // hard blocker above is reported before asking for this acknowledgement.
    (await embeddedWalletFundsBlock(
      user.id,
      user.embeddedWalletAddress,
      parsed.data.acknowledgeWalletFunds === true
    ));
  if (blocked) {
    return NextResponse.json(
      { error: blocked.error, detail: blocked.detail },
      { status: blocked.status }
    );
  }

  // (a) Stop live Stripe billing first. Fail closed: if Stripe might still
  // bill this account, nothing gets deleted.
  try {
    await cancelLiveStripeBilling(user.id);
  } catch (err) {
    console.error("[me/delete] Stripe cancel failed:", err);
    return NextResponse.json(
      { error: "STRIPE_CANCEL_FAILED" },
      { status: 502 }
    );
  }

  // (b) Restrict-relation cleanup + user row, atomically.
  try {
    await deleteUserWithRestrictRelations(user.id);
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
