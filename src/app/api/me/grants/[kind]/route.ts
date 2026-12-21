// POST /api/me/grants/[kind] — pays one of the two welcome grants to the
// signed-in account. Founder, 2026-12-20: +1,000 Diamond Points on signup and
// +1,000 for finishing the tour, new accounts only, once per account, never
// doubled (src/lib/grants.ts holds the amount and the rules).
//
// kind: "signup" (the award on /welcome, and the feed's silent retry) or
// "tour" (the tour's finish card). Anything else is a 404.
//
// { status: "paid" }        recorded by this call
// { status: "already" }     recorded before; a repeat changes nothing
// { status: "ineligible" }  the account predates the grants (GRANTS_FROM)
// { error }                 401 UNAUTHORIZED · 404 NOT_FOUND ·
//                           503 SESSION_UNAVAILABLE · 500 GRANT_FAILED
//
// The request carries nothing but the kind. Who is asking comes from the
// session; the amount and the once-per-account rule come from the server (one
// row per account and kind, with a fixed id), so calling it again, or from
// another page, can never pay twice.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { payGrant } from "@/lib/grants";
import type { GrantKind } from "@/lib/grant-ids";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "cache-control": "no-store" };

const KINDS: readonly GrantKind[] = ["signup", "tour"];
const isGrantKind = (v: string): v is GrantKind =>
  (KINDS as readonly string[]).includes(v);

const refuse = (status: number, error: string) =>
  NextResponse.json({ error }, { status, headers: NO_STORE });

/** What of a failure goes to the log: the error's class and, for a database
 *  error, its code. Never a row's values. */
function failureForLog(e: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: e instanceof Error ? e.name : typeof e,
  };
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string") out.code = code;
  return out;
}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ kind: string }> }
) {
  const { kind } = await params;
  if (!isGrantKind(kind)) return refuse(404, "NOT_FOUND");

  // A lookup that throws (the read of the account's own row failing) is not
  // "signed out": answer 503 so the page asks again, and 401 only when there
  // is no session.
  let user: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    user = await getCurrentUser();
  } catch {
    return refuse(503, "SESSION_UNAVAILABLE");
  }
  if (!user) return refuse(401, "UNAUTHORIZED");

  try {
    const status = await payGrant(kind, user);
    return NextResponse.json({ status }, { headers: NO_STORE });
  } catch (e) {
    console.error("[grants] the grant was not paid", { kind, ...failureForLog(e) });
    return refuse(500, "GRANT_FAILED");
  }
}
