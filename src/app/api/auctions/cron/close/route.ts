import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cronAuth";
import { settleEndedAuctions } from "@/lib/auctions/settle";

export const dynamic = "force-dynamic";
// Uses node:crypto (timingSafeEqual) + Prisma — Node runtime, never edge.
export const runtime = "nodejs";
// Explicit cap (the other crons' 60 s) rather than the plan default, so a
// slow sweep is cut at a known bound and the next tick picks up the rest.
export const maxDuration = 60;

// GET|POST /api/auctions/cron/close — close + settle ended auctions.
//
// Finds LIVE auctions past endsAt, flips them LIVE → ENDED, awards the item
// to the top bidder when the reserve is met (opening the claim window), and
// resolves the DIAMONDS lock (seller credited on a sale / top bidder refunded
// on a no-sale). Idempotent + guarded per-auction (see settleEndedAuctions).
// Same GET+POST + bearer-token auth shape as the other crons (constant-time
// compare per /api/diamonds/cron/reconcile-vault), with an admin fallback.
// vercel.json: { "path": "/api/auctions/cron/close", "schedule": "* * * * *" }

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
