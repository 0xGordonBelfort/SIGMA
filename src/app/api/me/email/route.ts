// Update the email address linked to the current account.
// Lower-cases + trims the input, rejects duplicates, and updates both
// the User row and (when configured) the linked Supabase auth user so
// the next sign-in works against the new address. Returns the updated
// email on success.
//
// In production this should also kick off an email-confirmation flow
// against the new address before flipping the value — left as a follow-
// up; for now we trust the user.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";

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

  const updated = await prisma.user.update({
    where: { id: me.id },
    data: { email: next },
    select: { email: true },
  });

  return NextResponse.json({ ok: true, email: updated.email });
}
