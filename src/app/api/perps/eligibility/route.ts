// GET /api/perps/eligibility — may the signed-in user trade Perps from here?
//
// { allowed, reason: "whitelisted" | "region-ok" | "region-blocked" |
//   "unknown-region" | "signed-out", country }
//
// The decision is src/features/perps/eligibility.ts (pure); this route only
// gathers its inputs: the session (getCurrentUser), the Beta Whitelist by
// userId (a missing table or any lookup failure = not whitelisted: fail
// closed), Vercel's x-vercel-ip-country / x-vercel-ip-country-region headers
// (absent off Vercel), the region switch and the build mode. It never echoes
// the region or the IP.
//
// What it is and is not: the app's front door. useTesterPerps asks it before
// Enable and before every send; orders are signed in the browser and go to
// the test network directly, so it is not venue-side enforcement.
// Reading the page and market data never calls this.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isBuilderWhitelisted } from "@/lib/perps/builderWhitelist";
import { PERPS_TRADING_REGION } from "@/features/perps/config";
import { decideEligibility } from "@/features/perps/eligibility";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
};

export async function GET(req: Request) {
  let user: Awaited<ReturnType<typeof getCurrentUser>> = null;
  try {
    user = await getCurrentUser();
  } catch {
    user = null;
  }
  const whitelisted = user ? await isBuilderWhitelisted(user.id) : false;
  const result = decideEligibility({
    signedIn: !!user,
    whitelisted,
    country: req.headers.get("x-vercel-ip-country"),
    region: req.headers.get("x-vercel-ip-country-region"),
    gate: PERPS_TRADING_REGION,
    production: process.env.NODE_ENV === "production",
  });
  return NextResponse.json(result, { headers: NO_STORE });
}
