// POST /api/orders/back   what of the coin in the caller's wallets is to be made dollars
//                         again?
//
//   { do: "back", came }                  → { swap, open, later }
//   { do: "look", came }                  → the same, and never a swap. What is gone of it is
//                                           written down, while an order is being placed or
//                                           something is traded by hand
//   { do: "aside", chain, wallet, but? }  → { units }        what of it is for limit buys?
//
// `came`: what has come of the swaps that their page was asked for, each as { key, units }:
// so many units of the coin came in, or went. `swap`: one that it is to make now, or null.
// It is written down before the answer goes out, so their next page can find out what came
// of it, whichever device that is on. `open`: the ones of which nobody has said yet what
// came of them. `later`: there may be more in a while. Every rule about them is book.ts'
// (src/lib/orders). `but`: an order that is being paid for right now, whose own money is
// not counted.
//
// NOTHING IS TRADED HERE. The swap is the owner's own, made by their page (dollars.ts), and
// what they say of it moves no money. Like a cancel, it goes on whatever is switched off.

import { answer, orderRoute } from "../_lib";
import { UNREADABLE, readBackRequest } from "../_shape";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Every wallet with something in it is read from its chain.
export const maxDuration = 60;

export function POST(req: Request) {
  return orderRoute(req, { name: "back", action: "back", body: true }, async ({ account, service, body }) => {
    const asked = readBackRequest(body);
    if (!asked) return { ok: false, refusal: UNREADABLE };
    if (asked.do === "aside") return answer({ units: (await service.aside(account, asked.chain, asked.wallet, asked.but)).toString() });
    return answer({ ...(await service.back(account, asked.came, asked.do === "look")) });
  });
}
