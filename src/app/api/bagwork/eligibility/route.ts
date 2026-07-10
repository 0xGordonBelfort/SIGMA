import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { canPostBounty } from "@/lib/bagwork/entitlement";

export const dynamic = "force-dynamic";

// GET /api/bagwork/eligibility — can the current viewer post a bounty?
// Lets the UI show "Post a bounty" vs "Subscribe to post" without leaking the
// Prisma logic client-side (canPostBounty stays the single source of truth).
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, reason: "UNAUTHENTICATED" });
  const gate = await canPostBounty(user.id);
  return NextResponse.json(gate);
}
