// Resolves the current user's referral payout wallet for DEX swaps — the
// VOLUME side of the referral program (0.15% up to $15M market cap; see
// src/lib/referralProgram.ts for the ceiling semantics).
//
// A valid ?ref=<code> link wins; otherwise the user's signup referrer; else
// null (the on-chain swap folds the referral slice to House). The client
// (useReferrerWallet) cannot resolve this itself — code→wallet needs Prisma.
//
// THIS ENDPOINT IS THE VOLUME-SIDE GATE. resolveReferrerWallet drops any
// candidate who does not hold the $18 Matrix subscription or a $9 Delta
// badge seat, so an unentitled referrer gets no address here and therefore
// no lamports on-chain. The gate is server-side by construction: the client
// only ever learns an address the server chose to name, and the swap program
// never trusts a client-supplied referrer.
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
