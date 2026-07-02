// Validate a user-entered discount code WITHOUT consuming a redemption.
// Used by the org checkout UI to live-update the monthly cost preview
// when the creator pastes a code, before they actually click Pay.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { resolveOrgDiscountCode, isUserOrgWhitelisted } from "@/lib/org-billing";

const Schema = z.object({
  code: z.string().min(1).max(40),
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
  let code: string;
  try {
    ({ code } = Schema.parse(await req.json()));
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

  const resolved = await resolveOrgDiscountCode(code);
  if (!resolved) {
    return NextResponse.json({ error: "CODE_REQUIRED" }, { status: 400 });
  }
  if (!resolved.ok) {
    return NextResponse.json({ error: resolved.error }, { status: 400 });
  }
  return NextResponse.json({
    code: resolved.code,
    percentOff: resolved.percentOff,
  });
}
