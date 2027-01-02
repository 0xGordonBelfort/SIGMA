// Spot orders: the steps every owner's route takes, written once and in one
// order, so that no route can leave one out or take them in another order.
// (The leading underscore keeps Next from routing this file.) A route says
// what it is and what it needs; `orderRoute` does the rest:
//
//   1. WHO IS ASKING. The session, and nothing else: no route reads an
//      account from a body, a query or a header. Nobody signed in is 401.
//      A request that would change something and that the browser says was
//      made by another site's page is 403, before it can use up the
//      account's own limits.
//   2. HOW OFTEN. The account's limit for this kind of call
//      (ORDER_LIMITS), counted per account.
//   3. IS THERE ANYTHING TO ASK. Until the orders table exists every route
//      answers "not available yet" (503), never a failure.
//   4. WHAT WAS SENT. An `[id]` that could not be an order's id is "no such
//      order" before any query is made with it. A body that is too long is
//      dropped part-read, and one that is not a JSON object is refused.
//   5. THE SERVICE (src/lib/orders/service.ts), which owns every rule about
//      orders. The routes hold none, touch no table and write no status.
//   6. A REFUSAL is its code, its sentence and its HTTP answer, as the
//      service gave them.
//   7. ANYTHING UNEXPECTED is one line in the log (the error's message only)
//      and a 500 that says nothing.
//
// What is NOT here, on purpose: the two switches. The service reads them
// where they apply (placing and the slide), so listing and cancelling work
// whatever is switched off, and a list says so through `system`.
//
// The watcher's job (cron/sweep/route.ts) takes none of these steps: it has
// the cron's own auth and no owner's session.

import "server-only";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { ORDER_LIMITS } from "@/lib/orders/constants";
import { refusal } from "@/lib/orders/copy";
import { ordersReady } from "@/lib/orders/server/ready";
import { getOrderService } from "@/lib/orders/server/runtime";
import type { OrderService } from "@/lib/orders/service";
import type { OrderRefusal } from "@/lib/orders/types";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  NO_STORE,
  errorLine,
  fromAnotherSite,
  isOrderId,
  parseJsonObject,
  readBodyText,
  refusalBody,
  type JsonObject,
} from "./_shape";

export type OrderAction = keyof typeof ORDER_LIMITS;

export interface OrderRouteSpec {
  /** The route's name in its log line: `[orders/<name>]`. */
  name: string;
  /** Which limit the call is held to. */
  action: OrderAction;
  /** A count of its own under that limit, where two kinds of call must not
   *  be able to use up each other's. Left out, the count is the action's. */
  bucket?: string;
  /** The route reads a JSON object from its body. */
  body?: boolean;
  /** The route sits under `[id]`: its context's params. */
  params?: Promise<{ id: string }>;
}

/** What a route's own code is handed. `body` and `id` exist only for a route
 *  that declared them, so one that forgot to cannot read either. */
export type OrderCall<S extends OrderRouteSpec> = {
  /** The signed-in account's id, from the session. */
  account: string;
  service: OrderService;
} & (S extends { body: true } ? { body: JsonObject } : unknown) &
  (S extends { params: Promise<{ id: string }> } ? { id: string } : unknown);

/** What a route's own code hands back: an answer, or the service's refusal
 *  exactly as it came. */
export type OrderAnswer = { ok: true; body: JsonObject; status?: number } | { ok: false; refusal: OrderRefusal };

export function answer(body: JsonObject, status?: number): OrderAnswer {
  return { ok: true, body, status };
}

/** Never kept by a cache or a proxy: every answer here is one account's. */
function json(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** The app's own 429, held to the same rule. */
function neverKept(res: Response): Response {
  for (const [name, value] of Object.entries(NO_STORE)) res.headers.set(name, value);
  return res;
}

function refused(r: OrderRefusal): NextResponse {
  return json(refusalBody(r), r.status);
}

/** requireUser's own way of saying that nobody is signed in (src/lib/auth.ts).
 *  Anything else it throws is the database not answering, which is not the
 *  caller being signed out and must not be answered as if it were. */
function signedOut(e: unknown): boolean {
  return e instanceof Error && e.message === "UNAUTHORIZED";
}

export async function orderRoute<const S extends OrderRouteSpec>(
  req: Request,
  spec: S,
  run: (call: OrderCall<S>) => Promise<OrderAnswer>
): Promise<Response> {
  try {
    // 1. Who is asking.
    let me: Awaited<ReturnType<typeof requireUser>>;
    try {
      me = await requireUser();
    } catch (e) {
      if (!signedOut(e)) throw e;
      return json({ error: "UNAUTHORIZED" }, 401);
    }
    if (req.method !== "GET" && req.method !== "HEAD" && fromAnotherSite(req.headers)) {
      return json({ error: "FORBIDDEN_ORIGIN" }, 403);
    }

    // 2. How often.
    const gate = await rateLimit(`orders:${spec.bucket ?? spec.action}:${me.id}`, ORDER_LIMITS[spec.action]);
    if (!gate.ok) return neverKept(rateLimited(gate.retryAfterMs));

    // 3. Is there anything to ask.
    if (!(await ordersReady())) return refused(refusal("ORDERS_NOT_READY"));

    // 4. What was sent.
    let id: string | undefined;
    if (spec.params) {
      const raw = (await spec.params).id;
      if (!isOrderId(raw)) return refused(refusal("NOT_FOUND"));
      id = raw;
    }
    let body: JsonObject | undefined;
    if (spec.body) {
      const read = parseJsonObject(await readBodyText(req));
      if (!read) return refused(refusal("INVALID_BODY"));
      body = read;
    }

    // 5 and 6. The service, and its answer or its refusal.
    const call = { account: me.id, service: getOrderService(), id, body } as unknown as OrderCall<S>;
    const out = await run(call);
    return out.ok ? json(out.body, out.status ?? 200) : refused(out.refusal);
  } catch (e) {
    // 7.
    console.error(`[orders/${spec.name}]`, errorLine(e));
    return json({ error: "INTERNAL" }, 500);
  }
}
