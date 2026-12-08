// What the fallback routes (api/perps/markets, api/perps/candles,
// api/perps/book, api/perps/margin-tiers) answer when their read fails: the
// same for each, in one place. The body says only
// that the read failed and how; it never echoes a parameter and never names
// an address.
import "server-only";
import { NextResponse } from "next/server";
import { FALLBACK_BUSY } from "../venueFallbackCache";

export const NO_STORE = { "cache-control": "no-store" };

export function failedRead(err: unknown): NextResponse {
  const message = err instanceof Error ? err.message : "";
  // The server's own cap on reads a minute: ask again shortly.
  if (message === FALLBACK_BUSY) {
    return NextResponse.json({ error: "busy" }, { status: 503, headers: { ...NO_STORE, "retry-after": "10" } });
  }
  // The venue answered the server with a status that is not a success.
  const status = /^HL_INFO_(\d{3})$/.exec(message);
  if (status) return NextResponse.json({ error: "venue", status: Number(status[1]) }, { status: 502, headers: NO_STORE });
  if (message === "HL_INFO_TIMEOUT") return NextResponse.json({ error: "timeout" }, { status: 504, headers: NO_STORE });
  return NextResponse.json({ error: "failed" }, { status: 502, headers: NO_STORE });
}
