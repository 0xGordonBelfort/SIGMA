// /api/collections/cron/reconcile-mints — settles buyer-paid NFT mints that
// /api/collections/[id]/mint/submit left PENDING because their outcome was
// unknown when the buyer was answered (confirm timeout, RPC error, read-back
// lag). Audit #14.
//
// A row is settled ONLY by its signature status once it is older than any
// blockhash can live (MINT_PENDING_SETTLE_AFTER_MS): confirmed → CONFIRMED,
// failed on chain or never landed → released (FAILED, index and counter given
// back). An unreadable status leaves it PENDING for the next tick. See
// src/lib/solana/nftMintSettle.ts.
//
// SCHEDULE: vercel.json, every 5 minutes. Release is tail-only (see
// releaseMintReservation), so a late release cannot wedge index allocation.

import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cronAuth";
import { serverConnection } from "@/lib/solana/nftTreasury";
import { reconcilePendingSolanaMints } from "@/lib/solana/nftMintSettle";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

async function run() {
  const connection = serverConnection();
  if (!connection) {
    console.error("[collections/cron/reconcile-mints] no Solana RPC configured");
    return NextResponse.json({ ok: false, error: "RPC_NOT_CONFIGURED" }, { status: 503 });
  }
  const tally = await reconcilePendingSolanaMints(connection, { limit: 50 });
  return NextResponse.json({ ok: true, ...tally });
}

export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return run();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return run();
}
