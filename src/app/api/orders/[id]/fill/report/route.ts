// POST /api/orders/[id]/fill/report   what became of the slide.
//      { claimId, outcome: "sent" | "nothing-sent", txId?, detail? }
//      → { order }
//
// WHAT THE BROWSER SAYS HERE IS A CLAIM, NEVER THE PROOF. "sent" with a
// transaction id is kept so that the proof can be looked for; the order is
// filled only when the server finds the trade itself, and "nothing-sent" is
// believed only after one look for a trade that landed anyway. So the order
// that comes back may still be filling: the watcher goes on looking.
//
// Not stopped by either switch: a slide that was already made must be able
// to say what happened to it, whatever was paused in between.
//
// It has a limit of its own (ORDER_LIMITS.report), roomier than the slide's.
// A report follows a slide that was already let through, and it carries the
// one thing that lets the trade be found, so it must never be the request
// that is turned away because the slides before it used up the minute.

import { answer, orderRoute } from "../../../_lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// A price is read and a trade may be looked for before this answers, and each
// has a time limit of its own; the platform's must not come first.
export const maxDuration = 60;

export function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return orderRoute(
    req,
    { name: "fill/report", action: "report", params: ctx.params, body: true },
    async ({ account, service, id, body }) => {
      const out = await service.reportFill(account, id, body);
      return out.ok ? answer({ order: out.value }) : out;
    }
  );
}
