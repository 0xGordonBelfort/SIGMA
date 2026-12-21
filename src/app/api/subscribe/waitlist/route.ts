// /api/subscribe/waitlist: the MAXX AI waitlist (founder, 2026-12-20).
//
// MAXX AI at $49 a month is the one subscription. Its Stripe checkout goes live
// when the backend migration lands (docs/maxx-ai-one-subscription.md); until
// then the plan page, /subscribe?plan=maxx, records intent here so it can be
// tracked now.
//
//   GET  ?plan=maxx               -> { joined }
//   POST { plan: "maxx", from }   -> { joined: true }
//
// The intent lives on the Supabase account, so there is no schema change:
// app_metadata.sigma_waitlist = { maxx: { at, from } }, written with the
// service-role client (the client cannot write app_metadata). It is written
// once: a second POST changes nothing and logs nothing, so the one
// console.info line per account ("waitlist maxx <userId> <from>") counts
// intent from the logs.
//
// Both methods need a session. A frozen account is signed out everywhere
// (src/lib/auth.ts), so here too.
import { NextResponse } from "next/server";
import { getAuthUser, getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** The app_metadata key. src/app/subscribe/page.tsx reads the same record for
 *  the page's first paint. */
const WAITLIST_META_KEY = "sigma_waitlist";

type Plan = "maxx";

/** Ten joins in ten minutes is far above any person; this only stops a loop
 *  from hammering the Auth admin API. */
const JOIN_LIMIT = { max: 10, windowMs: 10 * 60_000 };

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function parsePlan(v: unknown): Plan | null {
  return v === "maxx" ? "maxx" : null;
}

/** Where the join came from ("tour", ...): a short slug, or "direct". It is
 *  stored and logged, so nothing else gets through. */
function cleanFrom(v: unknown): string {
  if (typeof v !== "string") return "direct";
  const s = v.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(s) ? s : "direct";
}

/** The account's waitlist entries, keyed by plan. */
function waitlists(appMetadata: unknown): Record<string, unknown> {
  if (!isRecord(appMetadata)) return {};
  const lists = appMetadata[WAITLIST_META_KEY];
  return isRecord(lists) ? lists : {};
}

function hasJoined(lists: Record<string, unknown>, plan: Plan): boolean {
  const entry = lists[plan];
  return isRecord(entry) && typeof entry.at === "string";
}

/** The signed-in account and its app user id, or null when signed out or
 *  frozen. One Auth round trip; the app row is provisioned the way every page
 *  does it if this is the account's first request. */
async function signedInAccount() {
  const authUser = await getAuthUser();
  if (!authUser) return null;
  const row =
    (await prisma.user.findUnique({
      where: { supabaseId: authUser.id },
      select: { id: true, frozenAt: true },
    })) ?? (await getCurrentUser());
  if (!row || row.frozenAt) return null;
  return { authUser, userId: row.id };
}

function unauthorized() {
  return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
}

export async function GET(req: Request) {
  const plan = parsePlan(new URL(req.url).searchParams.get("plan") ?? "maxx");
  if (!plan) {
    return NextResponse.json({ error: "UNKNOWN_PLAN" }, { status: 400 });
  }
  const account = await signedInAccount();
  if (!account) return unauthorized();
  return NextResponse.json(
    { joined: hasJoined(waitlists(account.authUser.app_metadata), plan) },
    { headers: { "cache-control": "no-store" } }
  );
}

export async function POST(req: Request) {
  const account = await signedInAccount();
  if (!account) return unauthorized();

  const gate = await rateLimit(`subscribe:waitlist:${account.userId}`, JOIN_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const body: unknown = await req.json().catch(() => null);
  if (!isRecord(body)) {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  }
  const plan = parsePlan(body.plan);
  if (!plan) {
    return NextResponse.json({ error: "UNKNOWN_PLAN" }, { status: 400 });
  }
  const from = cleanFrom(body.from);

  // getUser() read the live account, so this is the current record.
  const lists = waitlists(account.authUser.app_metadata);
  if (hasJoined(lists, plan)) return NextResponse.json({ joined: true });

  try {
    // Auth merges app_metadata by top-level key, so the other keys (consent,
    // onboarded, providers) are kept; the waitlist object is rewritten whole,
    // hence the spread of any other plan's entry.
    const { error } = await supabaseAdmin.auth.admin.updateUserById(
      account.authUser.id,
      {
        app_metadata: {
          [WAITLIST_META_KEY]: {
            ...lists,
            [plan]: { at: new Date().toISOString(), from },
          },
        },
      }
    );
    if (error) throw error;
  } catch (err) {
    console.error(
      "[subscribe/waitlist] recording the join failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json({ error: "WAITLIST_FAILED" }, { status: 500 });
  }

  console.info(`waitlist ${plan} ${account.userId} ${from}`);
  return NextResponse.json({ joined: true });
}
