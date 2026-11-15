// POST /api/launchpad/[mint]/graduation — mirror a migration the CHAIN already
// shows into TokenLaunch.status.
//
// WHY THIS ROUTE EXISTS (founder decision 2026-11-15: permissionless
// graduation, no keeper). The launch row's status is what every swap panel
// routes on — LIVE trades the bonding curve, GRADUATED trades the AMM
// (useTokenTrade, via the row's `phase`). Once a client sends graduate →
// init_pool → migrate itself, the curve refuses every trade and the pool is
// the only venue, but the row still says LIVE until something moves it. The
// only writers were the indexer's Graduated handler and its aggregate sweep
// (src/lib/launchpad/aggregateSweep.ts), and the indexer is a hand-run
// sidecar: with it down, a freshly opened pool was unreachable from the app
// for as long as it stayed down. This is the same correction the sweep makes,
// reachable by the client that just finished the migration.
//
// THE CHAIN IS THE AUTHORITY; THE REQUEST CARRIES NO CLAIM. There is no body.
// The route reads the Market account and the DEX pool itself and moves the row
// only when the chain says migrated — the sweep's rule, `status == Graduated
// AND migrated`, plus the pool record reading as seeded. A caller can
// therefore make this route do exactly one thing: look. Calling it for a
// market that is not migrated changes nothing and answers 409.
//
// LIVE → GRADUATED only, as a compare-and-set on the status the decision was
// made about. It never demotes (the sweep owns the reverse heal), never
// touches a PENDING or FAILED row (the janitor owns those), and never touches
// a Robinhood row (the EVM indexer owns chain 4663).
//
// Signed-in users only, and rate-limited per user: the work is two RPC reads
// and at most one row update, but an unauthenticated endpoint that spends RPC
// quota on request is still a tap someone else can hold open.
//
// Responses:
//   200 { ok: true, status: "GRADUATED", updated }   updated=false: the row already said so
//   400 BAD_MINT        401 UNAUTHORIZED        404 NOT_FOUND
//   409 NOT_MIGRATED { graduated, migrated, poolSeeded }  · WRONG_STATUS { status }
//   429 RATE_LIMITED    503 CHAIN_UNREADABLE

import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { isEvmMintParam, isValidMintParam } from "@/lib/launchpad/mintParam";
import { getConnection } from "@/lib/solanaConfig";
import { SIGMA_PROGRAM_ID, deriveSigmaMarket, isSigmaConfigured } from "@/lib/solana/programs";
import { DEX_PROGRAM_ID, deriveDexPool, isDexConfigured } from "@/lib/solana/dexPrograms";
import { decodeMarketAccount } from "@/lib/solana/marketDecode";
import { decodePoolAccount } from "@/lib/solana/dexPoolDecode";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type ChainRead = { graduated: boolean; migrated: boolean; poolSeeded: boolean };

/** The market's graduation facts, from the chain. Throws on a transport
 *  failure or an account that will not decode: neither is "not migrated". */
async function readChain(mint: PublicKey): Promise<ChainRead> {
  const [marketPda] = deriveSigmaMarket(mint);
  const [poolPda] = deriveDexPool(mint);
  const [marketAcct, poolAcct] = await getConnection().getMultipleAccountsInfo([marketPda, poolPda], "confirmed");
  if (!marketAcct) return { graduated: false, migrated: false, poolSeeded: false };
  const market = marketAcct.owner.equals(SIGMA_PROGRAM_ID) ? decodeMarketAccount(marketAcct.data) : null;
  if (!market) throw new Error("market account did not decode");
  const pool = poolAcct && poolAcct.owner.equals(DEX_PROGRAM_ID) ? decodePoolAccount(poolAcct.data) : null;
  return {
    graduated: market.status === "graduated",
    migrated: market.migrated,
    // `seed_pool` sets Pool.graduated in the same instruction that sets
    // Market.migrated, so the two agree on a healthy chain. Requiring both
    // means the row never routes swaps at a pool this server cannot read.
    poolSeeded: !!pool && pool.graduated,
  };
}

export async function POST(_req: Request, ctx: { params: Promise<{ mint: string }> }) {
  let user: Awaited<ReturnType<typeof requireUser>>;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const gate = rateLimit(`launchpad:graduation:${user.id}`, { max: 20, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { mint } = await ctx.params;
  // Solana only. A Robinhood market's identity is a 0x address and its
  // graduation is recorded by the EVM indexer, not by this route.
  if (!mint || !isValidMintParam(mint) || isEvmMintParam(mint)) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "Path param must be a base58 Solana mint." },
      { status: 400 }
    );
  }
  let mintKey: PublicKey;
  try {
    mintKey = new PublicKey(mint);
  } catch {
    return NextResponse.json({ error: "BAD_MINT", message: "Path param must be a base58 Solana mint." }, { status: 400 });
  }

  const row = await prisma.tokenLaunch.findUnique({
    where: { mint },
    select: { id: true, status: true, chain: true, graduatedAt: true },
  });
  if (!row || row.chain !== "solana") {
    return NextResponse.json({ error: "NOT_FOUND", message: "No Solana launch for this mint." }, { status: 404 });
  }
  if (row.status === "GRADUATED") {
    return NextResponse.json({ ok: true, status: "GRADUATED", updated: false });
  }
  if (row.status !== "LIVE") {
    return NextResponse.json(
      { error: "WRONG_STATUS", status: row.status, message: "Only a live launch can be marked graduated here." },
      { status: 409 }
    );
  }
  if (!isSigmaConfigured() || !isDexConfigured()) {
    return NextResponse.json(
      { error: "CHAIN_UNREADABLE", message: "The launchpad or DEX program id is not configured on this server." },
      { status: 503 }
    );
  }

  // The client calls this the moment ITS transaction confirms, and this
  // server's RPC node can be a slot behind. Read up to three times, 1.5 s
  // apart (the allowance the gold-hour mirror gives the same race), and answer
  // NOT_MIGRATED only when the chain still says so after the last try.
  let chain: ChainRead | null = null;
  let readError: string | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500));
    try {
      chain = await readChain(mintKey);
      readError = null;
      if (chain.graduated && chain.migrated && chain.poolSeeded) break;
    } catch (e) {
      readError = (e as Error).message;
    }
  }
  if (!chain || readError) {
    return NextResponse.json(
      { error: "CHAIN_UNREADABLE", message: "The chain could not be read just now. Try again in a moment." },
      { status: 503 }
    );
  }
  if (!(chain.graduated && chain.migrated && chain.poolSeeded)) {
    return NextResponse.json(
      { error: "NOT_MIGRATED", ...chain, message: "The chain does not show this market as migrated to its pool." },
      { status: 409 }
    );
  }

  // Compare-and-set on the status the decision was made about: the indexer or
  // its sweep may have moved the row during the reads, and theirs is the
  // fresher write. `chain: "solana"` restates the partition for the write too.
  const res = await prisma.tokenLaunch.updateMany({
    where: { id: row.id, status: "LIVE", chain: "solana" },
    data: { status: "GRADUATED", ...(row.graduatedAt ? {} : { graduatedAt: new Date() }) },
  });
  return NextResponse.json({ ok: true, status: "GRADUATED", updated: res.count > 0 });
}
