// POST /api/perps/fills/credit — credit the signed-in tester's new perps
// fills as diamonds (founder, 2026-12-07: "Internal testers keep every
// diamond they earned on testnet").
//
// { ok: true, eligible: false }                    not on the tester list, or no perps wallet yet
// { ok: true, eligible: true, fills, added }       `fills` venue rows written; `added` whole diamonds the
//                                                  caller's total rises by
// { ok: false, error }                             401 UNAUTHORIZED · 403 FORBIDDEN · 429 RATE_LIMITED ·
//                                                  503 LEDGER_UNAVAILABLE · 503 VENUE_UNAVAILABLE · 500 CREDIT_FAILED
//
// THE REQUEST CARRIES NOTHING. Who is asking comes from the session; whether
// they are a tester from the Beta Whitelist; which account is theirs from
// the server's own record of their wallets; and what filled from the venue,
// read here for that account (src/lib/perps/fillRewards.ts; the rule and
// its check are src/features/perps/fillLedger.ts). The browser signs its own
// orders, so nothing it says about a fill is taken. A call is therefore only
// ever a nudge: "look now". Calling it more, or from another page, credits
// what the venue lists once and nothing else.
//
// Until prisma/sql/2026-12-07-perps-fill-reward.sql is applied it answers
// 503 LEDGER_UNAVAILABLE, and the page draws the fill's animation without a
// figure, as it did before there was a ledger.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { getDiamondMultiplier } from "@/lib/subscriptionPerks";
import { PERPS_NETWORK, SIGMA_PERPS } from "@/features/perps/config";
import { fromThisApp } from "@/features/perps/server/testnet";
import { FillLedgerMissing, VenueUnreadable, creditTesterFills } from "@/lib/perps/fillRewards";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Reachable only where the Perps page is: in development, or with its flag on.
const ENABLED = process.env.NODE_ENV === "development" || SIGMA_PERPS;

const NO_STORE = { "cache-control": "no-store" };

/** Each call reads the venue once. A page asks once per fill; this bounds a
 *  client that asks in a loop. */
const CREDIT_LIMIT = { max: 30, windowMs: 60_000 } as const;

const refuse = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: NO_STORE });

export async function POST(req: Request) {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  // The ledger is the test network's while perps trade there and nowhere
  // else; a build pointed anywhere else credits nothing through this route.
  if (PERPS_NETWORK !== "testnet") return refuse(503, "LEDGER_UNAVAILABLE");
  // Only this app's own page, as for every perps write.
  if (!fromThisApp(req)) return refuse(403, "FORBIDDEN");
  const user = await getCurrentUser().catch(() => null);
  if (!user) return refuse(401, "UNAUTHORIZED");
  const gate = rateLimit(`perps:fill-credit:${user.id}`, CREDIT_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const outcome = await creditTesterFills(user.id);
    if (!outcome.eligible) return NextResponse.json({ ok: true, eligible: false }, { headers: NO_STORE });
    // What the caller's total rises by. The rows hold what was earned; the
    // total the app shows is the points engine's sum times the subscriber
    // multiplier (1 or 2, applied to the whole balance at read time:
    // src/lib/points.ts), so the same multiplier is on the figure the page
    // shows for this credit. A lookup that fails counts as 1: the figure can
    // come out low for a moment, never high.
    const multiplier = outcome.added > 0 ? await getDiamondMultiplier(user.id).catch(() => 1) : 1;
    return NextResponse.json(
      { ok: true, eligible: true, fills: outcome.fills, added: outcome.added * multiplier },
      { headers: NO_STORE }
    );
  } catch (e) {
    if (e instanceof FillLedgerMissing) {
      console.error("[perps/fills/credit] PerpsFillReward table missing — apply prisma/sql/2026-12-07-perps-fill-reward.sql");
      return refuse(503, "LEDGER_UNAVAILABLE");
    }
    if (e instanceof VenueUnreadable) return refuse(503, "VENUE_UNAVAILABLE");
    // The detail stays in the server's log; the page gets a code.
    console.error("[perps/fills/credit] failed", e instanceof Error ? e.name : "unknown");
    return refuse(500, "CREDIT_FAILED");
  }
}
