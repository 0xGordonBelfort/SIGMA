// Optional Solana webhook endpoint (e.g. Helius / QuickNode notifications).
// For the MVP we trust the client-submitted signature path in
// /api/subscriptions/solana/create. This endpoint is a stub for an external
// indexer to ping us when a treasury address receives a transfer.
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const sigHeader = req.headers.get("x-helius-signature");
  if (process.env.HELIUS_WEBHOOK_SECRET && sigHeader !== process.env.HELIUS_WEBHOOK_SECRET) {
    return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401 });
  }
  // TODO: parse Helius enhanced webhook payload, verify, and create Payment row
  await req.json().catch(() => null);
  return NextResponse.json({ received: true });
}
