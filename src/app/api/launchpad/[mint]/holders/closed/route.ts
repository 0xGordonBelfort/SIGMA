// /api/launchpad/[mint]/holders/closed: who has bought this launch and sold
// out, and what they made. The Closed half of the phone token page's Holders
// tab (founder, 2026-12-24, with his reference screenshot of it: a person,
// when they closed, the dollars and the percent).
//
// PUBLIC, like the holders and trades routes beside it: it adds up rows of the
// tape GET /api/launchpad/[mint]/trades already serves with their wallets.
// The figures are ratios to the launch's latest trade, not dollars
// (lib/portfolio/positionEntry.ts says why); the page puts today's price on
// them. Biggest gain first, each wallet once.
//
// Nothing for a launch on Robinhood: no trade of one is recorded yet, as the
// holders route says of its holders.

import { NextResponse } from "next/server";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";
import { isEvmMintParam, isValidMintParam } from "@/lib/launchpad/mintParam";
import { resolveWalletIdentities } from "@/lib/launchpad/resolveWallets";
import { readClosedTrades } from "@/lib/portfolio/positionEntry";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import type { ClosedHolder } from "@/lib/holders/types";

export const dynamic = "force-dynamic";

const LIMIT = 50;
const CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 300;
const MISS_LIMIT = { max: 120, windowMs: 60_000 };
const PUBLIC_CACHE = { "cache-control": "public, s-maxage=30, stale-while-revalidate=60" };

interface Payload {
  mint: string;
  closed: ClosedHolder[];
  /** Set when the trades could not be read: never an empty list that reads
   *  as "nobody has sold". */
  error?: string;
}

const cache = new Map<string, { at: number; payload: Payload }>();
const respond = (payload: Payload) => NextResponse.json(payload, payload.error ? undefined : { headers: PUBLIC_CACHE });

export async function GET(req: Request, ctx: { params: Promise<{ mint: string }> }) {
  const { mint } = await ctx.params;
  if (!mint || !isValidMintParam(mint)) {
    if (mint && isFixtureMint(mint)) return respond({ mint, closed: [] });
    return NextResponse.json({ error: "BAD_MINT" }, { status: 400 });
  }
  if (isEvmMintParam(mint)) return respond({ mint, closed: [], error: "TRADES_NOT_INDEXED_ON_CHAIN" });

  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return respond(hit.payload);
  if (hit) cache.delete(mint);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`launchpad:closed-trades:${ip}`, MISS_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const launch = await prisma.tokenLaunch
    .findUnique({ where: { mint }, select: { mint: true } })
    .catch(() => null);
  if (!launch) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  let payload: Payload;
  try {
    const rows = await readClosedTrades(mint, LIMIT);
    if (rows === null) payload = { mint, closed: [], error: "LEDGER_UNREADABLE" };
    else {
      const people = await resolveWalletIdentities(rows.map((r) => r.owner));
      payload = {
        mint,
        closed: rows.map((r) => {
          const who = people.get(r.owner);
          return {
            key: r.owner,
            owner: r.owner,
            handle: who?.handle ?? null,
            name: who?.displayName ?? null,
            avatarUrl: who?.avatarUrl ?? null,
            tokens: r.tokens,
            entryRatio: r.entryRatio,
            exitRatio: r.exitRatio,
            closedAt: r.closedAt,
          };
        }),
      };
    }
  } catch (e) {
    console.warn(`[/api/launchpad/${mint}/holders/closed] ledger read failed:`, e instanceof Error ? e.message : e);
    payload = { mint, closed: [], error: "LEDGER_UNAVAILABLE" };
  }
  if (!payload.error) {
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(mint, { at: Date.now(), payload });
  }
  return respond(payload);
}
