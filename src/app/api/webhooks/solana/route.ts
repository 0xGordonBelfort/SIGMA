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
  // Fail CLOSED when the secret is unset (same as /api/launchpad/degen/webhook).
  // Skipping the guard on a missing env var would mean a deploy that forgot
  // HELIUS_WEBHOOK_SECRET silently accepts unauthenticated payment notifications
  // the moment the TODO below is implemented — do not relax this back to an
  // `if (secret && ...)` opt-in check.
  const secret = process.env.HELIUS_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "NOT_CONFIGURED" }, { status: 401 });
  }
  const sigHeader = req.headers.get("x-helius-signature");
  if (!signatureMatches(sigHeader, secret)) {
    return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401 });
  }
  // TODO: parse Helius enhanced webhook payload, verify, and create Payment row
  await req.json().catch(() => null);
  return NextResponse.json({ received: true });
}
