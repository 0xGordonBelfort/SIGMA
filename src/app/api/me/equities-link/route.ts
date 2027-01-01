// POST /api/me/equities-link — Settings → Robinhood equities → Connect.
//
// The member asks to link their Robinhood account for stock trading. This
// answers the link's state (src/lib/equities/linkState.ts). Today that is
// one fixed answer, failed / UNAVAILABLE: this deployment has no Robinhood
// client, and no request is made to Robinhood here or anywhere else in the
// app. It records no authorization: the tap is the request itself, and the
// card shows no authorization sentence a record could claim. (The consent
// sheet's third row is the other way in, and is recorded with the
// agreement: src/lib/equities/robinhoodLink.ts.) The body carries nothing:
// {} is sent.
//
// While the link is switched off (src/lib/equities/linkSwitch.ts) there is no
// such route: 404 NOT_FOUND to everybody, before anything is read.
//
// In this order:
//   1. signed in and not frozen, else 401 UNAUTHENTICATED (getCurrentUser
//      answers null for both: src/lib/auth.ts);
//   2. same origin, else 403 FORBIDDEN_ORIGIN. The session is a cookie and
//      this app has no CSRF token, so another site must not be able to start
//      a link on a member's account (src/lib/sameOriginRequest.ts);
//   3. Content-Type application/json, else 400 BAD_REQUEST (no HTML form
//      can send that type);
//   4. at most 10 per account per 10 minutes, else 429 RATE_LIMITED with
//      retryAfterSeconds;
//   5. 200 { ok: true, state }.
// A link that cannot be made is not a refusal here. It is the state
// ("failed" with its reason), and the card says so after the tap. Anything
// unexpected is 500 SERVER_ERROR. Every answer is JSON (EquitiesLinkResponse)
// and never cached.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { startEquitiesLink } from "@/lib/equities/linkState";
import { equitiesLinkOn } from "@/lib/equities/linkSwitch";
import {
  type EquitiesLinkResponse,
  type EquitiesLinkRouteError,
} from "@/lib/equities/robinhoodLink";
import { rateLimit } from "@/lib/rateLimit";
import { isJsonRequest, isSameOrigin } from "@/lib/sameOriginRequest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CONNECT_LIMIT = { max: 10, windowMs: 600_000 };

function answer(
  body: EquitiesLinkResponse,
  status: number,
  headers?: Record<string, string>
): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function refused(error: EquitiesLinkRouteError, status: number): NextResponse {
  return answer({ ok: false, error }, status);
}

/** The error's name and code only: never its message. */
function errorTag(e: unknown): string {
  if (!(e instanceof Error)) return typeof e;
  const code = (e as { code?: unknown }).code;
  return typeof code === "string" ? `${e.name} (${code})` : e.name;
}

export async function POST(req: Request): Promise<NextResponse> {
  if (!equitiesLinkOn()) return refused("NOT_FOUND", 404);
  try {
    const user = await getCurrentUser();
    if (!user) return refused("UNAUTHENTICATED", 401);
    if (!isSameOrigin(req)) return refused("FORBIDDEN_ORIGIN", 403);
    if (!isJsonRequest(req)) return refused("BAD_REQUEST", 400);

    const limit = await rateLimit(`equities-link:${user.id}`, CONNECT_LIMIT);
    if (!limit.ok) {
      const retryAfterSeconds = Math.max(1, Math.ceil(limit.retryAfterMs / 1000));
      return answer({ ok: false, error: "RATE_LIMITED", retryAfterSeconds }, 429, {
        "Retry-After": String(retryAfterSeconds),
      });
    }

    return answer({ ok: true, state: startEquitiesLink() }, 200);
  } catch (e) {
    console.error("[me/equities-link] POST failed:", errorTag(e));
    return refused("SERVER_ERROR", 500);
  }
}
