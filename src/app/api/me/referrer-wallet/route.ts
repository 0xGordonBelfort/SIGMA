// Resolves the current user's referral payout wallet for DEX swaps.
// A valid ?ref=<code> link wins; otherwise the user's signup referrer; else
// null (the on-chain swap folds the referral slice to House). The client
// (useReferrerWallet) cannot resolve this itself — code→wallet needs Prisma.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { resolveReferrerWallet } from "@/lib/referral";

export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const refCode = new URL(req.url).searchParams.get("ref");
  const referrerWallet = await resolveReferrerWallet({
    userId: user.id,
    refCode,
  });
  return NextResponse.json({ referrerWallet });
}
