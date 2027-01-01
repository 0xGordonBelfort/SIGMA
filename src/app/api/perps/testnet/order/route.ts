// POST /api/perps/testnet/order — place ONE order on Hyperliquid TESTNET with
// the agent key. Refused unless every switch is on (see executionBlockedReason)
// and the request says the user confirmed it.
import { NextResponse } from "next/server";
import {
  errorMessage,
  executionBlockedReason,
  fromThisApp,
  placeOrder,
  validSlippagePct,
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
    return NextResponse.json({ ok: false, error: "The order was not confirmed." }, { status: 400 });
  }
  const side = body.side === "sell" ? "sell" : body.side === "buy" ? "buy" : null;
  const type = body.type === "market" ? "market" : body.type === "limit" ? "limit" : null;
  if (typeof body.coin !== "string" || !side || !type || typeof body.sizeUsd !== "number") {
    return NextResponse.json({ ok: false, error: "The order is incomplete." }, { status: 400 });
  }
  // Optional. Absent (or null) keeps the server's own allowance; present, it
  // must be a number in range — a bad one is refused, never quietly replaced.
  const slippagePct = body.slippagePct ?? null;
  if (slippagePct !== null && !validSlippagePct(slippagePct)) {
    return NextResponse.json({ ok: false, error: "The slippage is out of range." }, { status: 400 });
  }
  // Optional Take Profit / Stop Loss trigger prices. Absent (or null) sends
  // none; present, each must be a positive number. Which side of the entry
  // they are on is placeOrder's check, against the price it reads itself.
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
  try {
    const order = await placeOrder({
      coin: body.coin,
      side,
      type,
      price: typeof body.price === "number" ? body.price : null,
      sizeUsd: body.sizeUsd,
      reduceOnly: body.reduceOnly === true,
      slippagePct: type === "market" ? slippagePct : null,
      ...levels,
    });
    return NextResponse.json({ ok: true, order });
  } catch (e) {
    return NextResponse.json({ ok: false, error: errorMessage(e) }, { status: 422 });
  }
}
