// POST /api/me/consent — record the consent on the signed-in account.
//
// Body: { via: "signin" | "gate" }
//   signin  the sheet on the front screen, agreed before an email-code
//           sign-in (OAuth sign-ins are recorded by /auth/callback instead)
//   gate    the one-time /consent page, for accounts that predate it
// Writes app_metadata through the service role (recordConsent), so the record
// can't be written or edited from the browser. Answers 204. The sheet's
// cookie is not touched here: the code step has already used up its own
// agreement, and another tab's may still be in use (consentCookie.ts).
import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { recordConsent } from "@/lib/consent";
import { type ConsentRecord } from "@/lib/consent-shared";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const VIAS: ReadonlyArray<ConsentRecord["via"]> = ["signin", "gate"];

export async function POST(req: Request) {
  const authUser = await getAuthUser();
  if (!authUser) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let via: ConsentRecord["via"];
  try {
    const body: unknown = await req.json();
    const v = body && typeof body === "object" ? (body as { via?: unknown }).via : undefined;
    if (typeof v !== "string" || !VIAS.includes(v as ConsentRecord["via"])) {
      throw new Error("bad via");
    }
    via = v as ConsentRecord["via"];
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Far above any real use (once per sign-in); bounds a runaway client.
  const gate = await rateLimit(`consent:${authUser.id}`, { max: 10, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  try {
    await recordConsent(authUser.id, via);
  } catch (err) {
    console.error("[consent] could not record", err);
    return NextResponse.json({ error: "CONSENT_NOT_SAVED" }, { status: 503 });
  }

  return new NextResponse(null, { status: 204 });
}
