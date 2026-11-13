// PATCH = freeze/unfreeze toggle.
// DELETE = permanent removal (cascades through posts, follows, etc).
//
// Both are gated to admins. Two extra invariants:
//   - The founder cannot freeze or delete themselves (prevents lockout).
//   - The acting admin cannot freeze themselves either.
//
// Admin-on-admin freeze/delete is FOUNDER-ONLY: any admin row could otherwise
// lock out or destroy every other admin (a promoted moderator, or one
// compromised admin session, taking the rest of the team with it).
//
// DELETE additionally runs the SAME preconditions as self-serve deletion —
// balance, withdrawal history, in-flight Vault scan, live Stripe billing — from
// src/lib/accountDeletion.ts. It previously ran none of them.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin, FOUNDER_EMAIL, isAdminUser } from "@/lib/admin";
import {
  accountDeletionBlocker,
  cancelLiveStripeBilling,
  setLiveStripeBillingPaused,
  deleteSupabaseAuthUser,
  deleteUserWithRestrictRelations,
} from "@/lib/accountDeletion";

function isFounder(u: { email: string }): boolean {
  return !!FOUNDER_EMAIL && u.email.toLowerCase() === FOUNDER_EMAIL;
}

const PatchSchema = z.object({
  action: z.enum(["freeze", "unfreeze"]),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const { id } = await params;
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }
  // Self-protection
  if (target.id === admin.id) {
    return NextResponse.json(
      { error: "CANNOT_TARGET_SELF" },
      { status: 400 }
    );
  }
  // Founder is permanently un-freezable / un-deletable.
  if (target.email.toLowerCase() === FOUNDER_EMAIL) {
    return NextResponse.json(
      { error: "CANNOT_TARGET_FOUNDER" },
      { status: 400 }
    );
  }
  if (isAdminUser(target) && !isFounder(admin)) {
    return NextResponse.json(
      {
        error: "CANNOT_TARGET_ADMIN",
        detail: "Only the founder can freeze or delete another admin.",
      },
      { status: 403 }
    );
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let action: z.infer<typeof PatchSchema>["action"];
  try {
    ({ action } = PatchSchema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const updated = await prisma.user.update({
    where: { id },
    data:
      action === "freeze"
        ? { frozenAt: new Date(), frozenById: admin.id }
        : { frozenAt: null, frozenById: null },
  });

  // A frozen user can no longer reach any cancel control (getCurrentUser
  // returns null, so the cancel route 401s), so their Stripe billing is
  // paused for the length of the freeze and resumed on unfreeze. A Stripe
  // failure does NOT undo the freeze — access control comes first — but it
  // is reported so the operator can retry.
  let billingError: string | null = null;
  try {
    await setLiveStripeBillingPaused(id, action === "freeze");
  } catch (err) {
    console.error(`[admin/users] Stripe pause/resume failed for ${id}:`, err);
    billingError =
      action === "freeze"
        ? "Frozen, but their Stripe billing could not be paused. Retry the freeze, or pause it in Stripe."
        : "Unfrozen, but their Stripe billing could not be resumed. Retry, or resume it in Stripe.";
  }

  return NextResponse.json({
    ok: true,
    frozen: !!updated.frozenAt,
    ...(billingError ? { billingError } : {}),
  });
}

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const { id } = await params;
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }
  if (target.id === admin.id) {
    return NextResponse.json(
      { error: "CANNOT_TARGET_SELF" },
      { status: 400 }
    );
  }
  if (target.email.toLowerCase() === FOUNDER_EMAIL) {
    return NextResponse.json(
      { error: "CANNOT_TARGET_FOUNDER" },
      { status: 400 }
    );
  }
  if (isAdminUser(target) && !isFounder(admin)) {
    return NextResponse.json(
      {
        error: "CANNOT_TARGET_ADMIN",
        detail: "Only the founder can freeze or delete another admin.",
      },
      { status: 403 }
    );
  }

  // ── THE SAME PRECONDITIONS AS SELF-SERVE DELETION ──
  // This was a bare prisma.user.delete(). Being an admin does not change what
  // destroying a funded row does to the ledger: the wallet rows cascade, the
  // LedgerAccount legs do not (ownerId has no FK), and the custody reconciler
  // then reports a CRITICAL SHORTFALL on every pass forever. That does NOT
  // halt withdrawals — checkCustody is deliberately outside solvencyBlock, so
  // the exits stay open and the one alarm that means theft is pinned red for a
  // benign cause, which is worse than a refusal, not safer. See
  // src/lib/accountDeletion.ts for the full list and why none of it is
  // ceremony. An admin who needs the account gone settles the balance first.
  const blocked = await accountDeletionBlocker(id);
  if (blocked) {
    return NextResponse.json(
      { error: blocked.error, detail: blocked.detail },
      { status: blocked.status }
    );
  }

  // Stop live billing BEFORE the row goes, and fail closed if we cannot: a
  // deleted user with a live Stripe subscription is billed with no DB record
  // and no cancellation path.
  try {
    await cancelLiveStripeBilling(id);
  } catch (err) {
    console.error(`[admin/users] Stripe cancel failed for ${id}:`, err);
    return NextResponse.json(
      {
        error: "STRIPE_CANCEL_FAILED",
        detail:
          "Could not cancel this account's live Stripe billing, so nothing " +
          "was deleted. Try again once Stripe is reachable.",
      },
      { status: 502 }
    );
  }

  // Cascades on Post / Like / Repost / Bookmark / Follow / etc are set up at
  // the schema level. The prediction relations are onDelete: Restrict, and are
  // NOT cleared for you: bets, and markets anyone has wagered on, are refused
  // up front by accountDeletionBlocker above (HAS_PREDICTION_HISTORY), because
  // clearing them used to delete OTHER users' bets and the markets those bets
  // settle against. Only a market nobody bet on is removed in the transaction.
  // Capture the auth id BEFORE the row goes — it is only on the User row.
  const supabaseId = target.supabaseId ?? null;
  try {
    await deleteUserWithRestrictRelations(id);
  } catch (err) {
    console.error(`[admin/users] delete failed for ${id}:`, err);
    return NextResponse.json(
      {
        error: "DELETE_FAILED",
        detail:
          "The database refused the delete. Nothing was removed; the server " +
          "log has the constraint that blocked it.",
      },
      { status: 500 }
    );
  }
  // ── AND THE CREDENTIAL, OR THE DELETE UNDOES ITSELF ──
  // getCurrentUser re-provisions a User row for any valid Supabase session it
  // does not recognise, so leaving the auth user alive means the target's next
  // page load mints a fresh, unfrozen account on the same login. The H6 pass
  // harmonized this route onto the shared PRECONDITIONS but stopped short of
  // the teardown the self-serve route has always done.
  const { orphanedAuthUser } = await deleteSupabaseAuthUser(supabaseId);
  return NextResponse.json({
    ok: true,
    ...(orphanedAuthUser ? { orphanedAuthUser } : {}),
  });
}
