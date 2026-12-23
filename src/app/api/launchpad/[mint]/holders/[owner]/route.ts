// /api/launchpad/[mint]/holders/[owner] — ONE holder's recorded trades in a
// token: every buy and sell that wallet made here, oldest first.
//
// Founder, 2026-12-23, of the drawer a holder's row opens on the phone token
// page: "shows the holders buys and sells in the chart and avg entry as well
// as their portfolio/ current position." The holders route beside this one
// lists who holds and what each came in at on average; this is the run of
// fills behind one of those rows (lib/portfolio/positionEntry.ts
// readHolderFills has what a fill carries and why it is a ratio, not dollars).
//
// PUBLIC, like the holders and trades routes: a wallet's trades in a token
// are on the chain for anyone, and GET /api/launchpad/[mint]/trades already
// serves the same rows with their wallets. This one only picks a wallet's
// rows out of that tape, so it reveals nothing those do not.
//
// What it does NOT return:
//   • anything for a launch on Robinhood: holders there are not indexed (the
//     holders route says why), so no row can open this;
//   • tokens that reached the wallet without a trade here (sent in, granted,
//     the creator's own allocation): they have no fill.

import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";
import { isEvmMintParam, isValidMintParam } from "@/lib/launchpad/mintParam";
import { readHolderFills, type HolderFill } from "@/lib/portfolio/positionEntry";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const CACHE_TTL_MS = 15_000;
const MAX_CACHE_ENTRIES = 500;
// Per-IP ceiling on the path that spends database reads. Cache hits are
// answered before it.
const MISS_LIMIT = { max: 120, windowMs: 60_000 };
// The same answer for every caller, so the CDN may hold it briefly.
const PUBLIC_CACHE = { "cache-control": "public, s-maxage=15, stale-while-revalidate=30" };

interface Payload {
  mint: string;
  owner: string;
  fills: HolderFill[];
  /** Set when the trades could not be read: callers show nothing rather than
   *  an empty list that reads as "never traded". */
  error?: string;
  fetchedAt: string;
}

const cache = new Map<string, { at: number; payload: Payload }>();

function respond(payload: Payload) {
  return NextResponse.json(payload, payload.error ? undefined : { headers: PUBLIC_CACHE });
}

export async function GET(req: Request, ctx: { params: Promise<{ mint: string; owner: string }> }) {
  const { mint, owner } = await ctx.params;
  const fetchedAt = new Date().toISOString();
  if (!mint || !isValidMintParam(mint)) {
    // A board fixture's mint is not a key on any chain: an empty answer, so
    // the page under the Demo switch asks once and is not refused.
    if (mint && isFixtureMint(mint)) return NextResponse.json({ mint, owner, fills: [], fetchedAt } satisfies Payload);
    return NextResponse.json(
      { error: "BAD_MINT", message: "Path param must be a base58 Solana mint or a 0x EVM address." },
      { status: 400 }
    );
  }
  if (isEvmMintParam(mint)) {
    return NextResponse.json({ mint, owner, fills: [], error: "HOLDERS_NOT_INDEXED_ON_CHAIN", fetchedAt } satisfies Payload);
  }
  try {
    new PublicKey(owner);
  } catch {
    return NextResponse.json({ error: "BAD_OWNER", message: "Path param must be a base58 Solana wallet." }, { status: 400 });
  }

  const key = `${mint}:${owner}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return respond(hit.payload);
  if (hit) cache.delete(key);

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`launchpad:holder-fills:${ip}`, MISS_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Only a mint Sigma launched has a ledger to read.
  const known = await prisma.tokenLaunch.findUnique({ where: { mint }, select: { mint: true } }).catch(() => null);
  if (!known) {
    return NextResponse.json({ error: "NOT_FOUND", message: "No launch for that mint." }, { status: 404 });
  }

  let payload: Payload;
  try {
    const fills = await readHolderFills(mint, owner);
    payload = fills === null ? { mint, owner, fills: [], error: "HISTORY_TOO_LONG", fetchedAt } : { mint, owner, fills, fetchedAt };
  } catch (e) {
    console.warn(`[/api/launchpad/${mint}/holders/${owner}] ledger read failed:`, e instanceof Error ? e.message : e);
    payload = { mint, owner, fills: [], error: "LEDGER_UNAVAILABLE", fetchedAt };
  }
  if (!payload.error) {
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { at: Date.now(), payload });
  }
  return respond(payload);
}
