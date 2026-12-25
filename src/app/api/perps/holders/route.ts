// GET /api/perps/holders?coin=BTC&who=everyone|following&book=open|closed
//
// The Sigma members with a trade open in a perps market, or who have closed one:
// everybody with a public account, or the people the viewer follows.
// features/perps/server/marketHolders.ts has where each comes from.
//
// SIGNED-IN ONLY, and never cached by anyone but this process: who somebody
// follows is theirs, and each viewer's blocks are taken out of the answer. No
// address is asked for or answered with.

import { NextResponse } from "next/server";
import type { PerpHoldersAnswer } from "@/features/perps/holders";
import { closedHolders, openHolders } from "@/features/perps/server/marketHolders";
import { failedRead } from "@/features/perps/server/venueReadAnswer";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 40, windowMs: 60_000 };
const PRIVATE = { "cache-control": "private, no-store" };

export async function GET(req: Request) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401, headers: PRIVATE });
  const q = new URL(req.url).searchParams;
  const coin = q.get("coin") ?? "";
  const who = q.get("who");
  const book = q.get("book");
  if (!/^[A-Za-z0-9][A-Za-z0-9:_.-]{0,39}$/.test(coin) || (who !== "following" && who !== "everyone") || (book !== "open" && book !== "closed")) {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400, headers: PRIVATE });
  }
  const gate = await rateLimit(`perps-holders:${user.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  // Another venue's market ("xyz:NVDA") is not traded on Sigma: nobody is in it.
  const listed = !coin.includes(":");
  try {
    const answer: PerpHoldersAnswer =
      book === "open"
        ? { open: listed ? await openHolders(coin, user.id, who) : [] }
        : { closed: listed ? await closedHolders(coin, user.id, who) : [] };
    return NextResponse.json(answer, { headers: PRIVATE });
  } catch (e) {
    console.warn(`[/api/perps/holders] ${coin} ${book}`, e instanceof Error ? e.message : e);
    return failedRead(e);
  }
}
