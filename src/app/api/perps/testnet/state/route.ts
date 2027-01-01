// GET /api/perps/testnet/state — the test wallet's account on Hyperliquid
// TESTNET: value, positions, resting orders, recent fills, approvals. Public
// data read by address; no key is used.
import { NextResponse } from "next/server";
import { BUILDER_ADDRESS, BUILDER_FEE_TENTHS_BP } from "@/features/perps/config";
import {
  accountState,
  errorMessage,
  executionBlockedReason,
  isHalted,
} from "@/features/perps/server/testnet";
import { readRefused } from "@/features/perps/server/testnetAccess";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const blocked = executionBlockedReason();
  if (blocked) return NextResponse.json({ enabled: false, reason: blocked });
  const refused = await readRefused();
  if (refused) return NextResponse.json({ enabled: false, reason: refused.error }, { status: refused.status });
  try {
    return NextResponse.json({
      enabled: true,
      halted: isHalted(),
      builder: BUILDER_ADDRESS,
      builderFeeTenthsBp: BUILDER_FEE_TENTHS_BP,
      account: await accountState(),
    });
  } catch (e) {
    return NextResponse.json({ enabled: true, halted: isHalted(), error: errorMessage(e) });
  }
}
