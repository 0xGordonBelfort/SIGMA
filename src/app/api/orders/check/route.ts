// POST /api/orders/check   { chain, address }
//                          look at the caller's own orders on one asset now.
//                          → { orders, system }
//
// A page that is open on an asset asks this, so that its owner sees an order
// become ready within seconds instead of at the watcher's next look. It is
// the watcher's own look, with the watcher's own rules (a fresh price, two
// sightings), over this account's live orders on this asset and no one
// else's.
//
// While the watcher is switched off it judges nothing and reads no price: a
// page must not be a way round a pause. It still settles a slide already
// made. `system` says which of the two happened. A price that cannot be read
// is not an error here: the orders come back as they are, and each carries
// when it was last judged against a fresh price.

import { refusal } from "@/lib/orders/copy";
import { systemNow } from "@/lib/orders/server/alive";
import { answer, orderRoute } from "../_lib";
import { readCheckAsset } from "../_shape";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// A price is read and a trade may be looked for before this answers, and each
// has a time limit of its own; the platform's must not come first.
export const maxDuration = 60;

export function POST(req: Request) {
  return orderRoute(req, { name: "check", action: "check", body: true }, async ({ account, service, body }) => {
    const asset = readCheckAsset(body);
    if (!asset) return { ok: false, refusal: refusal("INVALID_ASSET") };
    const out = await service.check(account, asset);
    if (!out.ok) return out;
    return answer({ orders: out.value, system: await systemNow(service) });
  });
}
