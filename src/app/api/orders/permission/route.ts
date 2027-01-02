// POST /api/orders/permission   may the caller's orders fill by themselves, and
//                               what is there for their browser to sign for that?
//
//   { do: "ask", rules, keys? }       → { permission }   what is there to sign now?
//   { do: "on", rules, askedAt? }     → { permission }   they agree
//   { do: "off", askedAt? }           → { permission }   ... or no longer do
//   { do: "give", askId, signature }  → { given }        a list, signed by them
//
// The words are permit/types.ts' (src/lib/orders), and every rule about them is
// permit/service.ts'. NOTHING IS TRADED HERE, and nothing here can widen what may
// be: a list is written by its owner's browser alone, and one that it has not
// signed is not taken where the wallet's key is kept.
//
// Where orders do not fill by themselves (their switch is off, their tables are not
// there, or the key is not set up) this says "none", and asks nothing of anybody.
// "off" is taken all the same.

import { getPermitService } from "@/lib/orders/server/runtime";
import type { PermitAnswer } from "@/lib/orders/permit/types";
import { answer, orderRoute } from "../_lib";
import { UNREADABLE, readPermitRequest } from "../_shape";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Privy are asked several things in turn before this answers, and each has a time
// limit of its own; the platform's must not come first.
export const maxDuration = 60;

const NONE: PermitAnswer = { state: "none", wallets: [], sign: [], remove: [], later: false };

export function POST(req: Request) {
  return orderRoute(req, { name: "permission", action: "permission", body: true }, async ({ account, body }) => {
    const asked = readPermitRequest(body);
    if (!asked) return { ok: false, refusal: UNREADABLE };
    const permits = getPermitService();
    if (asked.do === "give") return answer({ given: permits ? await permits.give(account, asked.askId, asked.signature) : "ask-again" });
    if (!permits) return answer({ permission: NONE });
    if (asked.do === "off") return answer({ permission: await permits.off(account, asked.askedAt) });
    if (asked.do === "on") return answer({ permission: await permits.on(account, asked.rules, asked.askedAt) });
    return answer({ permission: await permits.ask(account, asked.rules, asked.keys) });
  });
}
