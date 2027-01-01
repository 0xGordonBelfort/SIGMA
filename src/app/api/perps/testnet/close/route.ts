// POST /api/perps/testnet/close — close every open TESTNET position (or, with
// an optional `coin`, that one market's) with reduce-only orders. Same switches as the order route (executionBlockedReason:
// test network only, mainnet refused in code) and the same `confirmed: true`.
// The only other thing it takes is that optional market name, checked against
// a tight pattern (parseCloseCoin): which positions, which side and what size
// are read from the venue on the server. Unlike the order route it works
// while trading is halted — a close only takes risk off.
import { NextResponse } from "next/server";
import {
  closeAllPositions,
  errorMessage,
  executionBlockedReason,
  parseCloseCoin,
  fromThisApp,
} from "@/features/perps/server/testnet";
import { sendRefused } from "@/features/perps/server/testnetAccess";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const blocked = executionBlockedReason();
  if (blocked) return NextResponse.json({ ok: false, error: blocked }, { status: 403 });
  if (!fromThisApp(req)) {
    return NextResponse.json({ ok: false, error: "The close did not come from Sigma." }, { status: 403 });
  }
  const refused = await sendRefused();
  if (refused) return NextResponse.json({ ok: false, error: refused.error }, { status: refused.status });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || body.confirmed !== true) {
    return NextResponse.json({ ok: false, error: "The close was not confirmed." }, { status: 400 });
  }
  const coin = parseCloseCoin(body.coin);
  if (!coin.ok) return NextResponse.json({ ok: false, error: coin.error }, { status: 400 });
  try {
    const results = await closeAllPositions({ coin: coin.coin });
    const failed = results.filter((r) => !r.ok);
    return NextResponse.json({
      // True only when every position's close was accepted.
      ok: failed.length === 0,
      results,
      ...(failed.length > 0
        ? { error: failed.map((r) => `${r.coin}: ${r.error ?? "not accepted"}`).join(" · ") }
        : {}),
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: errorMessage(e) }, { status: 422 });
  }
}
