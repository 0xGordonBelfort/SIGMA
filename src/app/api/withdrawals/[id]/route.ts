import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { answerFor, broughtUpToDate } from "@/lib/execution/ownCashOuts";

// POST /api/withdrawals/[id] — what became of my cash-out?
//
// It looks at the chain and books what that shows, so the cash-out is settled, or its
// dollars given back, by the request that asks and not by whenever a job comes round. That
// makes it a write, so it is no GET.

/** A look that takes longer than the answer runs on behind it. */
export const maxDuration = 60;

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const w = await prisma.withdrawal.findUnique({ where: { id } });
  // Same answer for "does not exist" and "not yours" — never confirm the existence of
  // another user's withdrawal.
  if (!w || w.userId !== user.id) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  return NextResponse.json(answerFor(await broughtUpToDate(w)));
}
