// GET  /api/orders   the caller's own orders, newest first.
//                    `?chain=&address=` for one asset's, `?live=1` for the
//                    ones that can still act.
//                    → { orders, system, placeable? }
//                    `placeable` (with an asset): the kinds of order that can
//                    be placed on it right now.
// POST /api/orders   place an order: { asset: { chain, address }, kind,
//                    levelUsd, seenPriceUsd?, sizeUsd?, sizePct?, tpPct?,
//                    slPct?, wallet?, coin?, expiresAt?, replaces?, sentAt?,
//                    askedAt?, idempotencyKey }. `tpPct` and `slPct`: the take
//                    profit and the stop a limit buy carries. `wallet`: the
//                    account's own that the order is for, and a launch needs
//                    one: it is looked into, and an order it cannot pay for (or
//                    whose tokens it does not hold) is refused. `coin`: from a
//                    page that can swap its owner's dollars for a launch's coin,
//                    { came: [{ key, units }], left: [key] }: what has come of
//                    the swaps it was asked for, and the ones of which it cannot
//                    find that out yet. `replaces`: the id of the order this one
//                    takes the place of, which is how one is changed.
//                    `seenPriceUsd`: what the chart showed.
//                    `sentAt`: when this request was sent; one that comes in
//                    after its page stopped waiting is not carried out.
//                    `askedAt`: when its owner asked for it; what they have
//                    asked for since is the later word.
//                    → 201 { order, replayed, replacedId, system }
//                      200 when `replayed`: this key had already placed that
//                      order, and nothing new was written.
//                      A refusal over money, given to a page that said `coin`,
//                      also carries `swap`, the one that it is to make before it
//                      asks again; or `open`, the ones that it is to find out
//                      about first.
//
// Every step before the service is `orderRoute`'s (./_lib.ts): the session,
// the rate limit, the table, the body. Every rule about an order is the
// service's (src/lib/orders/service.ts).
//
// GET WORKS WHATEVER IS SWITCHED OFF, so an owner can always see what they
// have placed and take it down, and `system` says what the server will and
// will not do right now: whether orders can be placed and filled, whether
// they are being watched, and whether any fills with its owner away.
// POST is refused by name while orders are off or nothing is watching them,
// and when the server cannot read the asset's price itself: an order is only
// kept where it can be watched, and no order is judged by a price that a
// browser sent.

import { systemNow } from "@/lib/orders/server/alive";
import { answer, orderRoute } from "./_lib";
import { readListQuery } from "./_shape";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// A price is read before an order is placed, and that has a time limit of its
// own; the platform's must not come first.
export const maxDuration = 60;

export function GET(req: Request) {
  return orderRoute(req, { name: "list", action: "list" }, async ({ account, service }) => {
    const query = readListQuery(new URL(req.url).searchParams);
    if (!query.ok) return query;
    const out = await service.list(account, { asset: query.asset, liveOnly: query.liveOnly });
    if (!out.ok) return out;
    // For one asset: which kinds of order can be placed on it at all, so a
    // screen offers only what would be kept (none on a token no order can be
    // placed on; a limit buy only on a stock).
    const placeable = query.asset ? await service.placeable(account, query.asset) : undefined;
    return answer({ orders: out.value, system: await systemNow(service), ...(placeable ? { placeable } : {}) });
  });
}

export function POST(req: Request) {
  return orderRoute(req, { name: "place", action: "place", body: true }, async ({ account, service, body }) => {
    // An order is only kept where it can be watched, so the service is told
    // whether the watcher is really running. (A retry of an order that was
    // already placed is answered either way.)
    const system = await systemNow(service);
    const out = await service.place(account, body, { watched: system.watching });
    if (!out.ok) return out;
    const { order, replayed, replacedId } = out.value;
    return answer({ order, replayed, replacedId, system }, replayed ? 200 : 201);
  });
}
