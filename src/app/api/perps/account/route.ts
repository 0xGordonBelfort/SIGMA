// GET /api/perps/account?what=state | ?what=orders — the signed-in tester's
// OWN account on the venue's test network, read by the server for a browser
// that cannot read the venue itself (features/perps/hl/accountFallback.ts
// says when a browser asks; founder, 2026-12-08: "Read the account's balance
// through Sigma's server so Available shows on the MacBook?" "Yes, build
// it").
//
// { user, state }  or  { user, orders }   (`user`: the address that was read)
//
// WHOSE ACCOUNT: the caller's, and nobody else's. The address comes from the
// session (getCurrentUser, then that user's embedded wallet:
// features/perps/server/venueAccount.ts). The query names which of the two
// reads is wanted and NOTHING ELSE; there is no address parameter, and one
// must never be added. Signed out: 401. No wallet: 404.
//
// READ-ONLY. It never signs, sends or approves anything, and it is not a way
// to trade: an order is signed in the browser and sent by it straight to the
// venue. The answer is the caller's own and is never cached anywhere.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { parseAccountReadQuery } from "@/features/perps/accountReadQuery";
import { SIGMA_PERPS } from "@/features/perps/config";
import { failedRead } from "@/features/perps/server/venueReadAnswer";
import { accountStateForOwner, openOrdersForOwner, perpsOwnerOf } from "@/features/perps/server/venueAccount";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 20;

// Reachable only where the Perps page is: in development, or with its flag on.
const ENABLED = process.env.NODE_ENV === "development" || SIGMA_PERPS;

/** The caller's own data: no cache of any kind may keep it. */
const PRIVATE = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
};

export async function GET(request: Request) {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  // Only `what` is read from the query.
  const what = parseAccountReadQuery(new URL(request.url).searchParams);
  if (what == null) return NextResponse.json({ error: "Unknown read." }, { status: 400, headers: PRIVATE });
  let user: Awaited<ReturnType<typeof getCurrentUser>> = null;
  try {
    user = await getCurrentUser();
  } catch {
    user = null;
  }
  if (!user) return NextResponse.json({ error: "signed-out" }, { status: 401, headers: PRIVATE });
  let owner: Awaited<ReturnType<typeof perpsOwnerOf>> = null;
  try {
    owner = await perpsOwnerOf(user.id);
  } catch {
    return NextResponse.json({ error: "failed" }, { status: 502, headers: PRIVATE });
  }
  if (!owner) return NextResponse.json({ error: "no-wallet" }, { status: 404, headers: PRIVATE });
  try {
    const body = what === "state" ? { user: owner, state: await accountStateForOwner(owner) } : { user: owner, orders: await openOrdersForOwner(owner) };
    return NextResponse.json(body, { headers: PRIVATE });
  } catch (err) {
    const failed = failedRead(err);
    for (const [name, value] of Object.entries(PRIVATE)) failed.headers.set(name, value);
    return failed;
  }
}
