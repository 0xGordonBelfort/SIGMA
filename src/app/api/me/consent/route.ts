// POST /api/me/consent — record the consent on the signed-in account.
//
// Body: { via: "signin" | "gate", equities?: true }
//   signin  the sheet on the front screen, agreed before an email-code
//           sign-in (OAuth sign-ins are recorded by /auth/callback instead)
//   gate    the one-time /consent page, for accounts that predate it
//   equities  the sheet's optional third row was ticked: the authorization to
//           link Robinhood equities is recorded in the same write
//           (src/lib/equities/robinhoodLink.ts). Anything but true is "not
//           ticked", which writes nothing for it. It is believed only on a
//           request that proves it comes from this app's own pages (same
//           origin, Content-Type application/json: both callers send
//           exactly that). Any other request records the consent as it
//           always has, and nothing for the row. Nor does any request while
//           the link is switched off (src/lib/equities/linkSwitch.ts).
// Writes app_metadata through the service role (recordConsent), so the record
// can't be written or edited from the browser. Answers 204. The sheet's
// cookies are not touched here: the code step has already used up its own
// agreement, and another tab's may still be in use (consentCookie.ts).
import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { recordConsent } from "@/lib/consent";
import { type ConsentRecord } from "@/lib/consent-shared";
import { equitiesLinkOn } from "@/lib/equities/linkSwitch";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { isJsonRequest, isSameOrigin } from "@/lib/sameOriginRequest";

export const dynamic = "force-dynamic";

const VIAS: ReadonlyArray<ConsentRecord["via"]> = ["signin", "gate"];

export async function POST(req: Request) {
  const authUser = await getAuthUser();
  if (!authUser) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let via: ConsentRecord["via"];
  let equities = false;
  try {
    const body: unknown = await req.json();
    const fields =
      body && typeof body === "object" ? (body as { via?: unknown; equities?: unknown }) : {};
    const v = fields.via;
    if (typeof v !== "string" || !VIAS.includes(v as ConsentRecord["via"])) {
      throw new Error("bad via");
    }
    via = v as ConsentRecord["via"];
    // The third row's tick, only from this app's own pages. The consent
    // above is recorded either way, exactly as before the row existed.
    equities =
      equitiesLinkOn() && fields.equities === true && isSameOrigin(req) && isJsonRequest(req);
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Far above any real use (once per sign-in); bounds a runaway client.
  const gate = await rateLimit(`consent:${authUser.id}`, { max: 10, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  try {
    await recordConsent(authUser.id, via, { equities });
  } catch (err) {
    console.error("[consent] could not record", err);
    return NextResponse.json({ error: "CONSENT_NOT_SAVED" }, { status: 503 });
  }

  return new NextResponse(null, { status: 204 });
}
