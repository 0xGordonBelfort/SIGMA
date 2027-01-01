// /api/perps/testnet/leverage — the test account's leverage for one market.
//   GET  ?coin=BTC            reads what the venue holds (no key is used).
//   POST { coin, leverage }   sets it, CROSS margin, with the agent key.
// Same switches as the order route (executionBlockedReason: test network only,
// mainnet refused in code), the same-app request check every write route has,
// and — inside setLeverage — the halt: a halted account's leverage is left as
// it is. The whole-number range is checked on the server against the market's
// own maximum, read at that moment.
import { NextResponse } from "next/server";
import {
  accountLeverage,
  errorMessage,
  executionBlockedReason,
  fromThisApp,
  setLeverage,
} from "@/features/perps/server/testnet";
import { readRefused, sendRefused } from "@/features/perps/server/testnetAccess";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const blocked = executionBlockedReason();
  if (blocked) return NextResponse.json({ ok: false, error: blocked }, { status: 403 });
  const refused = await readRefused();
  if (refused) return NextResponse.json({ ok: false, error: refused.error }, { status: refused.status });
  const coin = new URL(req.url).searchParams.get("coin");
  if (!coin) return NextResponse.json({ ok: false, error: "No market was named." }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, coin, leverage: await accountLeverage(coin) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: errorMessage(e) }, { status: 422 });
  }
}

export async function POST(req: Request) {
  const blocked = executionBlockedReason();
  if (blocked) return NextResponse.json({ ok: false, error: blocked }, { status: 403 });
  if (!fromThisApp(req)) {
    return NextResponse.json({ ok: false, error: "The request did not come from Sigma." }, { status: 403 });
  }
  const refused = await sendRefused();
  if (refused) return NextResponse.json({ ok: false, error: refused.error }, { status: refused.status });
  const body = (await req.json().catch(() => null)) as { coin?: unknown; leverage?: unknown } | null;
  if (typeof body?.coin !== "string" || typeof body.leverage !== "number") {
    return NextResponse.json({ ok: false, error: "The leverage change is incomplete." }, { status: 400 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await setLeverage({ coin: body.coin, leverage: body.leverage })) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: errorMessage(e) }, { status: 422 });
  }
}
