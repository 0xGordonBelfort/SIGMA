// GET /api/positions/entry?chain=<network>&address=<mint or token>&sig=<a fill>&outside=1
//
//   { entry: { tokens, avgRatio, avgEntryUsd, included } }
//
// The signed-in account's average entry in one asset, from the app's own
// trade records. lib/portfolio/positionEntry.ts has the whole case: which
// record each venue keeps, and why a launch's answer is a ratio to its
// latest trade while a stock's is a dollar price.
//
// `outside=1`: a coin that did not launch here, which is bought and sold for
// dollars. Only the asker knows, having looked; it decides which records are read.
//
// `sig` is optional: the signature (or order id) of a trade the page has just
// made. `included` says whether the records already hold it, so the page
// knows whether to add that trade itself (the indexer is seconds behind a
// fill) or to take the answer as it is.
//
// The account's own position only: the subject is the SESSION, never an
// address off the query string. Reads only.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { readPositionEntry } from "@/lib/portfolio/positionEntry";
import { SIGMA_CHAINS } from "@/lib/wallets/chains";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CHAINS = new Set<string>(SIGMA_CHAINS);
const PRIVATE = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  let user: Awaited<ReturnType<typeof getCurrentUser>> = null;
  try {
    user = await getCurrentUser();
  } catch {
    user = null;
  }
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401, headers: PRIVATE });

  const q = new URL(req.url).searchParams;
  const chain = q.get("chain") ?? "";
  const address = q.get("address") ?? "";
  const sig = q.get("sig");
  // A base58 mint or a 0x address; a signature, a hash or an order id.
  if (!CHAINS.has(chain) || !/^[A-Za-z0-9]{20,64}$/.test(address) || (sig !== null && !/^[A-Za-z0-9_-]{1,128}$/.test(sig))) {
    return NextResponse.json({ error: "INVALID_ASSET" }, { status: 400, headers: PRIVATE });
  }
  try {
    const entry = await readPositionEntry(user.id, { chain, address, sig, outside: q.get("outside") === "1" });
    return NextResponse.json({ entry }, { headers: PRIVATE });
  } catch (e) {
    console.error("[positions/entry] read failed:", e);
    return NextResponse.json({ error: "READ_FAILED" }, { status: 503, headers: PRIVATE });
  }
}
