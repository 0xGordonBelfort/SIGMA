// POST /api/perps/testnet/cancel — cancel one resting TESTNET order.
import { NextResponse } from "next/server";
import {
  cancelOrder,
  errorMessage,
  executionBlockedReason,
  fromThisApp,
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
  const body = (await req.json().catch(() => null)) as { coin?: unknown; oid?: unknown } | null;
  if (typeof body?.coin !== "string" || typeof body.oid !== "number") {
    return NextResponse.json({ ok: false, error: "Nothing to cancel." }, { status: 400 });
  }
  try {
    await cancelOrder(body.coin, body.oid);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: errorMessage(e) }, { status: 422 });
  }
}
