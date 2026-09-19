// Validate a user-entered discount code WITHOUT consuming a redemption.
// Used by the org checkout UI to live-update the monthly cost preview
// when the creator pastes a code, before they actually click Pay.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { isUserOrgWhitelisted } from "@/lib/org-billing";
import { resolveDiscountCode, computeDiscountCents } from "@/lib/discounts";

const Schema = z.object({
  code: z.string().min(1).max(40),
  // Optional preview basis — the gross monthly bill the UI is currently
  // showing, in cents ((99 + 9*seats) * 100). When supplied the response
  // carries the exact cents off, which is the ONLY way a FIXED code can be
  // previewed at all (its percentOff is 0). Capped so a nonsense subtotal
  // can't produce an absurd preview.
  subtotalCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { slug } = await params;
  const org = await prisma.organization.findUnique({ where: { slug } });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (org.ownerId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const whitelisted = await isUserOrgWhitelisted(user.id);
  if (whitelisted) {
    // Whitelist trumps everything — no point spending a discount.
    return NextResponse.json({
      whitelisted: true,
      message: "You're on the free-access whitelist.",
    });
  }

  // userId is passed so a per-user cap (maxPerUser) surfaces here, in the
  // preview, rather than only when the creator clicks Pay. Error vocabulary
  // is unchanged: whatever the resolver names is forwarded as a 400.
  const resolved = await resolveDiscountCode(body.code, { userId: user.id });
  if (!resolved) {
    return NextResponse.json({ error: "CODE_REQUIRED" }, { status: 400 });
  }
  if (!resolved.ok) {
    return NextResponse.json({ error: resolved.error }, { status: 400 });
  }

  // Preview only — no redemption is consumed, so these cents are indicative.
  // The charged amount is always recomputed server-side at checkout.
  const subtotalCents = body.subtotalCents ?? null;
  const discountCents =
    subtotalCents === null ? null : computeDiscountCents(resolved, subtotalCents);

  return NextResponse.json({
    code: resolved.code,
    kind: resolved.kind,
    // percentOff keeps its original key and meaning (0 for a FIXED code) so
    // the existing "{percentOff}% off" UI keeps rendering untouched.
    percentOff: resolved.percentOff,
    amountOffCents: resolved.amountOffCents,
    ...(subtotalCents !== null && discountCents !== null
      ? {
          subtotalCents,
          discountCents,
          totalCents: subtotalCents - discountCents,
        }
      : {}),
  });
}
