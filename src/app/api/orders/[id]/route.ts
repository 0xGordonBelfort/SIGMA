// GET    /api/orders/[id]          one of the caller's own orders → { order }
// DELETE /api/orders/[id]          cancel it                      → { order }
//                                  (`?askedAt=` its owner's tap, in
//                                  milliseconds by the server's clock)
// DELETE /api/orders/[id]?held=1   put a limit buy that HAS FILLED away:
//                                  its own take profit and stop end with it
//                                  → { order }
//
// AN ORDER THAT IS SOMEONE ELSE'S IS "NO SUCH ORDER": the same 404, in the
// same words, as an id that does not exist and one that could not be an id.
// No answer here says that an order exists unless it is the caller's.
//
// CANCELLING IS NEVER SWITCHED OFF. It reads no switch, and for an order that
// nobody has slid on it is one guarded write, so an owner can take one down
// while everything else is paused or unreachable. What it can meet on the way:
//   - the watcher making the order ready, or setting it back to waiting: the
//     cancel still lands, from either;
//   - a slide whose trade nobody has seen: that trade is looked for first, for
//     an order that has bought must not say that it was cancelled. Found, the
//     answer is 409 ALREADY_FILLED. Where it will be known within minutes, 409
//     BUSY, and the order stands. Where the chain cannot be read, the cancel
//     goes through;
//   - the owner's own slide in another tab or on another device: whichever
//     write lands first wins. If the slide did, the answer is 409
//     FILL_IN_PROGRESS and the order is NOT cancelled (its trade may already
//     be on its way); if the cancel did, the slide is refused and no trade is
//     prepared;
//   - the order ending first: already cancelled (by the owner, or because its
//     partner filled) is the answer that was wanted, 200 with the order as it
//     is; changed for another that stands in its place, which the owner has
//     asked for before this, is 409 CHANGED_SINCE, and that one is left alone;
//     filled is 409 ALREADY_FILLED; expired or failed is 409 CLOSED.
//
// PUTTING A BUY AWAY IS ASKED FOR BY NAME (`held=1`), and never what a plain
// cancel turns into. An owner who cancels a buy that waits, and that filled a
// moment before, is told that it filled: their stop on what was just bought is
// not taken down by a tap that was meant for something else. An order that is
// not such a buy is 409 NOT_HELD, and is not touched. `held` with anything but
// 1 in it is 400, and does nothing: it must not pass for a plain cancel.
// Putting away reads no switch, no price and no chain.

import { answer, orderRoute } from "../_lib";
import { UNREADABLE, readFlag, readTime } from "../_shape";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// A cancel may read a price and look for a trade before it answers.
export const maxDuration = 60;

type Context = { params: Promise<{ id: string }> };

export function GET(req: Request, ctx: Context) {
  // A read: it shares the list's limit and its count.
  return orderRoute(req, { name: "get", action: "list", params: ctx.params }, async ({ account, service, id }) => {
    const out = await service.get(account, id);
    return out.ok ? answer({ order: out.value }) : out;
  });
}

export function DELETE(req: Request, ctx: Context) {
  return orderRoute(req, { name: "cancel", action: "cancel", params: ctx.params }, async ({ account, service, id }) => {
    const query = new URL(req.url).searchParams;
    const held = readFlag(query, "held");
    if (held === null) return { ok: false, refusal: UNREADABLE };
    // (Never refused over its time: one that cannot be read is now.)
    const out = held ? await service.putAway(account, id) : await service.cancel(account, id, readTime(query, "askedAt"));
    return out.ok ? answer({ order: out.value }) : out;
  });
}
