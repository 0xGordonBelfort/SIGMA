// POST /api/perps/fills/credit — credit the signed-in tester's new perps
// fills as diamonds (founder, 2026-12-07: "Internal testers keep every
// diamond they earned on testnet").
//
// { ok: true, eligible: false, reason }            "not-a-tester": not on the tester list;
//                                                  "no-wallet": listed, with no perps wallet on record yet
// { ok: true, eligible: true, account, fills,      `account` the perps account the server read; `fills` venue rows
//   added, balance, more }                         written by this call; `added` whole diamonds they added to the
//                                                  ledger's balance; `balance` everything the ledger holds for the
//                                                  caller; `more` the venue listed more than one call reads (ask
//                                                  again). All in the ledger's own whole diamonds: the page puts the
//                                                  total's multiplier on what it shows (DiamondRewards.tsx).
// { ok: false, error }                             401 UNAUTHORIZED · 403 FORBIDDEN · 503 SESSION_UNAVAILABLE ·
//                                                  503 LEDGER_UNAVAILABLE · 503 VENUE_UNAVAILABLE · 500 CREDIT_FAILED
// { error, retryAfterMs, retryAfterSeconds }       429, with a Retry-After header (src/lib/rateLimit.ts)
// (no body)                                        404 where the Perps page is not switched on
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
// WHERE IT WRITES. Only a PRODUCTION deployment credits. A preview
// deployment, a production build run locally and a development server do
// not, unless PERPS_FILL_REWARDS_DEV=1 is set for them: each reads the same
// venue and may be pointed at the same database (the local ones are, as
// things stand), and each runs its own branch's version of the rule, whose
// rows could never be taken back. Left to write, any of them would be
// crediting already (the table has been on the live database since
// 2026-12-07), ahead of the deploy the founder is to say yes to. Without the
// switch they answer 503 LEDGER_UNAVAILABLE, as production does where the
// table is missing.
// (What the test cannot tell apart: a production deployment that a later
// one has replaced is still a production deployment at its own address, and
// writes by the rule it was built with. When the rule or the rate changes,
// the replaced deployments are to be removed or shut. Nor a local build
// started with the production deployment's own environment.)
//
// ON A DATABASE WITHOUT THE TABLE (prisma/sql/2026-12-07-perps-fill-ledger.sql
// was applied to the live one on 2026-12-07; any other has it only once it
// is applied there) a listed account with a perps wallet is answered 503
// LEDGER_UNAVAILABLE (and for up to a minute after the table arrives: the
// store remembers "missing" that long), and the page draws the fill's
// animation without a figure, as it did before there was a ledger. An
// account that is not on the list, or has no wallet, is answered
// eligible: false, as the ledger is not looked at for it; except within a
// minute of a listed account's request having found the table missing in
// the same process, when it is answered that 503 too.
import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { forgetPointsFor, pointsTag } from "@/lib/points";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { PERPS_NETWORK, SIGMA_PERPS } from "@/features/perps/config";
import { fromThisApp } from "@/features/perps/server/testnet";
import { FillLedgerMissing, VenueUnreadable, creditTesterFills } from "@/lib/perps/fillRewards";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Reachable only where the Perps page is: in development, or with its flag on.
const ENABLED = process.env.NODE_ENV === "development" || SIGMA_PERPS;
// It WRITES from the production deployment, and from any other build only
// when that build was told to (see WHERE IT WRITES above). VERCEL_ENV is read
// when the function starts (it is not inlined at build), as api/build-info
// reads it; the live site reports "production" there.
const WRITES =
  (process.env.NODE_ENV === "production" && process.env.VERCEL_ENV === "production") || process.env.PERPS_FILL_REWARDS_DEV === "1";

const NO_STORE = { "cache-control": "no-store" };

/** A call that gets as far as the credit reads the venue once or a few
 *  times, from the server: out of the allowance the venue gives the server's
 *  network address, which the reads the server makes for browsers that
 *  cannot reach the venue spend too (features/perps/server/venueReads.ts and
 *  venueAccount.ts, whose own caps do not count these reads).
 *  A page asks when it first has the account's fills and on each read that
 *  brought a fill, one request at a time; one ask is at most four requests
 *  and may be followed by three more asks (FillDiamondFx.tsx). How often a
 *  read can bring a fill is the account reader's (accountReads.ts): the
 *  fills are read at most once a pass, and a pass comes every five seconds
 *  (ten while the account is read through this app's server) and at once
 *  after anything the tab sends. A tester who fills on every five-second
 *  pass has the page ask about twelve times a minute, each ask one request
 *  and a second look when the first wrote nothing: twelve requests a minute
 *  as a rule, twenty-four at the most. One page stays inside the limit at
 *  that pace, with less room than when the fills were read twice a minute.
 *  The limit is counted for the signed-in ACCOUNT, not the page, in the
 *  shared store, or in the memory of the server instance that answers when
 *  the store is not configured or does not answer (src/lib/rateLimit.ts), so
 *  two things can go over it: the same account in view on two devices at that
 *  pace (each hears every fill, and the page that finds one already written
 *  looks twice), and a page whose asks are being answered 5xx while fills
 *  keep arriving (four requests to an ask, two seconds apart). A page that
 *  does go over is answered 429 and waits it out, ten seconds at the most at
 *  a time; what that ask would have credited is credited by the next (the
 *  server reads the venue from an hour before the account's last recorded
 *  trade). It bounds a client that asks in a loop. */
const CREDIT_LIMIT = { max: 30, windowMs: 60_000 } as const;

const refuse = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: NO_STORE });

/** What of a failure goes to the server's log: the error's class, and for a
 *  database error Prisma's code and the few fields of its `meta` that name
 *  what failed (never a row's values, never the statement). */
function failureForLog(e: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = { name: e instanceof Error ? e.name : typeof e };
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    out.code = e.code;
    const meta = (e.meta ?? {}) as Record<string, unknown>;
    for (const key of ["code", "modelName", "table", "column", "target", "constraint"]) {
      const v = meta[key];
      if (typeof v === "string" || (Array.isArray(v) && v.every((x) => typeof x === "string"))) out[key === "code" ? "dbCode" : key] = v;
    }
  }
  return out;
}

/** The user's total just moved (or may have) by more than its caches'
 *  thirty seconds are worth: drop this process's kept figure and expire the
 *  app shell's, so the next render computes it. Never fails the request. */
function expireTotals(userId: string): void {
  try {
    forgetPointsFor(userId);
    revalidateTag(pointsTag(userId));
  } catch {
    // The caches catch up by themselves within their thirty seconds.
  }
}

let saidOff = false;

export async function POST(req: Request) {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  // The ledger is the test network's while perps trade there and nowhere
  // else; a build pointed anywhere else credits nothing through this route.
  if (PERPS_NETWORK !== "testnet") return refuse(503, "LEDGER_UNAVAILABLE");
  // Only this app's own page, as for every perps write.
  if (!fromThisApp(req)) return refuse(403, "FORBIDDEN");
  // A lookup that THREW (the read of the user's own row failing) is not
  // "signed out": the page asks again after a 5xx, and takes a 401 as final
  // for that ask. (The auth service not answering does not throw: it comes
  // back as no user, and is answered 401 like a visitor who is signed out;
  // the next fill, or the page opening, asks again.)
  let user: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    user = await getCurrentUser();
  } catch {
    return refuse(503, "SESSION_UNAVAILABLE");
  }
  if (!user) return refuse(401, "UNAUTHORIZED");
  if (!WRITES) {
    if (!saidOff) {
      saidOff = true;
      console.info("[perps/fills/credit] only the production deployment credits fills; set PERPS_FILL_REWARDS_DEV=1 to have this build write to its database");
    }
    return refuse(503, "LEDGER_UNAVAILABLE");
  }
  const gate = await rateLimit(`perps:fill-credit:${user.id}`, CREDIT_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const outcome = await creditTesterFills(user.id);
    if (!outcome.eligible) return NextResponse.json({ ok: true, eligible: false, reason: outcome.reason }, { headers: NO_STORE });
    if (outcome.fills > 0) expireTotals(user.id);
    return NextResponse.json(
      {
        ok: true,
        eligible: true,
        account: outcome.account,
        fills: outcome.fills,
        added: outcome.added,
        balance: outcome.balance,
        more: outcome.more,
      },
      { headers: NO_STORE }
    );
  } catch (e) {
    // The store has already said so in the log (once a minute), and nothing
    // was written.
    if (e instanceof FillLedgerMissing) return refuse(503, "LEDGER_UNAVAILABLE");
    // A run is written a thousand rows to a transaction, so one that fails
    // (or cannot reach the venue on a later read) may have kept rows already.
    expireTotals(user.id);
    if (e instanceof VenueUnreadable) return refuse(503, "VENUE_UNAVAILABLE");
    // The detail stays in the server's log; the page gets a code.
    console.error("[perps/fills/credit] failed", failureForLog(e));
    return refuse(500, "CREDIT_FAILED");
  }
}
