import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { settleEndedAuctions } from "@/lib/auctions/settle";

export const dynamic = "force-dynamic";
// Uses node:crypto (timingSafeEqual) + Prisma — Node runtime, never edge.
export const runtime = "nodejs";

// GET|POST /api/auctions/cron/close — close + settle ended auctions.
//
// Finds LIVE auctions past endsAt, flips them LIVE → ENDED, awards the item
// to the top bidder when the reserve is met (opening the claim window), and
// resolves the DIAMONDS lock (seller credited on a sale / top bidder refunded
// on a no-sale). Idempotent + guarded per-auction (see settleEndedAuctions).
// Same GET+POST + bearer-token auth shape as the other crons (constant-time
// compare per /api/diamonds/cron/reconcile-vault), with an admin fallback.
// vercel.json: { "path": "/api/auctions/cron/close", "schedule": "* * * * *" }

// Constant-time, exact-case bearer match — the codebase standard (see
// diamonds/cron/reconcile-vault). Case-folding the header AND the secret before
// comparing would make the token case-insensitive, throwing away the case bit of
// every alphabetic character; `includes`/`===` also short-circuits at the first
// differing byte. Length is compared first because timingSafeEqual throws on a
// length mismatch; the length itself is not the secret.
function bearerTokenMatches(authHeader: string, token: string): boolean {
  const provided = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${token}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = req.headers.get("authorization") ?? "";
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET].filter(
    (t): t is string => !!t
  );
  if (tokens.some((t) => bearerTokenMatches(authHeader, t))) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

async function run() {
  const summary = await settleEndedAuctions();
  if (summary.settled > 0 || summary.failed > 0) {
    console.log(
      `[auctions/cron/close] scanned=${summary.scanned} settled=${summary.settled} ` +
        `sold=${summary.sold} noSale=${summary.noSale} failed=${summary.failed}`
    );
  }
  return NextResponse.json({ ok: true, ...summary });
}

export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return run();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return run();
}
