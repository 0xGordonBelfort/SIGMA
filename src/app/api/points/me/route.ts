// Current viewer's points — used by the live-updating green number on profile.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { computePointsForUser } from "@/lib/points";

export async function GET() {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ points: 0, authenticated: false });
  const points = await computePointsForUser(me.id);
  return NextResponse.json({ points, authenticated: true });
}
