// Optional Solana webhook endpoint (e.g. Helius / QuickNode notifications).
// For the MVP we trust the client-submitted signature path in
// /api/subscriptions/solana/create. This endpoint is a stub for an external
// indexer to ping us when a treasury address receives a transfer.
import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";

// Uses node:crypto — Node runtime, never edge.
export const runtime = "nodejs";

// Constant-time secret check (same idiom as /api/streams/hls-ready): a plain
// !== short-circuits on the first differing byte, which leaks how much of the
// secret an attacker has guessed. timingSafeEqual requires equal-length
// buffers, so length is compared first — that only reveals the secret's
// length, not its content.
function signatureMatches(sigHeader: string | null, secret: string): boolean {
  const provided = Buffer.from(sigHeader ?? "");
  const expected = Buffer.from(secret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export async function POST(req: Request) {
  const sigHeader = req.headers.get("x-helius-signature");
  if (
    process.env.HELIUS_WEBHOOK_SECRET &&
    !signatureMatches(sigHeader, process.env.HELIUS_WEBHOOK_SECRET)
  ) {
    return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401 });
  }
  // TODO: parse Helius enhanced webhook payload, verify, and create Payment row
  await req.json().catch(() => null);
  return NextResponse.json({ received: true });
}
