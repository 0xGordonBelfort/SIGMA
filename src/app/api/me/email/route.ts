// Update the email address linked to the current account.
// Lower-cases + trims the input, rejects duplicates, and updates both
// the User row and the linked Supabase auth user so the next sign-in
// works against the new address. Returns the updated email on success.
//
// In production this should also kick off an email-confirmation flow
// against the new address before flipping the value — left as a follow-
// up; for now we trust the user. That missing step is exactly why the
// FOUNDER_EMAIL guard below exists.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { FOUNDER_EMAIL } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/server";

const Schema = z.object({
  email: z.string().email().max(254),
});

export async function PATCH(req: Request) {
  const me = await getCurrentUser();
  if (!me) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const next = body.email.trim().toLowerCase();
  if (next === me.email.toLowerCase()) {
    return NextResponse.json({ ok: true, email: me.email });
  }

  // Reject if another user already has this address.
  const taken = await prisma.user.findUnique({
    where: { email: next },
    select: { id: true },
  });
  if (taken && taken.id !== me.id) {
    return NextResponse.json(
      { error: "EMAIL_IN_USE" },
      { status: 409 }
    );
  }

  // Email is an authorization principal, not just contact info: isAdminUser()
  // and the founder badge both match User.email against FOUNDER_EMAIL. With no
  // confirmation step on this route, anyone could otherwise type the founder
  // address and inherit founder identity wherever the DB is read directly
  // (badges.ts, getFounderUser). Claiming it has to go through ops.
  if (FOUNDER_EMAIL && next === FOUNDER_EMAIL) {
    return NextResponse.json({ error: "EMAIL_NOT_ALLOWED" }, { status: 403 });
  }

  // Unreachable in practice — getCurrentUser resolves rows BY supabaseId — but
  // the column is nullable and the credential update below needs a target.
  const supabaseId = me.supabaseId;
  if (!supabaseId) {
    return NextResponse.json({ error: "NO_AUTH_USER" }, { status: 409 });
  }

  const updated = await prisma.user.update({
    where: { id: me.id },
    data: { email: next },
    select: { email: true },
  });

  // Supabase owns the actual sign-in credential, and getCurrentUser() re-syncs
  // User.email FROM it on every authenticated request (src/lib/auth.ts). So a
  // Prisma-only write appears to succeed and is silently reverted on the very
  // next request — both stores have to move.
  //
  // Prisma first, then revert on failure, is deliberate. The revert restores the
  // address Supabase still holds, which is exactly what the drift-sync would
  // write, so even a failed revert self-heals. The opposite order can strand
  // Supabase ahead of a Prisma address a racing account has taken, and then the
  // drift-sync 500s on the email unique constraint on every request forever.
  try {
    const { error } = await supabaseAdmin.auth.admin.updateUserById(
      supabaseId,
      // email_confirm flips the credential immediately instead of parking it in
      // Supabase's pending-change state — which getCurrentUser reads as drift
      // and reverts. Drop it once a real confirmation flow lands.
      { email: next, email_confirm: true }
    );
    if (error) throw error;
  } catch (err) {
    console.error("[me/email] supabase auth email update failed:", err);
    try {
      await prisma.user.update({
        where: { id: me.id },
        data: { email: me.email },
      });
    } catch (revertErr) {
      console.error("[me/email] revert after failed auth update:", revertErr);
    }
    // Supabase rejects an address already registered to another auth user —
    // same user-facing condition as the Prisma uniqueness check above, so it
    // gets the same 409 the client already knows how to explain.
    if ((err as { code?: string }).code === "email_exists") {
      return NextResponse.json({ error: "EMAIL_IN_USE" }, { status: 409 });
    }
    return NextResponse.json({ error: "AUTH_UPDATE_FAILED" }, { status: 502 });
  }

  return NextResponse.json({ ok: true, email: updated.email });
}
