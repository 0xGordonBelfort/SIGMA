import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { userBalances } from "@/lib/ledger/accounts";

// GET /api/ledger/balance — the caller's USD balance, from the LEDGER.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY THE CLIENT CANNOT JUST READ A TOKEN BALANCE
// ══════════════════════════════════════════════════════════════════════════
// Every balance surface in the app reads SOL/USDC on-chain through
// solanaConfig.ts, which is NETWORK-AWARE and defaults to devnet —
// NEXT_PUBLIC_SOLANA_NETWORK is `devnet` and NEXT_PUBLIC_USDC_MINT is the
// DEVNET mint. The USD ledger is mainnet: src/lib/ledger/assets.ts hardcodes
// EPjFWdd5Auf… So Portfolio showed $0 while the ledger held real money — the
// UI was reading a devnet wallet that has never held anything.
//
// Pointing the whole app at mainnet would "fix" the number and break the
// launchpad and DEX, whose program ids are devnet. The real answer is that a
// UNIFIED USD BALANCE IS NOT A TOKEN BALANCE ON ONE CHAIN. It is the ledger's
// USER_AVAILABLE, backed by stablecoins across four chains, and the only
// honest way to read it on the client is to ask the server.
//
// This also makes every balance surface chain-agnostic for free: a Base
// deposit shows up here the moment it promotes, with no client change.
//
// User-facing (session auth), unlike /api/ledger/reconcile which is
// server-to-server and exposes platform-wide custody totals. This returns
// ONLY the caller's own three buckets.

export const runtime = "nodejs";
// A balance is never cacheable — it gates whether money can leave.
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }

  const b = await userBalances(user.id);

  // Strings, not numbers. These are micro-USD BigInts; JSON numbers are
  // doubles and would silently lose precision above 2^53 — and rounding a
  // balance is exactly the class of bug the integer ledger exists to prevent.
  return NextResponse.json({
    availableMicroUsd: b.available.toString(),
    pendingMicroUsd: b.pending.toString(),
    lockedMicroUsd: b.locked.toString(),
    currency: "USD",
  });
}
