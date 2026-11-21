// POST /api/perps/testnet/close — close every open TESTNET position with
// reduce-only orders. Same switches as the order route (executionBlockedReason:
// test network only, mainnet refused in code) and the same `confirmed: true`.
// It takes NOTHING else from the request: which positions, which side and what
// size are read from the venue on the server. Unlike the order route it works
// while trading is halted — a close only takes risk off.
import { NextResponse } from "next/server";
import {
  closeAllPositions,
  errorMessage,
  executionBlockedReason,
} from "@/features/perps/server/testnet";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Only this app's own page may fire a close. The body is the constant
 *  `{"confirmed":true}`, so without this any other page open in the same
 *  browser could send it blind as a "simple" cross-site POST. Requiring a
 *  JSON content type forces a preflight (which this route does not answer),
 *  and a browser's Origin, when it sends one, must be this host. */
function fromThisApp(req: Request) {
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return false;
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const blocked = executionBlockedReason();
  if (blocked) return NextResponse.json({ ok: false, error: blocked }, { status: 403 });
  if (!fromThisApp(req)) {
    return NextResponse.json({ ok: false, error: "The close did not come from Sigma." }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || body.confirmed !== true) {
    return NextResponse.json({ ok: false, error: "The close was not confirmed." }, { status: 400 });
  }
  try {
    const results = await closeAllPositions();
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
