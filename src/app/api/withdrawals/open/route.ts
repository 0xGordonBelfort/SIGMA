import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { catchUpOwn } from "@/lib/execution/ownCashOuts";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

// POST /api/withdrawals/open — what has become of my cash-outs that are still open?
//
// Asked by any page that shows a balance of which something is held (useLedgerBalance.ts).
// So a cash-out ends, and its dollars come back if they never left, also for somebody who
// has closed the page that it was slid on. Like /api/withdrawals/[id] it books what the chain
// shows, and so it is no GET.

/** A look that takes longer than the answer runs on behind it. */
export const maxDuration = 60;

/** Nobody's purchase waits for it, so it may ask as much as it takes to get on. (Base's public node has had enough after
 *  some thirty, for a second or two. What was found out by then is kept.) */
const QUESTIONS = 80;

export async function POST() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }
  // A page asks once a minute at the most, and somebody may have a few of them open.
  const gate = await rateLimit(`cash-outs:open:${user.id}`, { max: 30, windowMs: 5 * 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  return NextResponse.json({ ended: await catchUpOwn(user.id, 20_000, QUESTIONS) });
}
