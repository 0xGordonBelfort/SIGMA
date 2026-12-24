// GET /api/market-tokens/members?chain=solana&address=<token>&who=following
//
// The Sigma members who hold a token: the people the viewer follows
// (`who=following`), or every member with a public account (`who=everyone`,
// for a token whose wallets are not listed: only a launch on Solana has a
// holders route of its own). lib/holders/members.ts has what each list is read
// from.
//
// SIGNED-IN ONLY, and never cached by anyone but this process: who somebody
// follows is theirs, and each viewer's blocks are taken out of the answer.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { followedHolders, memberHolders, type HeldToken } from "@/lib/holders/members";
import type { MembersAnswer } from "@/lib/holders/types";
import { ROBINHOOD_ROWS_OF_THIS_NETWORK } from "@/lib/launchpad/evmNetwork";
import { CHAINS } from "@/lib/marketTokens/dexscreener";
import { isTokenAddress } from "@/lib/marketTokens/priceHistory";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { stockTokenFor } from "@/lib/stocks/spotEquities";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 40, windowMs: 60_000 };
const PRIVATE = { "cache-control": "private, no-store" };

async function tokenOf(chain: string, address: string): Promise<HeldToken | null> {
  const stock = stockTokenFor(chain, address);
  if (stock) return { kind: "stock", chain: stock.chain, address: stock.address, stock };
  if (chain === "solana") {
    const launch = await prisma.tokenLaunch.findUnique({ where: { mint: address }, select: { mint: true } });
    if (launch) return { kind: "launch", chain: "solana", address: launch.mint };
  }
  if (chain === "robinhood") {
    // A launch there is kept under its contract's address, in small letters.
    const launch = await prisma.tokenLaunch.findFirst({
      where: { mint: address.toLowerCase(), ...ROBINHOOD_ROWS_OF_THIS_NETWORK },
      select: { mint: true },
    });
    if (launch) return { kind: "launch", chain: "robinhood", address: launch.mint };
  }
  const listed = await prisma.marketToken.findFirst({
    where: { chain, tokenAddress: chain === "solana" ? address : { equals: address, mode: "insensitive" } },
    select: { tokenAddress: true },
  });
  return listed ? { kind: "outside", chain, address: listed.tokenAddress } : null;
}

export async function GET(req: Request) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const chain = q.get("chain") ?? "";
  const address = (q.get("address") ?? "").trim();
  const who = q.get("who");
  if (!(CHAINS as readonly string[]).includes(chain) || !isTokenAddress(chain, address) || (who !== "following" && who !== "everyone")) {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  }
  const gate = await rateLimit(`token-members:${user.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const token = await tokenOf(chain, address);
    if (!token) {
      return NextResponse.json({ open: [], closed: [], reason: "unknown-token" } satisfies MembersAnswer, { headers: PRIVATE });
    }
    const answer = who === "following" ? await followedHolders(token, user.id) : await memberHolders(token, user.id);
    return NextResponse.json(answer satisfies MembersAnswer, { headers: PRIVATE });
  } catch (e) {
    console.warn(`[/api/market-tokens/members] ${chain}:${address}`, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
