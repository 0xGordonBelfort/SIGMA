import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getAuctions } from "@/lib/auctions/getAuctions";

export const dynamic = "force-dynamic";

// GET /api/auctions — the live board (the client refetches this as the
// polling fallback behind the broadcast channels).
export async function GET() {
  const user = await getCurrentUser();
  const auctions = await getAuctions(user?.id ?? null);
  return NextResponse.json({ auctions });
}
