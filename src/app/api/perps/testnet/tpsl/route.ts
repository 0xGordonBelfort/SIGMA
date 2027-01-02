// POST /api/perps/testnet/tpsl — set or clear ONE open TESTNET position's
// Take Profit and Stop Loss. Same switches as the close route
// (executionBlockedReason: test network only, mainnet refused in code), the
// same origin check and the same `confirmed: true`. It takes the market and
// the two prices (and the ids of the triggers the card showed, which only
// narrow what is replaced) and nothing else: the position, its size and side, the mark
// and the triggers to replace are read from the venue on the server
// (hl/exec.ts setPositionTpsl). Refused while trading is halted.
import { NextResponse } from "next/server";
import {
  errorMessage,
  executionBlockedReason,
  fromThisApp,
  setPositionTpsl,
} from "@/features/perps/server/testnet";
import { sendRefused } from "@/features/perps/server/testnetAccess";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const blocked = executionBlockedReason();
  if (blocked) return NextResponse.json({ ok: false, error: blocked }, { status: 403 });
  if (!fromThisApp(req)) {
    return NextResponse.json({ ok: false, error: "The request did not come from Sigma." }, { status: 403 });
  }
  const refused = await sendRefused();
  if (refused) return NextResponse.json({ ok: false, error: refused.error }, { status: refused.status });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || body.confirmed !== true) {
    return NextResponse.json({ ok: false, error: "The TP/SL was not confirmed." }, { status: 400 });
  }
  if (typeof body.coin !== "string" || !body.coin) {
    return NextResponse.json({ ok: false, error: "Unknown market." }, { status: 400 });
  }
  // Absent (or null) means none; present, each must be a positive number.
  // Which side of the mark it is on is setPositionTpsl's check.
  const levels: { takeProfit: number | null; stopLoss: number | null } = { takeProfit: null, stopLoss: null };
  for (const key of ["takeProfit", "stopLoss"] as const) {
    const v = body[key] ?? null;
    if (v === null) continue;
    if (typeof v !== "number" || !Number.isFinite(v) || !(v > 0)) {
      return NextResponse.json(
        { ok: false, error: `The ${key === "takeProfit" ? "Take Profit" : "Stop Loss"} is not a price.` },
        { status: 400 }
      );
    }
    levels[key] = v;
  }
  // The trigger ids the card showed: only those (and the venue's
  // position-level ones) are replaced. Checked again against the open orders
  // read on the server; an id that is not one of the position's triggers
  // there changes nothing.
  const replace = body.replace;
  if (!Array.isArray(replace) || replace.length > 100 || !replace.every((n) => Number.isSafeInteger(n))) {
    return NextResponse.json({ ok: false, error: "The orders to replace are not order ids." }, { status: 400 });
  }
  try {
    const tpsl = await setPositionTpsl({ coin: body.coin, ...levels, replace: replace as number[] });
    return NextResponse.json({ ok: true, tpsl });
  } catch (e) {
    return NextResponse.json({ ok: false, error: errorMessage(e) }, { status: 422 });
  }
}
