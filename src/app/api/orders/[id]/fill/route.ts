// POST /api/orders/[id]/fill   the owner slid on a ready order: begin its fill.
//                              → { claimId, plan, claimExpiresAt, order }
//
// NOTHING IS TRADED HERE, AND NOTHING HERE CAN TRADE. The answer is a plan
// (side, size, slippage) that the owner's own browser hands to the same
// engine a market trade uses and that the owner's own wallet signs. This
// route holds no key and sends nothing to any chain. (An order that fills by
// itself is the watcher's: ../../cron/sweep/route.ts.)
//
// The service reads the price again before it answers: the level must be
// reached NOW on the server's own reading, or the order goes back to waiting
// and no plan is given. ONE slide at a time: a second tab, a second device or
// a double tap is told a fill is in progress. `claimId` is what the report
// (./report/route.ts) must carry back; after `claimExpiresAt` the server
// stops waiting for that report and looks for the trade itself.
//
// Refused by name while placing is switched off, and when the price cannot
// be read.
//
// Body: { claimId?, wallet? }. `claimId` is the browser's own random token for
// this slide. Sent again with the same token (its first answer was lost on the
// way back), the request is answered with the same claim and plan: the order is
// never left held by a slide nobody can report on, and never slid twice.
// `wallet` is the address that will sign: a slide from one that is not on the
// account is refused, because its trade could not be known for this order's.

import { answer, orderRoute } from "../../_lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// A price is read and a trade may be looked for before this answers, and each
// has a time limit of its own; the platform's must not come first.
export const maxDuration = 60;

export function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return orderRoute(req, { name: "fill", action: "fill", params: ctx.params, body: true }, async ({ account, service, id, body }) => {
    const out = await service.beginFill(account, id, body);
    if (!out.ok) return out;
    const { claimId, plan, claimExpiresAt, order } = out.value;
    return answer({ claimId, plan, claimExpiresAt, order });
  });
}
