// POST /api/perps/testnet/kill — the kill switch. Halts order placement in
// this process, cancels every resting TESTNET order and asks Hyperliquid for a
// scheduled cancel. `{ "resume": true }` lifts the halt (it re-arms nothing).
import { NextResponse } from "next/server";
import {
  errorMessage,
  executionBlockedReason,
  killAll,
  setHalted,
} from "@/features/perps/server/testnet";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { resume?: unknown } | null;
  if (body?.resume === true) {
    setHalted(false);
    return NextResponse.json({ ok: true, halted: false });
  }
  // The halt itself must work even when execution is otherwise blocked.
  setHalted(true);
  const blocked = executionBlockedReason();
  if (blocked) return NextResponse.json({ ok: true, halted: true, note: blocked });
  try {
    return NextResponse.json({ ok: true, halted: true, ...(await killAll()) });
  } catch (e) {
    return NextResponse.json({ ok: false, halted: true, error: errorMessage(e) }, { status: 422 });
  }
}
