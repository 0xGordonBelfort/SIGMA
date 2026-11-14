// Request a change of the email address linked to the current account.
//
// ── THE CHANGE IS NOT APPLIED HERE ──
// This used to flip the address immediately through the admin API
// (`email_confirm: true`) with no confirmation and no notice to the old
// address — so anyone holding a session (stolen cookie, unlocked device)
// could swap the email, request a magic link to it, and own the account for
// good, and anyone could squat an address they don't control.
//
// Now it goes through Supabase's own email-change flow on the USER's session:
// `auth.updateUser({ email })` parks the new address as pending and mails a
// confirmation link (to both the old and the new address when the project's
// "Secure email change" setting is on — Supabase's default). Nothing moves
// until the link is followed. Prisma is never written here: getCurrentUser()
// re-syncs User.email from the Supabase credential on the next request after
// confirmation, so the two stores cannot drift.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { FOUNDER_EMAIL, GRIND_DASHBOARD_EMAIL } from "@/lib/admin";
import { createClient } from "@/lib/supabase/server";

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
  // and the founder badge both match User.email against FOUNDER_EMAIL. Even
  // behind a confirmation link, moving an account onto a principal address
  // would hand it founder identity wherever the DB is read directly
  // (badges.ts, getFounderUser). Claiming it has to go through ops.
  // Every email-keyed principal, not only the founder: GRIND_DASHBOARD_EMAIL
  // grants the grind dashboard by address (src/lib/admin.ts).
  if (
    (FOUNDER_EMAIL && next === FOUNDER_EMAIL) ||
    next === GRIND_DASHBOARD_EMAIL.toLowerCase()
  ) {
    return NextResponse.json({ error: "EMAIL_NOT_ALLOWED" }, { status: 403 });
  }

  // Unreachable in practice — getCurrentUser resolves rows BY supabaseId — but
  // the column is nullable and the email change needs an auth user.
  if (!me.supabaseId) {
    return NextResponse.json({ error: "NO_AUTH_USER" }, { status: 409 });
  }

  const origin = new URL(req.url).origin;
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.updateUser(
      { email: next },
      { emailRedirectTo: `${origin}/auth/callback?next=/settings&flow=email_change` }
    );
    if (error) throw error;
  } catch (err) {
    console.error("[me/email] supabase email change request failed:", err);
    // Supabase rejects an address already registered to another auth user —
    // same user-facing condition as the Prisma uniqueness check above.
    if ((err as { code?: string }).code === "email_exists") {
      return NextResponse.json({ error: "EMAIL_IN_USE" }, { status: 409 });
    }
    if ((err as { status?: number }).status === 429) {
      return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
    }
    return NextResponse.json({ error: "AUTH_UPDATE_FAILED" }, { status: 502 });
  }

  // The current address stays in force until the confirmation link is used.
  return NextResponse.json({ ok: true, pending: true, email: me.email, pendingEmail: next });
}
